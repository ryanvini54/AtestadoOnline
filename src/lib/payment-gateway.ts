import QRCode from "qrcode";
import { readEnv } from "./env.ts";

const API_BASE = "https://app.sigilopay.com.br/api/v1";

function sigiloCredentials(): { publicKey: string; secretKey: string } {
  const publicKey = readEnv("SIGILOPAY_PUBLIC_KEY");
  const secretKey = readEnv("SIGILOPAY_SECRET_KEY");
  if (!publicKey || !secretKey) {
    throw new Error("Pagamento indisponível no momento. Tente novamente.");
  }
  return { publicKey, secretKey };
}

function sanitizeProviderError(status: number, body: string): never {
  console.error("[sigilopay-pix] falha HTTP", status, body.slice(0, 400));
  if (status === 401 || status === 403) {
    throw new Error("Pagamento indisponível no momento. Tente novamente.");
  }
  if (status === 400) {
    throw new Error("Não foi possível gerar o Pix. Confira seus dados e tente de novo.");
  }
  throw new Error("Não foi possível gerar o pagamento. Tente novamente em instantes.");
}

export type CriarPixInput = {
  identifier?: string;
  amount: number;
  customerName: string;
  customerEmail: string;
  customerDocument: string;
  customerPhone: string;
  callbackUrl?: string;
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

function formatBrPhone(phone: string): string {
  let d = digits(phone);
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d || "(11) 99999-9999";
}

export async function criarTransacaoPix(input: CriarPixInput): Promise<CriarPixResult> {
  const amount = Math.round(input.amount * 100) / 100;
  if (!(amount >= 0.01)) throw new Error("Valor de pagamento inválido.");

  const { publicKey, secretKey } = sigiloCredentials();
  const identifier = input.identifier || `pix_${Date.now()}`;

  const body = {
    identifier,
    amount,
    client: {
      name: input.customerName.trim(),
      email: input.customerEmail.trim().toLowerCase(),
      phone: formatBrPhone(input.customerPhone),
      document: digits(input.customerDocument),
    },
    products: [
      {
        id: "avaliacao-medica",
        name: "Avaliação médica online",
        quantity: 1,
        price: amount,
      },
    ],
    metadata: Object.fromEntries(
      Object.entries(input.metadata)
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .map(([k, v]) => [k, String(v)]),
    ),
    ...(input.callbackUrl ? { callbackUrl: input.callbackUrl } : {}),
  };

  const res = await fetch(`${API_BASE}/gateway/pix/receive`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-public-key": publicKey,
      "x-secret-key": secretKey,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const text = await res.text();
  if (!res.ok) sanitizeProviderError(res.status, text);

  let json: {
    transactionId?: string;
    status?: string;
    fee?: number;
    order?: { id?: string };
    pix?: { code?: string; image?: string | null; base64?: string | null };
    data?: {
      transactionId?: string;
      status?: string;
      fee?: number;
      order?: { id?: string };
      pix?: { code?: string; image?: string | null; base64?: string | null };
    };
  };
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    sanitizeProviderError(res.status, text);
  }

  const data = json.data && typeof json.data === "object" ? json.data : json;
  const transactionId = data.transactionId?.trim();
  const emv = data.pix?.code?.trim();
  if (!transactionId || !emv) {
    console.error("[sigilopay-pix] resposta sem QR", text.slice(0, 400));
    throw new Error("Não foi possível gerar o Pix. Tente novamente.");
  }

  let qrImage = data.pix?.image?.trim() || null;
  if (!qrImage) {
    try {
      qrImage = await QRCode.toDataURL(emv, { width: 280, margin: 1 });
    } catch {
      qrImage = null;
    }
  }

  const fee = Number(data.fee ?? 0) || 0;
  const net = Math.max(0, Math.round((amount - fee) * 100) / 100);

  return {
    id: transactionId,
    externalId: identifier,
    referenceCode: data.order?.id,
    status: data.status || "PENDING",
    amount,
    emv,
    qrImage,
    feeAmount: fee,
    netAmount: net,
    createdAt: new Date().toISOString(),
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
  const { publicKey, secretKey } = sigiloCredentials();
  const res = await fetch(`${API_BASE}/gateway/transactions?id=${encodeURIComponent(id)}`, {
    headers: {
      "x-public-key": publicKey,
      "x-secret-key": secretKey,
    },
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) sanitizeProviderError(res.status, text);

  const json = JSON.parse(text) as {
    id?: string;
    status?: string;
    amount?: number;
    chargeAmount?: number;
    payedAt?: string | null;
    paidAt?: string | null;
    data?: {
      id?: string;
      status?: string;
      amount?: number;
      chargeAmount?: number;
      payedAt?: string | null;
      paidAt?: string | null;
    };
  };
  const d = json.data && typeof json.data === "object" ? json.data : json;
  if (!d?.id) throw new Error("Pagamento não encontrado.");

  const rawAmount = Number(d.chargeAmount ?? d.amount ?? 0);
  return {
    id: d.id,
    status: (d.status || "").toUpperCase(),
    amount: rawAmount,
    paidAt: d.payedAt ?? d.paidAt ?? null,
  };
}
