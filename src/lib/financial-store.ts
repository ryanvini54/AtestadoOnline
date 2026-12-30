import { randomBytes } from "node:crypto";
import { dateKeyBrazil, shiftDateKey } from "./admin-period.ts";
import { maskCpfFormatted } from "./cpf-validation.ts";
import { listarPagamentos } from "./pagamento-store.ts";
import { getRedis, REDIS_KEYS } from "./redis.ts";
import { computeX1Metrics, listarVendasX1, refundX1Sale } from "./x1-sales-store.ts";

export type FinancialDatePreset =
  | "today"
  | "yesterday"
  | "last_7d"
  | "last_30d"
  | "current_month"
  | "custom"
  | "all";

export type FinancialChannel = "all" | "checkout" | "x1";
export type FinancialTxStatus = "confirmed" | "pending" | "cancelled" | "refunded";

export type FinancialTransaction = {
  id: string;
  channel: "checkout" | "x1";
  transactionId: string;
  leadId: string | null;
  customerName: string;
  customerContactMasked: string;
  representativeId: string;
  representativeName: string;
  planLabel: string;
  paymentMethod: string;
  acquisitionSource: string;
  status: FinancialTxStatus;
  paymentProofVerified: boolean;
  grossAmountCents: number;
  deductionsCents: number;
  refundedCents: number;
  netAmountCents: number;
  createdAt: string;
  confirmedAt: string | null;
};

export type FinancialFilter = {
  datePreset?: FinancialDatePreset;
  from?: string | null;
  to?: string | null;
  channel?: FinancialChannel;
  representative?: string;
  plan?: string;
  paymentMethod?: string;
  paymentStatus?: FinancialTxStatus | "all";
  acquisitionSource?: string;
};

export function resolveFinancialDateWindow(
  preset: FinancialDatePreset = "all",
  fromIso?: string | null,
  toIso?: string | null,
  nowMs = Date.now(),
): { startMs: number; endMs: number } {
  if (preset === "custom" && fromIso && toIso) {
    const startMs = Date.parse(fromIso);
    const endMs = Date.parse(toIso);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      return { startMs, endMs: endMs + (toIso.length === 10 ? 86_399_999 : 0) };
    }
  }
  const todayKey = dateKeyBrazil(new Date(nowMs));
  const startOfTodayBrt = Date.parse(`${todayKey}T00:00:00-03:00`);
  if (preset === "today") return { startMs: startOfTodayBrt, endMs: nowMs };
  if (preset === "yesterday") {
    const yKey = shiftDateKey(todayKey, -1);
    return {
      startMs: Date.parse(`${yKey}T00:00:00-03:00`),
      endMs: startOfTodayBrt - 1,
    };
  }
  if (preset === "last_7d") {
    const startKey = shiftDateKey(todayKey, -6);
    return { startMs: Date.parse(`${startKey}T00:00:00-03:00`), endMs: nowMs };
  }
  if (preset === "last_30d") {
    const startKey = shiftDateKey(todayKey, -29);
    return { startMs: Date.parse(`${startKey}T00:00:00-03:00`), endMs: nowMs };
  }
  if (preset === "current_month") {
    const monthStartKey = `${todayKey.slice(0, 7)}-01`;
    return { startMs: Date.parse(`${monthStartKey}T00:00:00-03:00`), endMs: nowMs };
  }
  return { startMs: 0, endMs: nowMs };
}

type FinancialAuditEntry = {
  id: string;
  action: string;
  transactionId: string;
  reason: string;
  actor: string;
  createdAt: string;
};

const g = globalThis as typeof globalThis & {
  __meuatestadoFinAudit?: FinancialAuditEntry[];
  __meuatestadoCheckoutRefunds?: Record<string, { amountCents: number; reason: string; refundedAt: string }>;
};

export function resetFinancialAuditForTests() {
  g.__meuatestadoFinAudit = [];
  g.__meuatestadoCheckoutRefunds = {};
}

export async function recordCheckoutRefund(
  transactionId: string,
  amountCents: number,
  reason: string,
  actor = "admin",
) {
  const refunds = (g.__meuatestadoCheckoutRefunds ??= {});
  refunds[transactionId] = {
    amountCents,
    reason,
    refundedAt: new Date().toISOString(),
  };
  const log: FinancialAuditEntry = {
    id: `faud_${randomBytes(5).toString("hex")}`,
    action: "financial.checkout.refunded",
    transactionId,
    reason,
    actor,
    createdAt: new Date().toISOString(),
  };
  (g.__meuatestadoFinAudit ??= []).unshift(log);
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.financialAudit, {
        refunds,
        audit: g.__meuatestadoFinAudit.slice(0, 500),
      });
    } catch {
      /* ignore */
    }
  }
  return log;
}

export async function getConsolidatedFinancialData(
  filter: FinancialFilter = {},
  options?: { nowMs?: number; eligibleX1LeadsCount?: number },
) {
  const [{ sales: x1Sales, auditLogs: x1Audit }, checkoutPayments] = await Promise.all([
    listarVendasX1(),
    listarPagamentos(),
  ]);

  const checkoutRefunds = g.__meuatestadoCheckoutRefunds ?? {};
  const seenTxnKeys = new Set<string>();
  const allTransactions: FinancialTransaction[] = [];

  // 1. Vendas X1 primeiro — se houver paymentTransactionId vinculado, marca para evitar contagem dupla com checkout
  for (const s of x1Sales) {
    if (s.paymentTransactionId) seenTxnKeys.add(s.paymentTransactionId);
    const isConfirmed = s.paymentStatus === "confirmed" && s.paymentProofVerified;
    const isRefunded = s.paymentStatus === "refunded";
    const refundedCents = isRefunded ? s.refundAmountCents || s.finalAmountCents : 0;
    const gross = isConfirmed || isRefunded ? s.finalAmountCents : 0;
    const net = isConfirmed
      ? Math.max(0, s.finalAmountCents - s.deductionsCents)
      : isRefunded
        ? Math.max(0, s.finalAmountCents - refundedCents - s.deductionsCents)
        : 0;

    allTransactions.push({
      id: s.id,
      channel: "x1",
      transactionId: s.paymentTransactionId || s.id,
      leadId: s.leadId,
      customerName: s.customerName,
      customerContactMasked: s.customerCpfMasked || s.customerPhone || s.customerEmail || "—",
      representativeId: s.assignedRepId,
      representativeName: s.assignedRepName,
      planLabel: s.planLabel,
      paymentMethod: s.paymentMethod,
      acquisitionSource: s.acquisitionSource || "whatsapp_x1",
      status: s.paymentStatus,
      paymentProofVerified: s.paymentProofVerified,
      grossAmountCents: gross,
      deductionsCents: isConfirmed || isRefunded ? s.deductionsCents : 0,
      refundedCents,
      netAmountCents: net,
      createdAt: s.createdAt,
      confirmedAt: s.confirmedAt,
    });
  }

  // 2. Pagamentos do checkout automático (pulando transações já reconciliadas como X1)
  for (const p of checkoutPayments) {
    if (seenTxnKeys.has(p.transactionId) || seenTxnKeys.has(p.orderId)) continue;
    seenTxnKeys.add(p.transactionId);
    seenTxnKeys.add(p.orderId);

    const refInfo = checkoutRefunds[p.transactionId] || checkoutRefunds[p.orderId];
    const mappedStatus: FinancialTxStatus = refInfo
      ? "refunded"
      : p.status === "paid"
        ? "confirmed"
        : p.status === "pending"
          ? "pending"
          : "cancelled";

    const gross = mappedStatus === "confirmed" || mappedStatus === "refunded" ? p.amountCents : 0;
    const feeCents = Math.round((p.feeAmount || 0) * 100);
    const refundedCents = refInfo ? Math.min(gross, refInfo.amountCents) : 0;
    const net =
      mappedStatus === "confirmed"
        ? Math.max(0, gross - feeCents)
        : mappedStatus === "refunded"
          ? Math.max(0, gross - refundedCents - feeCents)
          : 0;

    allTransactions.push({
      id: p.orderId,
      channel: "checkout",
      transactionId: p.transactionId,
      leadId: p.solicitacaoId ?? null,
      customerName: p.customer.name,
      customerContactMasked: p.customer.document ? maskCpfFormatted(p.customer.document) : "—",
      representativeId: "auto_checkout",
      representativeName: "Checkout Automático",
      planLabel: p.diasAfastamento ? `${p.diasAfastamento} dia(s)` : p.products[0]?.name || "Atestado",
      paymentMethod: "pix",
      acquisitionSource: p.tracking?.utm_source || "site_direto",
      status: mappedStatus,
      paymentProofVerified: mappedStatus === "confirmed" || mappedStatus === "refunded",
      grossAmountCents: gross,
      deductionsCents: mappedStatus === "confirmed" || mappedStatus === "refunded" ? feeCents : 0,
      refundedCents,
      netAmountCents: net,
      createdAt: p.createdAt,
      confirmedAt: p.paidAt ?? null,
    });
  }

  const { startMs, endMs } = resolveFinancialDateWindow(
    filter.datePreset ?? "all",
    filter.from,
    filter.to,
    options?.nowMs ?? Date.now(),
  );

  const filtered = allTransactions
    .filter((t) => {
      const ts = Date.parse(t.confirmedAt || t.createdAt);
      if (Number.isFinite(ts) && (ts < startMs || ts > endMs)) return false;
      if (filter.channel && filter.channel !== "all" && t.channel !== filter.channel) return false;
      if (filter.representative && t.representativeId !== filter.representative) return false;
      if (filter.plan && t.planLabel !== filter.plan) return false;
      if (filter.paymentMethod && t.paymentMethod !== filter.paymentMethod) return false;
      if (filter.paymentStatus && filter.paymentStatus !== "all" && t.status !== filter.paymentStatus) {
        return false;
      }
      if (filter.acquisitionSource && t.acquisitionSource !== filter.acquisitionSource) return false;
      return true;
    })
    .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));

  let confirmedCount = 0;
  let pendingCount = 0;
  let pendingAmountCents = 0;
  let cancelledCount = 0;
  let refundedCount = 0;
  let grossRevenueCents = 0;
  let netRevenueCents = 0;
  let refundedCents = 0;
  let deductionsCents = 0;
  let checkoutConfirmedCount = 0;
  let x1ConfirmedCount = 0;

  const repStats = new Map<string, { id: string; name: string; confirmedCount: number; grossCents: number; netCents: number }>();

  for (const t of filtered) {
    if (t.status === "confirmed" && t.paymentProofVerified) {
      confirmedCount += 1;
      grossRevenueCents += t.grossAmountCents;
      deductionsCents += t.deductionsCents;
      netRevenueCents += t.netAmountCents;
      if (t.channel === "checkout") checkoutConfirmedCount += 1;
      else x1ConfirmedCount += 1;
    } else if (t.status === "pending") {
      pendingCount += 1;
      pendingAmountCents += t.grossAmountCents;
    } else if (t.status === "cancelled") {
      cancelledCount += 1;
    } else if (t.status === "refunded") {
      refundedCount += 1;
      grossRevenueCents += t.grossAmountCents;
      refundedCents += t.refundedCents;
      deductionsCents += t.deductionsCents;
      netRevenueCents += t.netAmountCents;
    }

    const r = repStats.get(t.representativeId) ?? {
      id: t.representativeId,
      name: t.representativeName,
      confirmedCount: 0,
      grossCents: 0,
      netCents: 0,
    };
    if (t.status === "confirmed" && t.paymentProofVerified) {
      r.confirmedCount += 1;
      r.grossCents += t.grossAmountCents;
      r.netCents += t.netAmountCents;
    }
    repStats.set(t.representativeId, r);
  }

  const avgOrderValueCents =
    confirmedCount > 0 ? Math.round(grossRevenueCents / confirmedCount) : 0;

  const filteredX1 = x1Sales.filter((s) => {
    const ts = Date.parse(s.confirmedAt || s.createdAt);
    return !Number.isFinite(ts) || (ts >= startMs && ts <= endMs);
  });
  const x1Metrics = computeX1Metrics(filteredX1, options?.eligibleX1LeadsCount);

  return {
    summary: {
      totalTransactions: filtered.length,
      confirmedPayments: confirmedCount,
      checkoutConfirmedCount,
      x1ConfirmedCount,
      pendingPayments: pendingCount,
      pendingAmountCents,
      cancelledTransactions: cancelledCount,
      refundedTransactions: refundedCount,
      grossRevenueCents,
      refundedCents,
      deductionsCents,
      netRevenueCents,
      avgOrderValueCents,
      x1ConversionRatePct: x1Metrics.x1ConversionRatePct,
    },
    x1Metrics,
    representativePerformance: Array.from(repStats.values()).sort((a, b) => b.grossCents - a.grossCents),
    transactions: filtered,
    auditTrail: [
      ...(g.__meuatestadoFinAudit ?? []),
      ...x1Audit.map((a) => ({
        id: a.id,
        action: a.action,
        transactionId: a.saleId,
        reason: JSON.stringify(a.metadata),
        actor: a.actor,
        createdAt: a.createdAt,
      })),
    ].slice(0, 100),
  };
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  const s = String(raw ?? "");
  // Previne CSV formula injection em Excel/Sheets
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function generateFinancialCsv(transactions: FinancialTransaction[]): string {
  const header = [
    "ID",
    "Canal",
    "TransactionId",
    "Cliente",
    "ContatoMascarado",
    "Representante",
    "Plano",
    "MetodoPagamento",
    "Origem",
    "Status",
    "Comprovado",
    "BrutoBRL",
    "DeducoesBRL",
    "EstornoBRL",
    "LiquidoBRL",
    "CriadoEm",
    "ConfirmadoEm",
  ].join(",");

  const rows = transactions.map((t) =>
    [
      t.id,
      t.channel,
      t.transactionId,
      t.customerName,
      t.customerContactMasked,
      t.representativeName,
      t.planLabel,
      t.paymentMethod,
      t.acquisitionSource,
      t.status,
      t.paymentProofVerified ? "sim" : "nao",
      (t.grossAmountCents / 100).toFixed(2),
      (t.deductionsCents / 100).toFixed(2),
      (t.refundedCents / 100).toFixed(2),
      (t.netAmountCents / 100).toFixed(2),
      t.createdAt,
      t.confirmedAt || "",
    ]
      .map(escapeCsvCell)
      .join(","),
  );

  return `\uFEFF${header}\n${rows.join("\n")}`;
}

export { refundX1Sale };
