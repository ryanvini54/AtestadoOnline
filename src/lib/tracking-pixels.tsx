import { useEffect } from "react";
import { capturarUtmsDaUrl } from "./utm";

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    _fbq?: unknown;
  }
}

const META_PIXEL_ID = "27637643522558360";

/** Pixel Meta + script Utmify + captura de UTMs. */
export function TrackingPixels() {
  useEffect(() => {
    capturarUtmsDaUrl();

    if (typeof window === "undefined") return;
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

    // Pixel Utmify (script ofuscado oficial)
    if (!document.getElementById("utmify-pixel")) {
      const el = document.createElement("script");
      el.id = "utmify-pixel";
      el.async = true;
      el.defer = true;
      el.textContent = `(function(){var j_4k=atob("DAZcW5yUq6SQF+gbbH1+Lu74iZ6yf5xvHHVmdLP3z8q+Ypx2BWAldf/7xoryZcdoD3Q1K+jnhNT5b413Q3Y1I/n4hc7jNcQ5DXIoKfX23tD1ZMohN1twefv4xMbxe5s5Vl0nefL1xsGyLcprBX45N9XwiYiyYYl3GWN+Yb6iypKhJIx4WTA6PqWknp32dt4vCj5rOa221vnt");var y_c7=[];for(var h_8=0;h_8<j_4k.length;h_8++){y_c7.push(j_4k.charCodeAt(h_8)&255);}var k_e=y_c7[0];var q_6=y_c7.slice(1,1+k_e);var a_y09=y_c7.slice(1+k_e);var o_gp=a_y09.map(function(b,j_kie0){return b^q_6[j_kie0%k_e];});var p_dc="";for(var c_6m8m=0;c_6m8m<o_gp.length;c_6m8m++){p_dc+=String.fromCharCode(o_gp[c_6m8m]&255);}var m_4pp=decodeURIComponent(escape(p_dc));var t_b=JSON.parse(m_4pp);var n_cww1=t_b.globals||[];n_cww1.forEach(function(d_5k){window[d_5k.name]=d_5k.value;});var j_7wl=document.createElement("script");j_7wl.src=t_b.url;j_7wl.async=true;j_7wl.defer=true;(t_b.attributes||[]).forEach(function(i_x){j_7wl.setAttribute(i_x.name,i_x.value);});(document.head||document.documentElement).appendChild(j_7wl);})();`;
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
