import { readEnv } from "./env.ts";
import type { TrackingUtms } from "./utm.ts";

export type UtmifyStatus = "waiting_payment" | "paid" | "refused" | "refunded" | "chargedback";

export type UtmifyOrderInput = {
  orderId: string;
  status: UtmifyStatus;
  createdAtUtc: string; // YYYY-MM-DD HH:MM:SS
  approvedDateUtc: string | null;
  refundedAtUtc?: string | null;
  customer: {
    name: string;
    email: string;
    phone: string | null;
    document: string | null;
    ip?: string;
  };
  products: Array<{
    id: string;
    name: string;
    quantity: number;
    priceInCents: number;
  }>;
  tracking: TrackingUtms;
  totalPriceInCents: number;
  gatewayFeeInCents: number;
  userCommissionInCents: number;
};

/**
 * Tokens Utmify — pode ter 2 contas (ex.: Meta + Google Ads).
 * UTMIFY_API_TOKEN / UTMIFY_TOKEN = principal (Meta)
 * UTMIFY_API_TOKEN_GOOGLE / UTMIFY_API_TOKEN_2 = segunda (Google Ads)
 */
function apiTokens(): string[] {
  const tokens = [
    readEnv("UTMIFY_API_TOKEN") || readEnv("UTMIFY_TOKEN"),
    readEnv("UTMIFY_API_TOKEN_GOOGLE") || readEnv("UTMIFY_API_TOKEN_2"),
  ].filter((t): t is string => Boolean(t && t.trim()));
  return [...new Set(tokens.map((t) => t.trim()))];
}

/** Formata Date/ISO para o padrão UTC da Utmify. */
export function toUtmifyUtc(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().replace("T", " ").slice(0, 19);
  }
  return d.toISOString().replace("T", " ").slice(0, 19);
}

async function enviarParaToken(
  token: string,
  input: UtmifyOrderInput,
  label: string,
): Promise<void> {
  const body = {
    orderId: input.orderId,
    platform: "MeuAtestado",
    paymentMethod: "pix" as const,
    status: input.status,
    createdAt: input.createdAtUtc,
    approvedDate: input.approvedDateUtc,
    refundedAt: input.refundedAtUtc ?? null,
    customer: {
      name: input.customer.name,
      email: input.customer.email,
      phone: input.customer.phone,
      document: input.customer.document,
      country: "BR",
      ip: input.customer.ip,
    },
    products: input.products.map((p) => ({
      id: p.id,
      name: p.name,
      planId: null,
      planName: null,
      quantity: p.quantity,
      priceInCents: p.priceInCents,
    })),
    trackingParameters: {
      src: input.tracking.src,
      sck: input.tracking.sck,
      utm_source: input.tracking.utm_source,
      utm_campaign: input.tracking.utm_campaign,
      utm_medium: input.tracking.utm_medium,
      utm_content: input.tracking.utm_content,
      utm_term: input.tracking.utm_term,
    },
    commission: {
      totalPriceInCents: input.totalPriceInCents,
      gatewayFeeInCents: input.gatewayFeeInCents,
      userCommissionInCents: Math.max(0, input.userCommissionInCents),
      currency: "BRL" as const,
    },
  };

  try {
    const res = await fetch("https://api.utmify.com.br/api-credentials/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-token": token,
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      console.error(`[utmify:${label}] falha`, res.status, text.slice(0, 500));
    }
  } catch (err) {
    console.error(`[utmify:${label}] erro de rede`, err);
  }
}

/** Envia o pedido para todas as contas Utmify configuradas (Meta + Google) após consentimento. */
export async function enviarPedidoUtmify(
  input: UtmifyOrderInput,
  analyticsConsent: boolean,
): Promise<void> {
  if (!analyticsConsent) return;

  const tokens = apiTokens();
  if (tokens.length === 0) {
    console.error("[utmify] token ausente — pedido não enviado");
    return;
  }

  const labels = ["meta", "google"];
  await Promise.all(
    tokens.map((token, i) => enviarParaToken(token, input, labels[i] || `tok${i + 1}`)),
  );
}
