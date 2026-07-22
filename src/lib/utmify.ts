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

function apiToken(): string | undefined {
  return readEnv("UTMIFY_API_TOKEN") || readEnv("UTMIFY_TOKEN");
}

/** Formata Date/ISO para o padrão UTC da Utmify. */
export function toUtmifyUtc(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().replace("T", " ").slice(0, 19);
  }
  return d.toISOString().replace("T", " ").slice(0, 19);
}

export async function enviarPedidoUtmify(input: UtmifyOrderInput): Promise<void> {
  const token = apiToken();
  if (!token) {
    console.error("[utmify] token ausente — pedido não enviado");
    return;
  }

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
      console.error("[utmify] falha", res.status, text.slice(0, 500));
      return;
    }
  } catch (err) {
    console.error("[utmify] erro de rede", err);
  }
}
