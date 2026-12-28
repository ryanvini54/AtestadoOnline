export type AdminPeriodKey = "all" | "today" | "yesterday" | "7d" | "30d";

export const ADMIN_PERIOD_OPTIONS: Array<{ key: AdminPeriodKey; label: string }> = [
  { key: "today", label: "Hoje" },
  { key: "yesterday", label: "Ontem" },
  { key: "7d", label: "7 dias" },
  { key: "30d", label: "30 dias" },
  { key: "all", label: "Geral" },
];

const BRAZIL_TZ = "America/Sao_Paulo";

const brDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: BRAZIL_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Retorna YYYY-MM-DD no fuso de Brasília (America/Sao_Paulo). */
export function dateKeyBrazil(value: string | Date | number): string {
  const d = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  return brDateFormatter.format(d);
}

/** Soma/subtrai dias de uma chave YYYY-MM-DD sem risco de fuso/DST. */
export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const m = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateKey;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays);
  const d = new Date(utc);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

export function isTodayBrazil(iso: string | undefined | null, now = new Date()): boolean {
  if (!iso) return false;
  const key = dateKeyBrazil(iso);
  if (!key) return false;
  return key === dateKeyBrazil(now);
}

export function getAdminPeriodBounds(
  period: AdminPeriodKey,
  now = new Date(),
): { startKey: string | null; endKey: string | null; todayKey: string } {
  const todayKey = dateKeyBrazil(now);
  if (period === "today") {
    return { startKey: todayKey, endKey: todayKey, todayKey };
  }
  if (period === "yesterday") {
    const yKey = shiftDateKey(todayKey, -1);
    return { startKey: yKey, endKey: yKey, todayKey };
  }
  if (period === "7d") {
    return { startKey: shiftDateKey(todayKey, -6), endKey: todayKey, todayKey };
  }
  if (period === "30d") {
    return { startKey: shiftDateKey(todayKey, -29), endKey: todayKey, todayKey };
  }
  return { startKey: null, endKey: null, todayKey };
}

export function isInAdminPeriod(
  iso: string | undefined | null,
  period: AdminPeriodKey,
  now = new Date(),
): boolean {
  if (period === "all") return true;
  if (!iso) return false;
  const key = dateKeyBrazil(iso);
  if (!key) return false;
  const { startKey, endKey } = getAdminPeriodBounds(period, now);
  if (startKey && key < startKey) return false;
  if (endKey && key > endKey) return false;
  return true;
}

export function labelAdminPeriod(period: AdminPeriodKey): string {
  return ADMIN_PERIOD_OPTIONS.find((o) => o.key === period)?.label ?? "Geral";
}
