import { hasAnalyticsConsent } from "./analytics-consent";

export type TrackingUtms = {
  src: string | null;
  sck: string | null;
  utm_source: string | null;
  utm_campaign: string | null;
  utm_medium: string | null;
  utm_content: string | null;
  utm_term: string | null;
};

const UTM_KEY = "meuatestado:utms-v1";

const UTM_KEYS = [
  "src",
  "sck",
  "utm_source",
  "utm_campaign",
  "utm_medium",
  "utm_content",
  "utm_term",
] as const;

function emptyUtms(): TrackingUtms {
  return {
    src: null,
    sck: null,
    utm_source: null,
    utm_campaign: null,
    utm_medium: null,
    utm_content: null,
    utm_term: null,
  };
}

function pickFromSearch(search: URLSearchParams): TrackingUtms {
  const out = emptyUtms();
  for (const k of UTM_KEYS) {
    const v = search.get(k)?.trim();
    if (v) out[k] = v;
  }
  return out;
}

function mergeUtms(base: TrackingUtms, next: TrackingUtms): TrackingUtms {
  const out = { ...base };
  for (const k of UTM_KEYS) {
    if (next[k]) out[k] = next[k];
  }
  return out;
}

function hasAny(u: TrackingUtms) {
  return UTM_KEYS.some((k) => Boolean(u[k]));
}

/** Captura UTMs da URL atual e persiste (primeira atribuição + refresh de parâmetros presentes). */
export function capturarUtmsDaUrl(): TrackingUtms {
  if (typeof window === "undefined" || !hasAnalyticsConsent()) return emptyUtms();
  try {
    const fromUrl = pickFromSearch(new URLSearchParams(window.location.search));
    const saved = carregarUtms();
    const merged = hasAny(fromUrl) ? mergeUtms(saved, fromUrl) : saved;
    if (hasAny(merged)) {
      localStorage.setItem(UTM_KEY, JSON.stringify(merged));
    }
    return merged;
  } catch {
    return emptyUtms();
  }
}

export function carregarUtms(): TrackingUtms {
  if (typeof window === "undefined" || !hasAnalyticsConsent()) return emptyUtms();
  try {
    const raw = localStorage.getItem(UTM_KEY);
    if (!raw) return emptyUtms();
    const parsed = JSON.parse(raw) as Partial<TrackingUtms>;
    return {
      src: parsed.src ?? null,
      sck: parsed.sck ?? null,
      utm_source: parsed.utm_source ?? null,
      utm_campaign: parsed.utm_campaign ?? null,
      utm_medium: parsed.utm_medium ?? null,
      utm_content: parsed.utm_content ?? null,
      utm_term: parsed.utm_term ?? null,
    };
  } catch {
    return emptyUtms();
  }
}
