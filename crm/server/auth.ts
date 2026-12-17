import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readEnv } from "../../src/lib/env.ts";
import {
  hashPasswordScrypt,
  loadCrmStore,
  ROLE_PERMISSIONS_MAP,
  saveCrmStore,
} from "./store.ts";
import type { CrmPermissionCode, CrmRole, CrmUser } from "./types.ts";

const CRM_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const g = globalThis as typeof globalThis & {
  __crmLoginAttempts?: Map<string, { count: number; resetAt: number }>;
};

function getSessionSecret(): string | null {
  const configured = readEnv("CRM_SESSION_SECRET") || readEnv("ADMIN_SESSION_SECRET");
  if (process.env.NODE_ENV === "production") {
    return configured && Buffer.byteLength(configured, "utf8") >= 32 ? configured : null;
  }
  return configured || "crm-dev-only-session-secret-change-in-production";
}

function matchesSharedAdminPassword(candidate: string): boolean {
  const configured = readEnv("ADMIN_PASSWORD");
  if (!configured || !candidate) return false;
  const a = createHash("sha256").update(candidate, "utf8").digest();
  const b = createHash("sha256").update(configured, "utf8").digest();
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, "hex");
  const got = scryptSync(password, salt, 64);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

export function hasPermission(role: CrmRole, permission: CrmPermissionCode): boolean {
  return ROLE_PERMISSIONS_MAP[role]?.includes(permission) ?? false;
}

export function requirePermission(user: CrmUser | null, permission: CrmPermissionCode): CrmUser {
  if (!user || !user.isActive) {
    throw new Error("CRM_UNAUTHORIZED");
  }
  if (!hasPermission(user.role, permission)) {
    throw new Error(`CRM_FORBIDDEN:${permission}`);
  }
  return user;
}

function consumeLoginRateLimit(ip: string): { allowed: boolean; retryAfterSeconds: number } {
  const map = (g.__crmLoginAttempts ??= new Map());
  const key = createHash("sha256").update(ip || "unknown").digest("hex");
  const now = Date.now();
  const prev = map.get(key);
  const state =
    prev && prev.resetAt > now
      ? { count: prev.count + 1, resetAt: prev.resetAt }
      : { count: 1, resetAt: now + LOGIN_WINDOW_MS };
  map.set(key, state);
  return {
    allowed: state.count <= MAX_LOGIN_ATTEMPTS,
    retryAfterSeconds: Math.max(1, Math.ceil((state.resetAt - now) / 1000)),
  };
}

function clearLoginRateLimit(ip: string) {
  const key = createHash("sha256").update(ip || "unknown").digest("hex");
  g.__crmLoginAttempts?.delete(key);
}

function signToken(bodyB64: string, secret: string): string {
  return createHmac("sha256", secret).update(bodyB64).digest("base64url");
}

export function createCrmSessionToken(user: CrmUser): {
  token: string;
  csrfToken: string;
  expiresAt: string;
} {
  const secret = getSessionSecret();
  if (!secret) throw new Error("CRM_SESSION_SECRET não configurado.");
  const exp = Date.now() + CRM_SESSION_TTL_MS;
  const csrfToken = randomBytes(16).toString("hex");
  const payload = {
    uid: user.id,
    role: user.role,
    jti: randomBytes(12).toString("hex"),
    csrf: csrfToken,
    exp,
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return {
    token: `${body}.${signToken(body, secret)}`,
    csrfToken,
    expiresAt: new Date(exp).toISOString(),
  };
}

export async function verifyCrmSessionToken(
  token: string | null | undefined,
): Promise<{ user: CrmUser; csrfToken: string } | null> {
  const secret = getSessionSecret();
  if (!secret || !token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = Buffer.from(signToken(body, secret), "utf8");
  const got = Buffer.from(sig, "utf8");
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;

  let payload: { uid?: string; exp?: number; csrf?: string };
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as typeof payload;
  } catch {
    return null;
  }
  if (!payload.uid || typeof payload.exp !== "number" || payload.exp <= Date.now()) {
    return null;
  }

  const store = await loadCrmStore();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  if (store.revokedSessionHashes.includes(tokenHash)) return null;

  const user = store.users.find((u) => u.id === payload.uid && u.isActive);
  if (!user) return null;
  return { user, csrfToken: payload.csrf || "" };
}

export async function loginCrmUser(input: {
  email: string;
  password: string;
  ip?: string;
}): Promise<
  | {
      success: true;
      token: string;
      csrfToken: string;
      expiresAt: string;
      user: Omit<CrmUser, "passwordHash">;
    }
  | { success: false; message: string; status: number }
> {
  const ip = input.ip || "unknown";
  const rate = consumeLoginRateLimit(ip);
  if (!rate.allowed) {
    return {
      success: false,
      status: 429,
      message: `Muitas tentativas de login. Aguarde ${rate.retryAfterSeconds}s.`,
    };
  }

  const secret = getSessionSecret();
  if (!secret) {
    return { success: false, status: 503, message: "Autenticação do CRM não configurada." };
  }

  const store = await loadCrmStore();
  const email = input.email.trim().toLowerCase();
  const sharedAdminAliases = new Set([
    "",
    "admin",
    "admin@meuatestado.co",
    "admin@crm.meuatestado.local",
  ]);

  let user: CrmUser | undefined;
  if (sharedAdminAliases.has(email) && matchesSharedAdminPassword(input.password)) {
    user = store.users.find((u) => u.id === "usr_ma_super_admin" && u.isActive);
    if (!user) {
      const nowUser = new Date().toISOString();
      user = {
        id: "usr_ma_super_admin",
        email: "admin@meuatestado.co",
        name: "Admin Meu Atestado",
        passwordHash: hashPasswordScrypt(randomBytes(24).toString("hex")),
        role: "super_admin",
        teamId: "team_comercial",
        isActive: true,
        lastLoginAt: null,
        createdAt: nowUser,
        updatedAt: nowUser,
      };
      store.users.push(user);
    }
  } else {
    user = store.users.find((u) => u.email.toLowerCase() === email && u.isActive);
    if (!user || !verifyPasswordScrypt(input.password, user.passwordHash)) {
      return { success: false, status: 401, message: "Credenciais inválidas." };
    }
  }

  clearLoginRateLimit(ip);
  const now = new Date().toISOString();
  user.lastLoginAt = now;
  user.updatedAt = now;
  store.auditLogs.unshift({
    id: `aud_${randomBytes(8).toString("hex")}`,
    actorUserId: user.id,
    actorType: "user",
    action: "crm.auth.login",
    resourceType: "crm_user",
    resourceId: user.id,
    ipHash: createHash("sha256").update(ip).digest("hex"),
    metadata: {},
    createdAt: now,
  });
  await saveCrmStore(store);

  const session = createCrmSessionToken(user);
  const { passwordHash: _omitted, ...safeUser } = user;
  return {
    success: true,
    ...session,
    user: safeUser,
  };
}

export async function logoutCrmSession(token: string | null | undefined): Promise<void> {
  if (!token) return;
  const store = await loadCrmStore();
  const hash = createHash("sha256").update(token).digest("hex");
  if (!store.revokedSessionHashes.includes(hash)) {
    store.revokedSessionHashes.unshift(hash);
    await saveCrmStore(store);
  }
}

export async function createCrmUser(
  input: {
    email: string;
    name: string;
    password: string;
    role: CrmRole;
    teamId?: string | null;
  },
  actorUserId: string | null,
): Promise<{ success: true; user: Omit<CrmUser, "passwordHash"> } | { success: false; message: string }> {
  const store = await loadCrmStore();
  const email = input.email.trim().toLowerCase();
  if (!email || !input.name.trim() || input.password.length < 10) {
    return {
      success: false,
      message: "Informe e-mail válido, nome e senha com pelo menos 10 caracteres.",
    };
  }
  if (store.users.some((u) => u.email.toLowerCase() === email)) {
    return { success: false, message: "Já existe um usuário com este e-mail." };
  }

  const now = new Date().toISOString();
  const user: CrmUser = {
    id: `usr_${randomBytes(6).toString("hex")}`,
    email,
    name: input.name.trim(),
    passwordHash: hashPasswordScrypt(input.password),
    role: input.role,
    teamId: input.teamId ?? null,
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
  };
  store.users.push(user);
  store.auditLogs.unshift({
    id: `aud_${randomBytes(8).toString("hex")}`,
    actorUserId,
    actorType: "user",
    action: "crm.user.created",
    resourceType: "crm_user",
    resourceId: user.id,
    ipHash: null,
    metadata: { role: user.role },
    createdAt: now,
  });
  await saveCrmStore(store);
  const { passwordHash: _omitted, ...safeUser } = user;
  return { success: true, user: safeUser };
}
