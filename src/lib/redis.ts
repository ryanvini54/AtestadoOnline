import { Redis } from "@upstash/redis";

/**
 * Acesso dinâmico evita que o bundler (Vite/Nitro) substitua
 * process.env.UPSTASH_* por `undefined` no build da Vercel.
 */
function readEnv(key: string): string | undefined {
  try {
    const v = process.env[key];
    if (typeof v !== "string") return undefined;
    const t = v.trim().replace(/^["']|["']$/g, "");
    return t || undefined;
  } catch {
    return undefined;
  }
}

function redisCredentials(): { url: string; token: string; source: string } | null {
  const pairs: Array<[string, string, string]> = [
    ["KV_REST_API_URL", "KV_REST_API_TOKEN", "vercel-kv"],
    ["ARMAZENAMENTO_KV_REST_API_URL", "ARMAZENAMENTO_KV_REST_API_TOKEN", "vercel-kv-prefix"],
    ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "upstash"],
    ["UPSTASH_REDIS_URL", "UPSTASH_REDIS_TOKEN", "upstash-alt"],
  ];

  for (const [urlKey, tokenKey, source] of pairs) {
    const url = readEnv(urlKey);
    const token = readEnv(tokenKey);
    if (url && token) return { url, token, source };
  }
  return null;
}

export function hasDurableRedis() {
  return redisCredentials() !== null;
}

export function redisEnvDebug() {
  return {
    upstashUrl: Boolean(readEnv("UPSTASH_REDIS_REST_URL")),
    upstashToken: Boolean(readEnv("UPSTASH_REDIS_REST_TOKEN")),
    kvUrl: Boolean(readEnv("KV_REST_API_URL")),
    kvToken: Boolean(readEnv("KV_REST_API_TOKEN")),
    connected: hasDurableRedis(),
    source: redisCredentials()?.source ?? null,
  };
}

let client: Redis | null | undefined;

export function getRedis(): Redis | null {
  if (client !== undefined) return client;
  const creds = redisCredentials();
  if (!creds) {
    client = null;
    return null;
  }
  client = new Redis({ url: creds.url, token: creds.token });
  return client;
}

export const REDIS_KEYS = {
  admin: "meuatestado:admin-v1",
  analytics: "meuatestado:analytics-v1",
  validacoes: "meuatestado:validacoes-v1",
  convites: "meuatestado:convites-v1",
  pagamentos: "meuatestado:pagamentos-v1",
  checkoutLinks: "meuatestado:checkout-links-v1",
  pixLinks: "meuatestado:pix-links-v1",
  cidCatalog: "meuatestado:cid-catalog-v1",
  eventosAdmin: "meuatestado:eventos-admin-v1",
  validacoesV2: "meuatestado:validacoes-v2",
  validacaoAudit: "meuatestado:validacao-audit-v1",
  salesTemplates: "meuatestado:sales-templates-v1",
  outboxEvents: "meuatestado:outbox-events-v1",
  x1Sales: "meuatestado:x1-sales-v1",
  financialAudit: "meuatestado:financial-audit-v1",
  adminUsers: "meuatestado:admin-users-v1",
  adminPushSubscriptions: "meuatestado:admin-push-subs-v1",
  adminPushVapid: "meuatestado:admin-push-vapid-v1",
  cashClosing: "meuatestado:cash-closing-v1",
  paymentGatewayConfig: "meuatestado:payment-gateway-v1",
} as const;
