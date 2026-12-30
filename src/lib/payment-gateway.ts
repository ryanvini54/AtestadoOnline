import QRCode from "qrcode";
import { readEnv } from "./env.ts";

const API_BASE = "https://api.ryzehubpayments.com";

function apiKey(): string {
  const key =
    readEnv("RYZEHUB_API_KEY") ||
    readEnv("GATEWAY_API_KEY") ||
    readEnv("PAYMENT_API_KEY") ||
    readEnv("CYBERHUB_API_KEY");
  if (!key) throw new Error("Pagamento indisponível no momento. Tente novamente.");
  return key;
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

function sanitizeProviderError(status: number, body: string): never {
  // Nunca expor nome do provedor ao cliente
  console.error("[pagamento] falha HTTP", status, body.slice(0, 400));
  if (status === 401 || status === 403) {
    throw new Error("Pagamento indisponível no momento. Tente novamente.");
  }
  if (status === 400 || status === 422) {
    throw new Error("Não foi possível gerar o Pix. Confira seus dados e tente de novo.");
  }
  throw new Error("Não foi possível gerar o pagamento. Tente novamente em instantes.");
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

function buildRyzeMetadata(
  raw: Record<string, string | number | boolean | null | undefined>,
): Record<string, unknown> {
  const utmKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "src", "sck"] as const;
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

export async function criarTransacaoPix(input: CriarPixInput): Promise<CriarPixResult> {
  const amount = Math.round(input.amount * 100) / 100;
  if (!(amount >= 0.01)) throw new Error("Valor de pagamento inválido.");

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

  const res = await fetch(`${API_BASE}/api/pix`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": apiKey(),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const text = await res.text();
  if (!res.ok) sanitizeProviderError(res.status, text);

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

export async function buscarTransacao(id: string): Promise<{
  id: string;
  status: string;
  amount: number;
  feeAmount?: number;
  netAmount?: number;
  paidAt?: string | null;
}> {
  const res = await fetch(`${API_BASE}/api/pix/transactions/${encodeURIComponent(id)}`, {
    headers: { "X-Api-Key": apiKey() },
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
