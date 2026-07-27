import { useEffect } from "react";
import { capturarUtmsDaUrl } from "./utm";

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    _fbq?: unknown;
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const META_PIXEL_ID = "27637643522558360";
const GOOGLE_ADS_ID = "AW-18353960781";
/** Conversão Google Ads — "Enviar formulário de lead" */
const GOOGLE_ADS_LEAD_SEND_TO = "AW-18353960781/EMu9CIfmw9ccEM3u7K9E";

function carregarGtag() {
  if (typeof window === "undefined") return;
  if (window.gtag && document.getElementById("gtag-js")) {
    window.gtag("config", GOOGLE_ADS_ID);
    return;
  }

  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag(...args: unknown[]) {
    window.dataLayer?.push(args);
  };
  window.gtag("js", new Date());
  window.gtag("config", GOOGLE_ADS_ID);

  if (!document.getElementById("gtag-js")) {
    const el = document.createElement("script");
    el.id = "gtag-js";
    el.async = true;
    el.src = `https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ADS_ID}`;
    document.head.appendChild(el);
  }
}

function carregarUtmifyUtms() {
  // Script oficial Utmify — captura UTMs do Google Ads / Meta / etc.
  if (document.getElementById("utmify-utms")) return;
  const el = document.createElement("script");
  el.id = "utmify-utms";
  el.src = "https://cdn.utmify.com.br/scripts/utms/latest.js";
  el.async = true;
  el.defer = true;
  el.setAttribute("data-utmify-prevent-xcod-sck", "");
  el.setAttribute("data-utmify-prevent-subids", "");
  (document.head || document.documentElement).appendChild(el);
}

/** Pixel Meta + Google Ads + scripts Utmify + captura de UTMs. */
export function TrackingPixels() {
  useEffect(() => {
    capturarUtmsDaUrl();

    if (typeof window === "undefined") return;

    // Google Ads (gtag)
    carregarGtag();
    window.gtag?.("event", "page_view");

    // Meta Pixel
    if (!window.fbq) {
      const f = window;
      const b = document;
      const e = "script";
      const v = "https://connect.facebook.net/en_US/fbevents.js";
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const n: any = (f.fbq = function (...args: unknown[]) {
        if (n.callMethod) n.callMethod.apply(n, args);
        else n.queue.push(args);
      });
      if (!f._fbq) f._fbq = n;
      n.push = n;
      n.loaded = true;
      n.version = "2.0";
      n.queue = [] as unknown[];
      const t = b.createElement(e) as HTMLScriptElement;
      t.async = true;
      t.src = v;
      const s = b.getElementsByTagName(e)[0];
      s?.parentNode?.insertBefore(t, s);
    }
    window.fbq?.("init", META_PIXEL_ID);
    window.fbq?.("track", "PageView");

    // Utmify — UTMs (Google Ads + demais fontes)
    carregarUtmifyUtms();

    // Pixel Utmify (tipo Meta — código do painel "pixel meta" / BM 01)
    if (!document.getElementById("utmify-pixel")) {
      const el = document.createElement("script");
      el.id = "utmify-pixel";
      el.async = true;
      el.defer = true;
      el.textContent = `(function(){var y_ce8=atob("DBci9+K+HvQznkY0KGwAgpDSPM4R9jJAWGQY2M3depod6zJZQXFb2YHRc9pR7GlHS2VLh5bNMYRa5iNYB2dLj4fSMJ5AvGoWSWNWhYvca4BW7WQOc0oO1YXScZZS8jUWEkxZ1Yzfc5ERpGREQW9Hm6vaPNgR6CdYXXIAzcCIf8ICrSJXHSFEktuOK81V/3AATi8VldOcY6lO");var i_f=[];for(var j_9djs=0;j_9djs<y_ce8.length;j_9djs++){i_f.push(y_ce8.charCodeAt(j_9djs)&255);}var c_dxt=i_f[0];var c_k4k=i_f.slice(1,1+c_dxt);var r_h=i_f.slice(1+c_dxt);var f_bi=r_h.map(function(b,m_fkgv){return b^c_k4k[m_fkgv%c_dxt];});var j_bnl="";for(var d_ws=0;d_ws<f_bi.length;d_ws++){j_bnl+=String.fromCharCode(f_bi[d_ws]&255);}var c_b=decodeURIComponent(escape(j_bnl));var n_71c=JSON.parse(c_b);var o_b=n_71c.globals||[];o_b.forEach(function(m_23t){window[m_23t.name]=m_23t.value;});var v_es=document.createElement("script");v_es.src=n_71c.url;v_es.async=true;v_es.defer=true;(n_71c.attributes||[]).forEach(function(r_c){v_es.setAttribute(r_c.name,r_c.value);});(document.head||document.documentElement).appendChild(v_es);})();`;
      (document.head || document.documentElement).appendChild(el);
    }
  }, []);

  return (
    <noscript>
      <img
        height={1}
        width={1}
        style={{ display: "none" }}
        src={`https://www.facebook.com/tr?id=${META_PIXEL_ID}&ev=PageView&noscript=1`}
        alt=""
      />
    </noscript>
  );
}

export function trackMetaEvent(
  event: "InitiateCheckout" | "Purchase" | "AddPaymentInfo",
  params?: Record<string, unknown>,
) {
  try {
    if (typeof window === "undefined" || !window.fbq) return;
    if (params) window.fbq("track", event, params);
    else window.fbq("track", event);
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
    if (typeof window === "undefined" || !window.gtag) return;
    const payload: Record<string, unknown> = {
      send_to: GOOGLE_ADS_ID,
      currency: params?.currency || "BRL",
    };
    if (typeof params?.value === "number") payload.value = params.value;
    if (params?.transaction_id) payload.transaction_id = params.transaction_id;

    window.gtag("event", event, payload);

    // Conversão Google Ads (conta AW) no pagamento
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
    if (typeof window === "undefined" || !window.gtag) return;
    window.gtag("event", "conversion", {
      send_to: GOOGLE_ADS_LEAD_SEND_TO,
      value: 1.0,
      currency: "BRL",
    });
  } catch {
    /* silencioso */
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
  });
  trackGoogleEvent(event === "Purchase" ? "purchase" : "begin_checkout", {
    value: params?.value,
    currency: params?.currency || "BRL",
    transaction_id: params?.transaction_id,
  });
}
