import { createHash } from "node:crypto";
import { readEnv } from "./env.ts";
import { clientMeta } from "./request-meta.ts";

export type CpfValidationResult = {
  valid: boolean;
  normalized: string | null;
  masked: string | null;
  mathematicalOnly: true;
  provesOwnership: false;
  reason?: string;
};

export function normalizeCpfDigits(raw: string): string {
  return String(raw || "").replace(/\D/g, "");
}

export function maskCpfFormatted(cpfDigits: string): string {
  const d = normalizeCpfDigits(cpfDigits);
  if (d.length !== 11) return "***.***.***-**";
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

export function hashCpfForLogOrDedup(cpfDigits: string): string {
  const salt = readEnv("CPF_HASH_SALT") || readEnv("ADMIN_SESSION_SECRET") || "meuatestado-cpf-local";
  return createHash("sha256").update(`${salt}:${normalizeCpfDigits(cpfDigits)}`).digest("hex");
}

/**
 * Valida formato (11 dígitos), rejeita sequências repetidas e confere dígitos verificadores (Módulo 11).
 * A validação matemática verifica integridade do dígito, não prova titularidade civil.
 */
export function validateCpfFormatAndDigits(raw: string): CpfValidationResult {
  const d = normalizeCpfDigits(raw);
  if (d.length !== 11) {
    return {
      valid: false,
      normalized: null,
      masked: null,
      mathematicalOnly: true,
      provesOwnership: false,
      reason: "Informe os 11 dígitos do CPF.",
    };
  }

  if (/^(\d)\1{10}$/.test(d)) {
    return {
      valid: false,
      normalized: null,
      masked: null,
      mathematicalOnly: true,
      provesOwnership: false,
      reason: "CPF inválido (sequência repetida não permitida).",
    };
  }

  let soma = 0;
  for (let i = 0; i < 9; i++) soma += Number(d[i]) * (10 - i);
  let resto = (soma * 10) % 11;
  if (resto === 10) resto = 0;
  if (resto !== Number(d[9])) {
    return {
      valid: false,
      normalized: null,
      masked: null,
      mathematicalOnly: true,
      provesOwnership: false,
      reason: "Dígito verificador do CPF inválido.",
    };
  }

  soma = 0;
  for (let i = 0; i < 10; i++) soma += Number(d[i]) * (11 - i);
  resto = (soma * 10) % 11;
  if (resto === 10) resto = 0;
  if (resto !== Number(d[10])) {
    return {
      valid: false,
      normalized: null,
      masked: null,
      mathematicalOnly: true,
      provesOwnership: false,
      reason: "Dígito verificador do CPF inválido.",
    };
  }

  return {
    valid: true,
    normalized: d,
    masked: maskCpfFormatted(d),
    mathematicalOnly: true,
    provesOwnership: false,
  };
}

const g = globalThis as typeof globalThis & {
  __cpfRateLimit?: Map<string, { count: number; resetAt: number }>;
};

const CPF_WINDOW_MS = 5 * 60_000;
const CPF_MAX_ATTEMPTS = 25;

export function consumeCpfValidationRateLimit(ip: string): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  const map = (g.__cpfRateLimit ??= new Map());
  const key = createHash("sha256").update(`cpf:${ip || "unknown"}`).digest("hex");
  const now = Date.now();
  const prev = map.get(key);
  const state =
    prev && prev.resetAt > now
      ? { count: prev.count + 1, resetAt: prev.resetAt }
      : { count: 1, resetAt: now + CPF_WINDOW_MS };
  map.set(key, state);
  return {
    allowed: state.count <= CPF_MAX_ATTEMPTS,
    retryAfterSeconds: Math.max(1, Math.ceil((state.resetAt - now) / 1000)),
  };
}

export function resetCpfRateLimitForTests() {
  g.__cpfRateLimit?.clear();
}

function cpfJson(
  body: Record<string, unknown>,
  status: number,
  extraHeaders?: Record<string, string>,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(extraHeaders || {}),
    },
  });
}

export async function handleCpfValidationRequest(
  request: Request,
  clientIp?: string,
): Promise<Response> {
  const ip = clientIp || clientMeta().ip || "unknown";
  const rate = consumeCpfValidationRateLimit(ip);
  if (!rate.allowed) {
    return cpfJson(
      {
        ok: false,
        valid: false,
        error: `Limite de consultas excedido. Tente novamente em ${rate.retryAfterSeconds}s.`,
      },
      429,
      { "Retry-After": String(rate.retryAfterSeconds) },
    );
  }

  let body: { cpf?: unknown };
  try {
    body = (await request.json()) as { cpf?: unknown };
  } catch {
    return cpfJson({ ok: false, valid: false, error: "Payload JSON inválido." }, 400);
  }

  if (typeof body?.cpf !== "string") {
    return cpfJson({ ok: false, valid: false, error: "Informe o campo cpf." }, 400);
  }

  const result = validateCpfFormatAndDigits(body.cpf);
  return cpfJson(
    {
      ok: true,
      valid: result.valid,
      masked: result.masked,
      mathematicalOnly: result.mathematicalOnly,
      provesOwnership: result.provesOwnership,
      reason: result.reason,
    },
    result.valid ? 200 : 422,
  );
}
