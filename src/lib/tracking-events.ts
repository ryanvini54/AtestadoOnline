import { hasAnalyticsConsent, shouldTrackAnalyticsPath } from "./analytics-consent.ts";

export const META_PIXEL_ID = "1210583617963577";
export const GOOGLE_ADS_ID = "AW-18353960781";
/** Conversão Google Ads — "Enviar formulário de lead" */
export const GOOGLE_ADS_LEAD_SEND_TO = "AW-18353960781/EMu9CIfmw9ccEM3u7K9E";

const FORBIDDEN_AD_KEYS = new Set([
  "cpf",
  "cpf_digits",
  "cid",
  "cid_code",
  "doenca",
  "disease",
  "diagnostico",
  "diagnosis",
  "sintoma",
  "sintomas",
  "documento",
  "patient",
  "paciente",
  "nome",
  "email",
  "telefone",
  "phone",
]);

export function sanitizeAdvertisingPayload(
  params?: Record<string, unknown>,
): Record<string, unknown> {
  if (!params) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    const lower = k.toLowerCase();
    if (FORBIDDEN_AD_KEYS.has(lower)) continue;
    if (typeof v === "string" && /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/.test(v)) continue;
    clean[k] = v;
  }
  return clean;
}

function resolveStableEventId(
  event: string,
  params?: Record<string, unknown>,
): string | undefined {
  const explicit = params?.event_id ?? params?.transaction_id ?? params?.order_id;
  if (typeof explicit === "string" && explicit.trim()) {
    return `${event}:${explicit.trim()}`;
  }
  return undefined;
}

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    _fbq?: unknown;
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function trackMetaEvent(
  event: "PageView" | "ViewContent" | "Lead" | "InitiateCheckout" | "Purchase" | "AddPaymentInfo",
  params?: Record<string, unknown>,
) {
  try {
    if (
      typeof window === "undefined" ||
      !hasAnalyticsConsent() ||
      !shouldTrackAnalyticsPath(window.location.pathname) ||
      !window.fbq
    ) {
      return;
    }
    const sanitized = sanitizeAdvertisingPayload(params);
    const eventID = resolveStableEventId(event, params);
    if (eventID) {
      window.fbq("track", event, sanitized, { eventID });
    } else if (Object.keys(sanitized).length > 0) {
      window.fbq("track", event, sanitized);
    } else {
      window.fbq("track", event);
    }
  } catch {
    /* silencioso */
  }
}

/** Eventos Google Ads (gtag) — espelha Meta para Remarketing / conversões. */
export function trackGoogleEvent(
  event: "begin_checkout" | "purchase" | "add_payment_info",
  params?: { value?: number; currency?: string; transaction_id?: string },
) {
  try {
    if (!hasAnalyticsConsent() || typeof window === "undefined" || !window.gtag) return;
    const payload: Record<string, unknown> = {
      send_to: GOOGLE_ADS_ID,
      currency: params?.currency || "BRL",
    };
    if (typeof params?.value === "number") payload.value = params.value;
    if (params?.transaction_id) payload.transaction_id = params.transaction_id;

    window.gtag("event", event, payload);

    if (event === "purchase") {
      window.gtag("event", "conversion", {
        send_to: GOOGLE_ADS_ID,
        value: params?.value,
        currency: params?.currency || "BRL",
        transaction_id: params?.transaction_id,
      });
    }
  } catch {
    /* silencioso */
  }
}

/** Conversão Google Ads: envio do formulário de lead. */
export function trackGoogleLeadConversion() {
  try {
    if (!hasAnalyticsConsent() || typeof window === "undefined" || !window.gtag) return;
    window.gtag("event", "conversion", {
      send_to: GOOGLE_ADS_LEAD_SEND_TO,
      value: 1.0,
      currency: "BRL",
    });
  } catch {
    /* silencioso */
  }
}

export function trackFunnelEvent(
  event:
    | "funnel_started"
    | "funnel_step_completed"
    | "checkout_started"
    | "payment_confirmed"
    | "funnel_abandoned",
  step?: number,
) {
  try {
    if (typeof window === "undefined") return;
    const params = typeof step === "number" ? { step } : undefined;
    if (hasAnalyticsConsent()) {
      window.gtag?.("event", event, params);
    }
    if (hasAnalyticsConsent() && shouldTrackAnalyticsPath(window.location.pathname)) {
      window.fbq?.("trackCustom", event, params);
    }
  } catch {
    /* analytics is best-effort */
  }
}

/** Dispara Meta + Google juntos (checkout / compra). */
export function trackCheckoutEvent(
  event: "InitiateCheckout" | "Purchase",
  params?: { value?: number; currency?: string; content_name?: string; transaction_id?: string },
) {
  trackMetaEvent(event, {
    value: params?.value,
    currency: params?.currency || "BRL",
    content_name: params?.content_name || "Atestado Médico",
    transaction_id: params?.transaction_id,
  });
  trackGoogleEvent(event === "Purchase" ? "purchase" : "begin_checkout", {
    value: params?.value,
    currency: params?.currency || "BRL",
    transaction_id: params?.transaction_id,
  });
}
