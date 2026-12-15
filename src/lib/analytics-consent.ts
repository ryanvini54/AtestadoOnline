import { useEffect, useState } from "react";

type ConsentChoice = "granted" | "denied" | null;

const CONSENT_KEY = "meuatestado:analytics-consent:v1";
const CONSENT_EVENT = "meuatestado:analytics-consent-change";
const VISITOR_COOKIE = "ma_analytics_id";
const RETENTION_DAYS = 60;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
const VISITOR_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isBrowser() {
  return typeof window !== "undefined";
}

export function readAnalyticsConsent(): ConsentChoice {
  if (!isBrowser()) return null;
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { choice?: unknown; expiresAt?: unknown };
    if (
      (saved.choice !== "granted" && saved.choice !== "denied") ||
      typeof saved.expiresAt !== "number" ||
      saved.expiresAt <= Date.now()
    ) {
      localStorage.removeItem(CONSENT_KEY);
      return null;
    }
    return saved.choice;
  } catch {
    return null;
  }
}

export function hasAnalyticsConsent() {
  return readAnalyticsConsent() === "granted";
}

export function shouldTrackAnalyticsPath(pathname: string) {
  return !pathname.startsWith("/validar/") && !pathname.startsWith("/MfcgzQhVNZkBWLL");
}

function deleteOptionalCookies() {
  if (!isBrowser()) return;
  const names = [VISITOR_COOKIE, "_ga", "_gid", "_gcl_au", "_fbp", "_fbc"];
  for (const name of names) {
    document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
    if (window.location.protocol === "https:") {
      document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax; Secure`;
    }
  }
}

export function setAnalyticsConsent(choice: Exclude<ConsentChoice, null>) {
  if (!isBrowser()) return;
  try {
    localStorage.setItem(
      CONSENT_KEY,
      JSON.stringify({ choice, expiresAt: Date.now() + RETENTION_MS }),
    );
  } catch {
    if (choice === "granted") return;
  }

  if (choice === "denied") {
    deleteOptionalCookies();
    try {
      localStorage.removeItem("meuatestado:utms-v1");
    } catch {
      // Analytics remains disabled even when browser storage cannot be cleared.
    }
  }
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

export function useAnalyticsConsent(): ConsentChoice {
  const [choice, setChoice] = useState<ConsentChoice>(null);

  useEffect(() => {
    const update = () => setChoice(readAnalyticsConsent());
    update();
    window.addEventListener(CONSENT_EVENT, update);
    return () => window.removeEventListener(CONSENT_EVENT, update);
  }, []);

  return choice;
}

export function getAnalyticsSessionId(): string | null {
  if (!isBrowser() || !hasAnalyticsConsent()) return null;
  const existing = document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith(`${VISITOR_COOKIE}=`))
    ?.slice(VISITOR_COOKIE.length + 1);
  if (existing && VISITOR_ID_PATTERN.test(existing)) return existing;

  const sessionId = crypto.randomUUID();
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${VISITOR_COOKIE}=${sessionId}; Max-Age=${RETENTION_DAYS * 24 * 60 * 60}; Path=/; SameSite=Lax${secure}`;
  const persisted = document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith(`${VISITOR_COOKIE}=`))
    ?.slice(VISITOR_COOKIE.length + 1);
  return persisted && VISITOR_ID_PATTERN.test(persisted) ? persisted : null;
}

function safeAttributionValue(value: string | null) {
  if (!value) return undefined;
  const safe = value
    .trim()
    .replace(/[^a-zA-Z0-9._ -]/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 80);
  return safe || undefined;
}

export function getAnalyticsAttribution() {
  if (!isBrowser()) return {};
  const params = new URLSearchParams(window.location.search);
  let source = safeAttributionValue(params.get("utm_source"));
  if (!source && document.referrer) {
    try {
      source = safeAttributionValue(new URL(document.referrer).hostname);
    } catch {
      source = undefined;
    }
  }
  return {
    utmSource: source,
    utmMedium: safeAttributionValue(params.get("utm_medium")),
    utmCampaign: safeAttributionValue(params.get("utm_campaign")),
  };
}
