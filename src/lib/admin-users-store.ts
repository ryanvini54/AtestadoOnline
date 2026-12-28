import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { decodificarSessaoAdmin } from "./admin-store.ts";
import { getRedis, REDIS_KEYS } from "./redis.ts";

export type ComissaoTipo = "percentual_bruto" | "percentual_liquido" | "fixo_por_venda";

export type AdminSubUser = {
  id: string;
  nome: string;
  email: string;
  passwordHash: string;
  role: "vendedor";
  comissaoPct: number;
  comissaoTipo?: ComissaoTipo;
  comissaoFixaPorVenda?: number;
  ativo: boolean;
  criadoEm: string;
  atualizadoEm: string;
  ultimoLoginEm?: string;
  tokenVersion: number;
};

export type SafeAdminSubUser = Omit<AdminSubUser, "passwordHash">;

export type AdminSessionActor =
  | {
      role: "owner";
      userId: "owner";
      nome: string;
      email: string;
      comissaoPct: 0;
      comissaoTipo: "percentual_bruto";
      comissaoFixaPorVenda: 0;
    }
  | {
      role: "vendedor";
      userId: string;
      nome: string;
      email: string;
      comissaoPct: number;
      comissaoTipo: ComissaoTipo;
      comissaoFixaPorVenda: number;
      tokenVersion: number;
    };

type StoreShape = {
  users: AdminSubUser[];
};

const g = globalThis as typeof globalThis & {
  __meuatestadoAdminUsers?: StoreShape;
  __meuatestadoAdminUsersTestIsolated?: boolean;
};

function isTestRuntime() {
  return Boolean(
    g.__meuatestadoAdminUsersTestIsolated ||
      process.env.NODE_TEST_CONTEXT ||
      process.argv.includes("--test"),
  );
}

export function resetAdminUsersForTests(users: AdminSubUser[] = []) {
  g.__meuatestadoAdminUsersTestIsolated = true;
  g.__meuatestadoAdminUsers = { users };
}

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "admin-users");
  return { dir: base, file: join(base, "store.json") };
}

async function hydrate(): Promise<StoreShape> {
  if (isTestRuntime()) {
    if (!g.__meuatestadoAdminUsers) g.__meuatestadoAdminUsers = { users: [] };
    return g.__meuatestadoAdminUsers;
  }

  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<StoreShape>(REDIS_KEYS.adminUsers);
      if (remote && Array.isArray(remote.users)) {
        g.__meuatestadoAdminUsers = remote;
        return remote;
      }
    } catch (err) {
      console.error("[admin-users-store] falha ao ler Redis", err);
    }
  }

  try {
    const { file } = storePath();
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as StoreShape;
    if (Array.isArray(parsed?.users)) {
      g.__meuatestadoAdminUsers = parsed;
      return parsed;
    }
  } catch {
    /* inicializa vazio */
  }

  if (!g.__meuatestadoAdminUsers) g.__meuatestadoAdminUsers = { users: [] };
  return g.__meuatestadoAdminUsers;
}

async function persist(store: StoreShape): Promise<void> {
  g.__meuatestadoAdminUsers = store;
  if (isTestRuntime()) return;

  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.adminUsers, store);
      return;
    } catch (err) {
      console.error("[admin-users-store] falha ao gravar Redis", err);
    }
  }

  try {
    const { dir, file } = storePath();
    await mkdir(dir, { recursive: true });
    await writeFile(file, JSON.stringify(store), "utf8");
  } catch {
    /* ignore */
  }
}

export function hashSenhaSubUser(senha: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(senha, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verificarSenhaSubUser(senha: string, storedHash: string): boolean {
  if (!senha || !storedHash) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const expected = Buffer.from(hex, "hex");
    const got = scryptSync(senha, salt, 64);
    return expected.length === got.length && timingSafeEqual(expected, got);
  } catch {
    return false;
  }
}

export function toSafeAdminSubUser(user: AdminSubUser): SafeAdminSubUser {
  const { passwordHash: _omitted, ...safe } = user;
  return safe;
}

export function normalizarEmailSubUser(email: string): string {
  return email.trim().toLowerCase();
}

export async function listarAdminUsers(): Promise<AdminSubUser[]> {
  const store = await hydrate();
  return [...store.users].sort((a, b) => (a.criadoEm < b.criadoEm ? 1 : -1));
}

export async function buscarAdminUserPorId(id: string): Promise<AdminSubUser | null> {
  const store = await hydrate();
  return store.users.find((u) => u.id === id) ?? null;
}

export async function buscarAdminUserPorEmail(email: string): Promise<AdminSubUser | null> {
  const normalized = normalizarEmailSubUser(email);
  if (!normalized) return null;
  const store = await hydrate();
  return store.users.find((u) => normalizarEmailSubUser(u.email) === normalized) ?? null;
}

function normalizarComissaoPct(raw: number | undefined): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.min(100, Math.max(0, Math.round((raw ?? 0) * 100) / 100));
}

function normalizarComissaoFixa(raw: number | undefined): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.min(10000, Math.max(0, Math.round((raw ?? 0) * 100) / 100));
}

function normalizarComissaoTipo(raw: ComissaoTipo | undefined): ComissaoTipo {
  if (raw === "percentual_liquido" || raw === "fixo_por_venda") return raw;
  return "percentual_bruto";
}

export async function criarAdminUser(input: {
  nome: string;
  email: string;
  senha: string;
  comissaoPct?: number;
  comissaoTipo?: ComissaoTipo;
  comissaoFixaPorVenda?: number;
}): Promise<{ success: true; user: SafeAdminSubUser } | { success: false; message: string }> {
  const nome = input.nome.trim();
  const email = normalizarEmailSubUser(input.email);
  const senha = input.senha.trim();

  if (nome.length < 2) {
    return { success: false, message: "Informe um nome com pelo menos 2 caracteres." };
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, message: "Informe um e-mail válido para login." };
  }
  if (email === "admin" || email === "admin@meuatestado.co") {
    return { success: false, message: "Esse e-mail é reservado para o administrador principal." };
  }
  if (senha.length < 6) {
    return { success: false, message: "A senha deve ter pelo menos 6 caracteres." };
  }

  const store = await hydrate();
  if (store.users.some((u) => normalizarEmailSubUser(u.email) === email)) {
    return { success: false, message: "Já existe uma conta cadastrada com este e-mail." };
  }

  const now = new Date().toISOString();
  const user: AdminSubUser = {
    id: `vnd_${randomBytes(6).toString("hex")}`,
    nome,
    email,
    passwordHash: hashSenhaSubUser(senha),
    role: "vendedor",
    comissaoPct: normalizarComissaoPct(input.comissaoPct),
    comissaoTipo: normalizarComissaoTipo(input.comissaoTipo),
    comissaoFixaPorVenda: normalizarComissaoFixa(input.comissaoFixaPorVenda),
    ativo: true,
    criadoEm: now,
    atualizadoEm: now,
    tokenVersion: 1,
  };

  store.users.unshift(user);
  await persist(store);
  return { success: true, user: toSafeAdminSubUser(user) };
}

export async function atualizarAdminUser(
  id: string,
  patch: {
    nome?: string;
    ativo?: boolean;
    comissaoPct?: number;
    comissaoTipo?: ComissaoTipo;
    comissaoFixaPorVenda?: number;
    novaSenha?: string;
  },
): Promise<{ success: true; user: SafeAdminSubUser } | { success: false; message: string }> {
  const store = await hydrate();
  const idx = store.users.findIndex((u) => u.id === id);
  if (idx < 0) return { success: false, message: "Membro não encontrado." };

  const prev = store.users[idx]!;
  let tokenVersion = prev.tokenVersion || 1;
  let passwordHash = prev.passwordHash;

  if (patch.novaSenha !== undefined && patch.novaSenha.trim() !== "") {
    if (patch.novaSenha.trim().length < 6) {
      return { success: false, message: "A nova senha deve ter pelo menos 6 caracteres." };
    }
    passwordHash = hashSenhaSubUser(patch.novaSenha.trim());
    tokenVersion += 1;
  }

  const nextAtivo = patch.ativo ?? prev.ativo;
  if (prev.ativo && !nextAtivo) {
    tokenVersion += 1;
  }

  const updated: AdminSubUser = {
    ...prev,
    nome: patch.nome !== undefined && patch.nome.trim().length >= 2 ? patch.nome.trim() : prev.nome,
    ativo: nextAtivo,
    comissaoPct:
      patch.comissaoPct !== undefined ? normalizarComissaoPct(patch.comissaoPct) : prev.comissaoPct,
    comissaoTipo:
      patch.comissaoTipo !== undefined
        ? normalizarComissaoTipo(patch.comissaoTipo)
        : normalizarComissaoTipo(prev.comissaoTipo),
    comissaoFixaPorVenda:
      patch.comissaoFixaPorVenda !== undefined
        ? normalizarComissaoFixa(patch.comissaoFixaPorVenda)
        : normalizarComissaoFixa(prev.comissaoFixaPorVenda),
    passwordHash,
    tokenVersion,
    atualizadoEm: new Date().toISOString(),
  };

  store.users[idx] = updated;
  await persist(store);
  return { success: true, user: toSafeAdminSubUser(updated) };
}

export async function excluirAdminUser(id: string): Promise<boolean> {
  const store = await hydrate();
  const prevLen = store.users.length;
  store.users = store.users.filter((u) => u.id !== id);
  if (store.users.length === prevLen) return false;
  await persist(store);
  return true;
}

export async function registrarUltimoLoginSubUser(id: string): Promise<void> {
  const store = await hydrate();
  const user = store.users.find((u) => u.id === id);
  if (!user) return;
  user.ultimoLoginEm = new Date().toISOString();
  await persist(store);
}

/**
 * Resolve o ator autenticado (owner principal ou vendedor ativo com tokenVersion válido).
 */
export async function resolverAtorSessao(
  token: string | undefined | null,
): Promise<AdminSessionActor | null> {
  const decoded = decodificarSessaoAdmin(token);
  if (!decoded) return null;

  if (decoded.role === "owner") {
    return {
      role: "owner",
      userId: "owner",
      nome: "Administrador",
      email: "admin",
      comissaoPct: 0,
      comissaoTipo: "percentual_bruto",
      comissaoFixaPorVenda: 0,
    };
  }

  const user = await buscarAdminUserPorId(decoded.uid);
  if (!user || !user.ativo) return null;
  if ((user.tokenVersion || 1) !== (decoded.tv ?? 0)) return null;

  return {
    role: "vendedor",
    userId: user.id,
    nome: user.nome,
    email: user.email,
    comissaoPct: user.comissaoPct,
    comissaoTipo: normalizarComissaoTipo(user.comissaoTipo),
    comissaoFixaPorVenda: normalizarComissaoFixa(user.comissaoFixaPorVenda),
    tokenVersion: user.tokenVersion,
  };
}
