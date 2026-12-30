import QRCode from "qrcode";
import { registrarEventoOperacional } from "./admin-store.ts";
import { readEnv } from "./env.ts";
import { getRedis, REDIS_KEYS } from "./redis.ts";

export type PaymentGatewayProvider = "ryzehub" | "cyberhub";

const RYZEHUB_API_BASE = "https://api.ryzehubpayments.com";
const CYBERHUB_API_BASE = "https://api.usecyberhub.com/v1";

const g = globalThis as typeof globalThis & {
  __meuatestadoActivePaymentGateway?: PaymentGatewayProvider;
};

function ryzeApiKey(): string | undefined {
  return readEnv("RYZEHUB_API_KEY") || readEnv("GATEWAY_API_KEY") || readEnv("PAYMENT_API_KEY");
}

function cyberApiKey(): string | undefined {
  return readEnv("CYBERHUB_API_KEY") || readEnv("GATEWAY_API_KEY") || readEnv("PAYMENT_API_KEY");
}

function normalizeProvider(raw: unknown): PaymentGatewayProvider | null {
  if (raw === "ryzehub" || raw === "cyberhub") return raw;
  return null;
}

export async function getActivePaymentGateway(): Promise<PaymentGatewayProvider> {
  const redis = getRedis();
  if (redis) {
    try {
      const saved = await redis.get<string | { provider?: string }>(REDIS_KEYS.paymentGatewayConfig);
      const val = typeof saved === "string" ? saved : saved?.provider;
      const norm = normalizeProvider(val);
      if (norm) {
        g.__meuatestadoActivePaymentGateway = norm;
        return norm;
      }
    } catch (err) {
      console.error("[payment-gateway] erro ao ler gateway ativo no Redis", err);
    }
  }
  if (g.__meuatestadoActivePaymentGateway) {
    return g.__meuatestadoActivePaymentGateway;
  }
  // Padrão: RyzeHub (ou CyberHub caso só a chave da CyberHub exista ainda)
  if (!readEnv("RYZEHUB_API_KEY") && readEnv("CYBERHUB_API_KEY")) {
    return "cyberhub";
  }
  return "ryzehub";
}

export async function setActivePaymentGateway(
  provider: PaymentGatewayProvider,
): Promise<PaymentGatewayProvider> {
  g.__meuatestadoActivePaymentGateway = provider;
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.paymentGatewayConfig, {
        provider,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error("[payment-gateway] erro ao salvar gateway ativo no Redis", err);
    }
  }
  return provider;
}

export async function getPaymentGatewayStatus() {
  const activeProvider = await getActivePaymentGateway();
  return {
    activeProvider,
    providers: {
      ryzehub: {
        id: "ryzehub" as const,
        label: "RyzeHub Payments",
        apiBase: RYZEHUB_API_BASE,
        apiKeyConfigured: Boolean(readEnv("RYZEHUB_API_KEY") || readEnv("GATEWAY_API_KEY") || readEnv("PAYMENT_API_KEY")),
        webhookSecretConfigured: Boolean(readEnv("RYZEHUB_WEBHOOK_SECRET") || readEnv("GATEWAY_WEBHOOK_SECRET")),
      },
      cyberhub: {
        id: "cyberhub" as const,
        label: "CyberHub",
        apiBase: CYBERHUB_API_BASE,
        apiKeyConfigured: Boolean(readEnv("CYBERHUB_API_KEY") || readEnv("GATEWAY_API_KEY") || readEnv("PAYMENT_API_KEY")),
        webhookSecretConfigured: Boolean(readEnv("CYBERHUB_WEBHOOK_SECRET") || readEnv("GATEWAY_WEBHOOK_SECRET")),
      },
    },
  };
}

function defaultPostbackUrl(): string | undefined {
  const explicit = readEnv("RYZEHUB_POSTBACK_URL") || readEnv("PAYMENT_POSTBACK_URL");
  if (explicit && /^https:\/\//i.test(explicit)) return explicit.trim();
  const base = readEnv("PUBLIC_URL") || readEnv("SITE_URL");
  if (base && /^https:\/\//i.test(base)) {
    return `${base.replace(/\/+$/, "")}/api/webhooks/pagamento`;
  }
  if (process.env.NODE_ENV === "production") {
    return "https://www.meuatestado.co/api/webhooks/pagamento";
  }
  return undefined;
}

function sanitizeProviderError(
  status: number,
  body: string,
  provider?: PaymentGatewayProvider,
): never {
  // Nunca expor nome do provedor ao cliente
  console.error("[pagamento] falha HTTP", provider || "", status, body.slice(0, 400));
  let parsedErr = "";
  try {
    const j = JSON.parse(body) as { error?: string; message?: string; error_code?: string };
    parsedErr = [j.error_code, j.error || j.message].filter(Boolean).join(" — ");
  } catch {
    parsedErr = body.slice(0, 200);
  }
  void registrarEventoOperacional({
    tipo: "payment.pix_failed",
    resumo: `Falha na gateway ${provider || "pix"} (HTTP ${status})`,
    actorRole: "sistema",
    status: "erro",
    detalhes: parsedErr || `HTTP ${status}`,
  }).catch(() => {});
  if (status === 401 || status === 403) {
    throw new Error("Pagamento indisponível no momento. Tente novamente.");
  }
  if (status === 400 || status === 422) {
    throw new Error("Não foi possível gerar o Pix. Confira seus dados e tente de novo.");
  }
  throw new Error("Não foi possível gerar o pagamento. Tente novamente em instantes.");
}

export async function testarConexaoGateway(
  provider: PaymentGatewayProvider,
): Promise<{ ok: boolean; status: number; message: string }> {
  const key = provider === "ryzehub" ? ryzeApiKey() : cyberApiKey();
  if (!key) {
    return {
      ok: false,
      status: 0,
      message: `Variável ${provider === "ryzehub" ? "RYZEHUB_API_KEY" : "CYBERHUB_API_KEY"} não encontrada na Vercel.`,
    };
  }
  if (provider === "ryzehub" && key.startsWith("pk_")) {
    return {
      ok: false,
      status: 403,
      message: "Você colocou a chave PÚBLICA (pk_live_...). Use a chave SECRETA (sk_live_...).",
    };
  }

  const url =
    provider === "ryzehub"
      ? `${RYZEHUB_API_BASE}/api/pix/transactions?limit=1`
      : `${CYBERHUB_API_BASE}/payments/transactions?limit=1`;

  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "MeuAtestado-Webhook/1.0",
        "X-Api-Key": key,
      },
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    let msg = "";
    try {
      const j = JSON.parse(text) as { error?: string; message?: string; error_code?: string };
      msg = [j.error_code, j.error || j.message].filter(Boolean).join(" — ");
    } catch {
      msg = text.slice(0, 180);
    }
    if (res.ok) {
      return { ok: true, status: res.status, message: "Conexão OK! Chave aceita pela gateway." };
    }
    if (res.status === 403) {
      if (/just a moment|cloudflare|cf-ray|challenge-platform/i.test(text)) {
        return {
          ok: false,
          status: 403,
          message:
            "HTTP 403 — Bloqueio do Cloudflare ('Just a moment...') em api.ryzehubpayments.com. É preciso liberar /api/* no Cloudflare (desativar Bot Fight Mode / Challenge para chamadas de servidor).",
        };
      }
      return {
        ok: false,
        status: 403,
        message: `HTTP 403 (${msg || "Acesso negado"}). Verifique na RyzeHub se há IP Whitelist ativo ou se a chave é sk_live_.`,
      };
    }
    if (res.status === 401) {
      return {
        ok: false,
        status: 401,
        message: `HTTP 401 (${msg || "Chave inválida"}). Confira RYZEHUB_API_KEY na Vercel.`,
      };
    }
    return { ok: false, status: res.status, message: `HTTP ${res.status}: ${msg || "Erro"}` };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: err instanceof Error ? err.message : "Erro de rede ao testar gateway",
    };
  }
}

export type CriarPixInput = {
  amount: number;
  customerName: string;
  customerEmail: string;
  customerDocument: string;
  customerPhone: string;
  description: string;
  postbackUrl?: string;
  metadata: Record<string, string | number | boolean | null | undefined>;
};

export type CriarPixResult = {
  id: string;
  provider?: PaymentGatewayProvider;
  externalId?: string;
  referenceCode?: string;
  status: string;
  amount: number;
  emv: string;
  qrImage?: string | null;
  feeAmount: number;
  netAmount: number;
  createdAt: string;
};

function digits(v: string) {
  return v.replace(/\D/g, "");
}

function phoneBr(phone: string) {
  const d = digits(phone);
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) {
    return d.slice(2);
  }
  return d;
}

function phoneIntl(phone: string) {
  let d = digits(phone);
  if (d.length >= 10 && d.length <= 11) d = `55${d}`;
  return d;
}

function buildRyzeMetadata(
  raw: Record<string, string | number | boolean | null | undefined>,
): Record<string, unknown> {
  const utmKeys = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
    "utm_term",
    "src",
    "sck",
  ] as const;
  const utm: Record<string, string> = {};
  const extra: Record<string, string | number | boolean> = {};

  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined || v === null || v === "") continue;
    if ((utmKeys as readonly string[]).includes(k)) {
      utm[k] = String(v);
    } else {
      extra[k] = v;
    }
  }

  return Object.keys(utm).length > 0 ? { ...extra, utm } : extra;
}

async function criarTransacaoRyzeHub(input: CriarPixInput, amount: number): Promise<CriarPixResult> {
  const key = ryzeApiKey();
  if (!key) throw new Error("Pagamento indisponível no momento. Tente novamente.");

  const customerDocument = digits(input.customerDocument);
  const productName = input.description.trim() || "Meu Atestado";
  const postbackUrl = input.postbackUrl || defaultPostbackUrl();
  const metadata = buildRyzeMetadata(input.metadata);

  const body: Record<string, unknown> = {
    amount,
    customer_name: input.customerName.trim(),
    customer_email: input.customerEmail.trim().toLowerCase(),
    customer_phone: phoneBr(input.customerPhone),
    customer_document: customerDocument,
    product_name: productName,
    product_description: productName,
    ...(postbackUrl ? { postback_url: postbackUrl } : {}),
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
  };

  const res = await fetch(`${RYZEHUB_API_BASE}/api/pix`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "MeuAtestado-Webhook/1.0",
      "X-Api-Key": key,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const text = await res.text();
  if (!res.ok) sanitizeProviderError(res.status, text, "ryzehub");

  let json: {
    success?: boolean;
    data?: {
      id?: string;
      external_id?: string;
      externalId?: string;
      referenceCode?: string;
      status?: string;
      amount?: number;
      createdAt?: string;
      created_at?: string;
      feeDetails?: { totalFee?: number };
      fee_amount?: number;
      netAmount?: number;
      net_amount?: number;
      pix?: { qrCode?: { emv?: string; image?: string | null }; emv?: string; qr_code?: string };
    };
  };
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    sanitizeProviderError(res.status, text);
  }

  const data = json.data;
  const emv = (data?.pix?.qrCode?.emv || data?.pix?.emv || "").trim();
  if (!data?.id || !emv) {
    console.error("[pagamento] resposta sem QR", text.slice(0, 400));
    throw new Error("Não foi possível gerar o Pix. Tente novamente.");
  }

  let qrImage = (data.pix?.qrCode?.image || data.pix?.qr_code || "").trim() || null;
  if (!qrImage) {
    try {
      qrImage = await QRCode.toDataURL(emv, { width: 280, margin: 1 });
    } catch {
      qrImage = null;
    }
  }

  const fee = Number(data.feeDetails?.totalFee ?? data.fee_amount ?? 0) || 0;
  const net = Number(data.netAmount ?? data.net_amount ?? amount - fee) || amount - fee;

  return {
    id: data.id,
    provider: "ryzehub",
    externalId: data.external_id || data.externalId,
    referenceCode: data.referenceCode,
    status: (data.status || "PENDING").toUpperCase(),
    amount: Number(data.amount ?? amount),
    emv,
    qrImage,
    feeAmount: fee,
    netAmount: Math.max(0, Math.round(net * 100) / 100),
    createdAt: data.createdAt || data.created_at || new Date().toISOString(),
  };
}

async function criarTransacaoCyberHub(input: CriarPixInput, amount: number): Promise<CriarPixResult> {
  const key = cyberApiKey();
  if (!key) throw new Error("Pagamento indisponível no momento. Tente novamente.");

  const customerDocument = digits(input.customerDocument);
  const customerDocumentType =
    customerDocument.length === 14 ? ("cnpj" as const) : ("cpf" as const);

  const body = {
    amount,
    customerName: input.customerName.trim(),
    customerEmail: input.customerEmail.trim().toLowerCase(),
    customerPhone: phoneIntl(input.customerPhone),
    customerDocument,
    customerDocumentType,
    description: input.description.trim() || "Meu Atestado",
    metadata: Object.fromEntries(
      Object.entries(input.metadata).filter(([, v]) => v !== undefined && v !== null && v !== ""),
    ),
  };

  const res = await fetch(`${CYBERHUB_API_BASE}/payments/transactions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": key,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const text = await res.text();
  if (!res.ok) sanitizeProviderError(res.status, text, "cyberhub");

  let json: {
    success?: boolean;
    data?: {
      id?: string;
      external_id?: string;
      externalId?: string;
      referenceCode?: string;
      status?: string;
      amount?: number;
      createdAt?: string;
      feeDetails?: { totalFee?: number };
      netAmount?: number;
      pix?: { qrCode?: { emv?: string; image?: string | null } };
    };
  };
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    sanitizeProviderError(res.status, text);
  }

  const data = json.data;
  const emv = data?.pix?.qrCode?.emv?.trim();
  if (!data?.id || !emv) {
    console.error("[pagamento] resposta sem QR", text.slice(0, 400));
    throw new Error("Não foi possível gerar o Pix. Tente novamente.");
  }

  let qrImage = data.pix?.qrCode?.image?.trim() || null;
  if (!qrImage) {
    try {
      qrImage = await QRCode.toDataURL(emv, { width: 280, margin: 1 });
    } catch {
      qrImage = null;
    }
  }

  const fee = Number(data.feeDetails?.totalFee ?? 0) || 0;
  const net = Number(data.netAmount ?? amount - fee) || amount - fee;

  return {
    id: data.id,
    provider: "cyberhub",
    externalId: data.external_id || data.externalId,
    referenceCode: data.referenceCode,
    status: data.status || "PENDING",
    amount: Number(data.amount ?? amount),
    emv,
    qrImage,
    feeAmount: fee,
    netAmount: Math.max(0, Math.round(net * 100) / 100),
    createdAt: data.createdAt || new Date().toISOString(),
  };
}

export async function criarTransacaoPix(input: CriarPixInput): Promise<CriarPixResult> {
  const amount = Math.round(input.amount * 100) / 100;
  if (!(amount >= 0.01)) throw new Error("Valor de pagamento inválido.");

  const active = await getActivePaymentGateway();
  if (active === "cyberhub") {
    return criarTransacaoCyberHub(input, amount);
  }
  return criarTransacaoRyzeHub(input, amount);
}

async function buscarTransacaoNoProvedor(
  id: string,
  provider: PaymentGatewayProvider,
): Promise<{
  id: string;
  status: string;
  amount: number;
  feeAmount?: number;
  netAmount?: number;
  paidAt?: string | null;
}> {
  const key = provider === "ryzehub" ? ryzeApiKey() : cyberApiKey();
  if (!key) throw new Error("Pagamento indisponível no momento. Tente novamente.");

  const url =
    provider === "ryzehub"
      ? `${RYZEHUB_API_BASE}/api/pix/transactions/${encodeURIComponent(id)}`
      : `${CYBERHUB_API_BASE}/payments/transactions/${encodeURIComponent(id)}`;

  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "MeuAtestado-Webhook/1.0",
      "X-Api-Key": key,
    },
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) sanitizeProviderError(res.status, text);
  const json = JSON.parse(text) as {
    data?: {
      id?: string;
      status?: string;
      amount?: number;
      feeAmount?: number;
      fee_amount?: number;
      netAmount?: number;
      net_amount?: number;
      paidAt?: string | null;
      paid_at?: string | null;
    };
  };
  const d = json.data;
  if (!d?.id) throw new Error("Pagamento não encontrado.");
  return {
    id: d.id,
    status: (d.status || "").toUpperCase(),
    amount: Number(d.amount ?? 0),
    feeAmount: d.fee_amount ?? d.feeAmount,
    netAmount: d.net_amount ?? d.netAmount,
    paidAt: d.paid_at ?? d.paidAt ?? null,
  };
}

export async function buscarTransacao(
  id: string,
  providerHint?: PaymentGatewayProvider,
): Promise<{
  id: string;
  status: string;
  amount: number;
  feeAmount?: number;
  netAmount?: number;
  paidAt?: string | null;
}> {
  if (providerHint) {
    return buscarTransacaoNoProvedor(id, providerHint);
  }
  const active = await getActivePaymentGateway();
  const primary: PaymentGatewayProvider = id.startsWith("tx_") ? "ryzehub" : active;
  try {
    return await buscarTransacaoNoProvedor(id, primary);
  } catch (err) {
    const fallback: PaymentGatewayProvider = primary === "ryzehub" ? "cyberhub" : "ryzehub";
    const fallbackKey = fallback === "ryzehub" ? ryzeApiKey() : cyberApiKey();
    if (!fallbackKey) throw err;
    return buscarTransacaoNoProvedor(id, fallback);
  }
}
