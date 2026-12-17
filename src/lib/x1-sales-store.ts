import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { normalizeBrPhoneE164 } from "./integration-events.ts";
import { labelDias, precoPorDias } from "./precos-atestado.ts";
import { getRedis, REDIS_KEYS } from "./redis.ts";

export type X1PaymentStatus = "pending" | "confirmed" | "cancelled" | "refunded";
export type X1PaymentMethod = "pix" | "pix_link" | "card" | "transfer" | "other";

export type X1SaleRecord = {
  id: string;
  leadId: string | null;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  customerCpfMasked: string | null;
  assignedRepId: string;
  assignedRepName: string;
  createdAt: string;
  updatedAt: string;
  planDays: number;
  planLabel: string;
  originalPriceCents: number;
  discountCents: number;
  finalAmountCents: number;
  paymentMethod: X1PaymentMethod;
  paymentTransactionId: string | null;
  paymentStatus: X1PaymentStatus;
  paymentProofVerified: boolean;
  confirmedAt: string | null;
  refundedAt: string | null;
  refundAmountCents: number;
  refundReason: string | null;
  deductionsCents: number;
  acquisitionSource: string;
  whatsappConversationId: string | null;
  internalNotes: string | null;
  origin: "manual_admin" | "manual_crm" | "auto_reconciled";
};

export type X1AuditLog = {
  id: string;
  action: string;
  saleId: string;
  actor: string;
  metadata: Record<string, string | number | boolean | null | undefined>;
  createdAt: string;
};

type X1StoreShape = {
  sales: X1SaleRecord[];
  auditLogs: X1AuditLog[];
};

const g = globalThis as typeof globalThis & {
  __meuatestadoX1Sales?: X1StoreShape;
  __meuatestadoX1FileDisabled?: boolean;
};

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "x1-sales");
  return { dir: base, file: join(base, "store.json") };
}

export function resetX1SalesStoreForTests(custom?: Partial<X1StoreShape>) {
  const next: X1StoreShape = { sales: [], auditLogs: [], ...custom };
  g.__meuatestadoX1Sales = next;
  g.__meuatestadoX1FileDisabled = true;
  return next;
}

async function hydrate(): Promise<X1StoreShape> {
  if (g.__meuatestadoX1Sales) return g.__meuatestadoX1Sales;
  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<X1StoreShape>(REDIS_KEYS.x1Sales);
      if (remote && Array.isArray(remote.sales)) {
        g.__meuatestadoX1Sales = remote;
        return remote;
      }
    } catch (err) {
      console.error("[x1-sales-store] falha ao ler Redis", err);
    }
  }
  if (!g.__meuatestadoX1FileDisabled) {
    try {
      const { file } = storePath();
      const raw = await readFile(file, "utf8");
      const parsed = JSON.parse(raw) as X1StoreShape;
      if (Array.isArray(parsed?.sales)) {
        g.__meuatestadoX1Sales = parsed;
        return parsed;
      }
    } catch {
      /* empty store */
    }
  }
  const empty: X1StoreShape = { sales: [], auditLogs: [] };
  g.__meuatestadoX1Sales = empty;
  return empty;
}

async function persist(store: X1StoreShape): Promise<void> {
  if (store.auditLogs.length > 2000) store.auditLogs.length = 2000;
  g.__meuatestadoX1Sales = store;
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.x1Sales, store);
      return;
    } catch (err) {
      console.error("[x1-sales-store] falha ao gravar Redis", err);
    }
  }
  if (g.__meuatestadoX1FileDisabled) return;
  try {
    const { dir, file } = storePath();
    await mkdir(dir, { recursive: true });
    await writeFile(file, JSON.stringify(store), "utf8");
  } catch {
    /* ignore */
  }
}

export async function listarVendasX1(): Promise<{
  sales: X1SaleRecord[];
  auditLogs: X1AuditLog[];
}> {
  const store = await hydrate();
  return {
    sales: [...store.sales],
    auditLogs: [...store.auditLogs],
  };
}

/**
 * Registro manual de venda X1.
 * Regra crítica: registro manual SEMPRE nasce com `paymentStatus = "pending"` e
 * `paymentProofVerified = false` — nunca entra em receita confirmada sem comprovação real.
 */
export async function registerX1Sale(
  input: {
    leadId?: string | null;
    customerName: string;
    customerPhone?: string | null;
    customerEmail?: string | null;
    customerCpfMasked?: string | null;
    assignedRepId: string;
    assignedRepName: string;
    planDays: number;
    discountCents?: number;
    paymentMethod: X1PaymentMethod;
    paymentTransactionId?: string | null;
    deductionsCents?: number;
    acquisitionSource?: string;
    whatsappConversationId?: string | null;
    internalNotes?: string | null;
    origin?: "manual_admin" | "manual_crm";
  },
  actor = "admin",
): Promise<{ success: true; sale: X1SaleRecord } | { success: false; message: string }> {
  const store = await hydrate();
  const txnId = input.paymentTransactionId?.trim() || null;

  if (txnId && store.sales.some((s) => s.paymentTransactionId === txnId)) {
    return {
      success: false,
      message: `Transação ${txnId} já está vinculada a uma venda X1 (prevenção de duplicidade).`,
    };
  }

  const days = Math.max(1, Math.min(365, Math.floor(input.planDays || 1)));
  const originalPriceCents = Math.round(precoPorDias(days) * 100);
  const discountCents = Math.max(0, Math.min(originalPriceCents, Math.round(input.discountCents || 0)));
  const finalAmountCents = Math.max(0, originalPriceCents - discountCents);
  const deductionsCents = Math.max(0, Math.round(input.deductionsCents || 0));
  const now = new Date().toISOString();

  const sale: X1SaleRecord = {
    id: `x1_${randomBytes(6).toString("hex")}`,
    leadId: input.leadId?.trim() || null,
    customerName: input.customerName.trim(),
    customerPhone: normalizeBrPhoneE164(input.customerPhone),
    customerEmail: input.customerEmail?.trim().toLowerCase() || null,
    customerCpfMasked: input.customerCpfMasked?.trim() || null,
    assignedRepId: input.assignedRepId.trim(),
    assignedRepName: input.assignedRepName.trim(),
    createdAt: now,
    updatedAt: now,
    planDays: days,
    planLabel: labelDias(days),
    originalPriceCents,
    discountCents,
    finalAmountCents,
    paymentMethod: input.paymentMethod,
    paymentTransactionId: txnId,
    paymentStatus: "pending",
    paymentProofVerified: false,
    confirmedAt: null,
    refundedAt: null,
    refundAmountCents: 0,
    refundReason: null,
    deductionsCents,
    acquisitionSource: input.acquisitionSource?.trim() || "whatsapp_x1",
    whatsappConversationId: input.whatsappConversationId?.trim() || null,
    internalNotes: input.internalNotes?.trim() || null,
    origin: input.origin ?? "manual_admin",
  };

  store.sales.unshift(sale);
  store.auditLogs.unshift({
    id: `x1aud_${randomBytes(6).toString("hex")}`,
    action: "x1_sale.registered_pending",
    saleId: sale.id,
    actor,
    metadata: {
      finalAmountCents,
      paymentMethod: sale.paymentMethod,
      assignedRepId: sale.assignedRepId,
    },
    createdAt: now,
  });

  await persist(store);
  return { success: true, sale };
}

/**
 * Confirma pagamento X1 mediante comprovação verificada (transação real).
 */
export async function confirmX1SaleWithVerifiedEvidence(
  saleId: string,
  evidence: {
    verifiedTransactionId: string;
    deductionsCents?: number;
    paidAt?: string;
  },
  actor = "payment_verifier",
): Promise<{ success: true; sale: X1SaleRecord } | { success: false; message: string }> {
  const txnId = evidence.verifiedTransactionId.trim();
  if (!txnId || txnId.length < 4) {
    return {
      success: false,
      message: "Comprovação verificada exigida (paymentTransactionId válido).",
    };
  }
  const store = await hydrate();
  const sale = store.sales.find((s) => s.id === saleId);
  if (!sale) return { success: false, message: "Venda X1 não encontrada." };
  if (sale.paymentStatus === "refunded" || sale.paymentStatus === "cancelled") {
    return { success: false, message: `Venda ${sale.id} está ${sale.paymentStatus}.` };
  }

  const duplicateTxn = store.sales.find(
    (s) => s.id !== sale.id && s.paymentTransactionId === txnId,
  );
  if (duplicateTxn) {
    return {
      success: false,
      message: `Transação ${txnId} já confirmada na venda ${duplicateTxn.id}.`,
    };
  }

  const now = evidence.paidAt || new Date().toISOString();
  sale.paymentTransactionId = txnId;
  sale.paymentStatus = "confirmed";
  sale.paymentProofVerified = true;
  sale.confirmedAt = sale.confirmedAt || now;
  if (typeof evidence.deductionsCents === "number") {
    sale.deductionsCents = Math.max(0, Math.round(evidence.deductionsCents));
  }
  sale.updatedAt = new Date().toISOString();

  store.auditLogs.unshift({
    id: `x1aud_${randomBytes(6).toString("hex")}`,
    action: "x1_sale.payment_confirmed",
    saleId: sale.id,
    actor,
    metadata: { verifiedTransactionId: txnId, confirmedAt: sale.confirmedAt },
    createdAt: sale.updatedAt,
  });

  await persist(store);
  return { success: true, sale };
}

/**
 * Reconcilia automaticamente um pagamento confirmado por webhook com venda X1 pendente correspondente,
 * evitando venda duplicada quando o vendedor registrou previamente no painel.
 */
export async function reconcileVerifiedPaymentToX1Sale(payment: {
  orderId: string;
  transactionId: string;
  amountCents: number;
  feeCents?: number;
  paidAt?: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
}): Promise<{ matched: boolean; saleId?: string; alreadyConfirmed?: boolean }> {
  const store = await hydrate();
  const existingByTxn = store.sales.find(
    (s) =>
      s.paymentTransactionId === payment.transactionId || s.paymentTransactionId === payment.orderId,
  );
  if (existingByTxn) {
    if (existingByTxn.paymentStatus === "confirmed" && existingByTxn.paymentProofVerified) {
      return { matched: true, saleId: existingByTxn.id, alreadyConfirmed: true };
    }
    if (existingByTxn.paymentStatus === "pending") {
      await confirmX1SaleWithVerifiedEvidence(
        existingByTxn.id,
        {
          verifiedTransactionId: payment.transactionId,
          deductionsCents: payment.feeCents ?? existingByTxn.deductionsCents,
          paidAt: payment.paidAt,
        },
        "webhook_reconciliation",
      );
      return { matched: true, saleId: existingByTxn.id };
    }
  }

  const phone = normalizeBrPhoneE164(payment.customerPhone);
  const email = payment.customerEmail?.trim().toLowerCase() || null;

  const pendingMatch = store.sales.find(
    (s) =>
      s.paymentStatus === "pending" &&
      s.finalAmountCents === payment.amountCents &&
      ((phone && s.customerPhone === phone) || (email && s.customerEmail === email)),
  );
  if (!pendingMatch) return { matched: false };

  await confirmX1SaleWithVerifiedEvidence(
    pendingMatch.id,
    {
      verifiedTransactionId: payment.transactionId,
      deductionsCents: payment.feeCents ?? pendingMatch.deductionsCents,
      paidAt: payment.paidAt,
    },
    "webhook_reconciliation",
  );
  return { matched: true, saleId: pendingMatch.id };
}

export async function refundX1Sale(
  saleId: string,
  reason: string,
  refundAmountCents?: number,
  actor = "admin",
): Promise<{ success: true; sale: X1SaleRecord } | { success: false; message: string }> {
  const store = await hydrate();
  const sale = store.sales.find((s) => s.id === saleId);
  if (!sale) return { success: false, message: "Venda X1 não encontrada." };
  if (sale.paymentStatus !== "confirmed") {
    return { success: false, message: "Somente vendas confirmadas podem ser estornadas." };
  }
  const now = new Date().toISOString();
  const amount =
    typeof refundAmountCents === "number"
      ? Math.max(1, Math.min(sale.finalAmountCents, Math.round(refundAmountCents)))
      : sale.finalAmountCents;
  sale.paymentStatus = "refunded";
  sale.refundedAt = now;
  sale.refundAmountCents = amount;
  sale.refundReason = reason.trim() || "Estorno administrativo";
  sale.updatedAt = now;

  store.auditLogs.unshift({
    id: `x1aud_${randomBytes(6).toString("hex")}`,
    action: "x1_sale.refunded",
    saleId: sale.id,
    actor,
    metadata: { refundAmountCents: amount, reason: sale.refundReason },
    createdAt: now,
  });
  await persist(store);
  return { success: true, sale };
}

export async function cancelX1Sale(
  saleId: string,
  reason: string,
  actor = "admin",
): Promise<{ success: true; sale: X1SaleRecord } | { success: false; message: string }> {
  const store = await hydrate();
  const sale = store.sales.find((s) => s.id === saleId);
  if (!sale) return { success: false, message: "Venda X1 não encontrada." };
  if (sale.paymentStatus === "confirmed") {
    return { success: false, message: "Use estorno (refund) para vendas já confirmadas." };
  }
  const now = new Date().toISOString();
  sale.paymentStatus = "cancelled";
  sale.internalNotes = [sale.internalNotes, `Cancelado: ${reason.trim()}`].filter(Boolean).join(" | ");
  sale.updatedAt = now;

  store.auditLogs.unshift({
    id: `x1aud_${randomBytes(6).toString("hex")}`,
    action: "x1_sale.cancelled",
    saleId: sale.id,
    actor,
    metadata: { reason },
    createdAt: now,
  });
  await persist(store);
  return { success: true, sale };
}

export function computeX1Metrics(sales: X1SaleRecord[], eligibleX1LeadsCount = 0) {
  let confirmedX1Sales = 0;
  let pendingX1Payments = 0;
  let cancelledSales = 0;
  let refundedSales = 0;
  let grossX1RevenueCents = 0;
  let totalRefundsCents = 0;
  let totalDeductionsCents = 0;

  const repMap = new Map<string, { repId: string; repName: string; sales: number; confirmed: number; revenueCents: number }>();
  const planMap = new Map<string, { planLabel: string; count: number; confirmed: number; revenueCents: number }>();
  const sourceMap = new Map<string, { source: string; count: number; confirmed: number; revenueCents: number }>();

  for (const s of sales) {
    const isConfirmed = s.paymentStatus === "confirmed" && s.paymentProofVerified;
    const isRefunded = s.paymentStatus === "refunded";
    if (isConfirmed) {
      confirmedX1Sales += 1;
      grossX1RevenueCents += s.finalAmountCents;
      totalDeductionsCents += s.deductionsCents;
    } else if (s.paymentStatus === "pending") {
      pendingX1Payments += 1;
    } else if (s.paymentStatus === "cancelled") {
      cancelledSales += 1;
    } else if (isRefunded) {
      refundedSales += 1;
      grossX1RevenueCents += s.finalAmountCents;
      totalRefundsCents += s.refundAmountCents || s.finalAmountCents;
      totalDeductionsCents += s.deductionsCents;
    }

    const repEntry = repMap.get(s.assignedRepId) ?? {
      repId: s.assignedRepId,
      repName: s.assignedRepName,
      sales: 0,
      confirmed: 0,
      revenueCents: 0,
    };
    repEntry.sales += 1;
    if (isConfirmed) {
      repEntry.confirmed += 1;
      repEntry.revenueCents += s.finalAmountCents;
    }
    repMap.set(s.assignedRepId, repEntry);

    const planEntry = planMap.get(s.planLabel) ?? {
      planLabel: s.planLabel,
      count: 0,
      confirmed: 0,
      revenueCents: 0,
    };
    planEntry.count += 1;
    if (isConfirmed) {
      planEntry.confirmed += 1;
      planEntry.revenueCents += s.finalAmountCents;
    }
    planMap.set(s.planLabel, planEntry);

    const srcKey = s.acquisitionSource || "whatsapp_x1";
    const srcEntry = sourceMap.get(srcKey) ?? {
      source: srcKey,
      count: 0,
      confirmed: 0,
      revenueCents: 0,
    };
    srcEntry.count += 1;
    if (isConfirmed) {
      srcEntry.confirmed += 1;
      srcEntry.revenueCents += s.finalAmountCents;
    }
    sourceMap.set(srcKey, srcEntry);
  }

  const netX1RevenueCents = Math.max(0, grossX1RevenueCents - totalRefundsCents - totalDeductionsCents);
  const avgX1OrderValueCents =
    confirmedX1Sales > 0 ? Math.round(grossX1RevenueCents / confirmedX1Sales) : 0;
  const x1ConversionRatePct =
    eligibleX1LeadsCount > 0
      ? Number(((confirmedX1Sales / eligibleX1LeadsCount) * 100).toFixed(1))
      : sales.length > 0
        ? Number(((confirmedX1Sales / sales.length) * 100).toFixed(1))
        : 0;

  return {
    totalX1Sales: sales.length,
    confirmedX1Sales,
    pendingX1Payments,
    cancelledSales,
    refundedSales,
    grossX1RevenueCents,
    netX1RevenueCents,
    totalRefundsCents,
    avgX1OrderValueCents,
    x1ConversionRatePct,
    byRepresentative: Array.from(repMap.values()).sort((a, b) => b.revenueCents - a.revenueCents),
    byPlan: Array.from(planMap.values()).sort((a, b) => b.revenueCents - a.revenueCents),
    byAcquisitionSource: Array.from(sourceMap.values()).sort((a, b) => b.revenueCents - a.revenueCents),
  };
}
