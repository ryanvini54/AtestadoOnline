import QRCode from "qrcode";
import { readEnv } from "./env.ts";

const API_BASE = "https://api.usecyberhub.com/v1";

function apiKey(): string {
  const key =
    readEnv("CYBERHUB_API_KEY") || readEnv("GATEWAY_API_KEY") || readEnv("PAYMENT_API_KEY");
  if (!key) throw new Error("Pagamento indisponível no momento. Tente novamente.");
  return key;
}

function sanitizeProviderError(status: number, body: string): never {
  // Nunca expor nome do provedor ao cliente
  console.error("[pagamento] falha HTTP", status, body.slice(0, 400));
  if (status === 401 || status === 403) {
    throw new Error("Pagamento indisponível no momento. Tente novamente.");
  }
  if (status === 400) {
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

function phoneIntl(phone: string) {
  let d = digits(phone);
  if (d.length >= 10 && d.length <= 11) d = `55${d}`;
  return d;
}

export async function criarTransacaoPix(input: CriarPixInput): Promise<CriarPixResult> {
  const amount = Math.round(input.amount * 100) / 100;
  if (!(amount >= 0.01)) throw new Error("Valor de pagamento inválido.");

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

  const res = await fetch(`${API_BASE}/payments/transactions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": apiKey(),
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

export async function buscarTransacao(id: string): Promise<{
  id: string;
  status: string;
  amount: number;
  feeAmount?: number;
  netAmount?: number;
  paidAt?: string | null;
}> {
  const res = await fetch(`${API_BASE}/payments/transactions/${encodeURIComponent(id)}`, {
    headers: { "X-API-Key": apiKey() },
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
      netAmount?: number;
      paidAt?: string | null;
    };
  };
  const d = json.data;
  if (!d?.id) throw new Error("Pagamento não encontrado.");
  return {
    id: d.id,
    status: (d.status || "").toUpperCase(),
    amount: Number(d.amount ?? 0),
    feeAmount: d.feeAmount,
    netAmount: d.netAmount,
    paidAt: d.paidAt ?? null,
  };
}
