import { readEnv } from "../../src/lib/env.ts";
import { getConsolidatedFinancialData, resolveFinancialDateWindow, type FinancialDatePreset } from "../../src/lib/financial-store.ts";
import { getRecoveryAnalytics } from "./automation-engine.ts";
import { loadCrmStore } from "./store.ts";

export type AnalyticsRange =
  | "today"
  | "yesterday"
  | "last_7d"
  | "last_30d"
  | "current_month"
  | "custom"
  | "daily"
  | "weekly"
  | "monthly"
  | "all";

export function parseDateRange(
  range: AnalyticsRange = "last_30d",
  fromIso?: string | null,
  toIso?: string | null,
  nowMs = Date.now(),
): { range: AnalyticsRange; preset: FinancialDatePreset; startMs: number; endMs: number } {
  const presetMap: Record<AnalyticsRange, FinancialDatePreset> = {
    today: "today",
    daily: "today",
    yesterday: "yesterday",
    last_7d: "last_7d",
    weekly: "last_7d",
    last_30d: "last_30d",
    monthly: "last_30d",
    current_month: "current_month",
    custom: "custom",
    all: "all",
  };
  const preset = presetMap[range] ?? "last_30d";
  const { startMs, endMs } = resolveFinancialDateWindow(preset, fromIso, toIso, nowMs);
  return { range, preset, startMs, endMs };
}

function inWindow(iso: string | null | undefined, startMs: number, endMs: number): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t >= startMs && t <= endMs;
}

export async function getCrmAnalytics(params?: {
  range?: AnalyticsRange;
  from?: string | null;
  to?: string | null;
  nowMs?: number;
}) {
  const nowMs = params?.nowMs ?? Date.now();
  const { range, preset, startMs, endMs } = parseDateRange(
    params?.range ?? "last_30d",
    params?.from,
    params?.to,
    nowMs,
  );

  const [store, recovery] = await Promise.all([loadCrmStore(), getRecoveryAnalytics()]);

  const stageMap = new Map(store.pipelineStages.map((s) => [s.id, s]));

  const leadsInRange = store.leads.filter((l) => inWindow(l.createdAt, startMs, endMs));
  const eventsInRange = store.leadEvents.filter((e) => inWindow(e.occurredAt, startMs, endMs));
  const refsInRange = store.leadRequestRefs.filter((r) => inWindow(r.lastSyncedAt, startMs, endMs));
  const convsInRange = store.conversations.filter((c) => inWindow(c.createdAt, startMs, endMs));

  const newLeads = leadsInRange.length;
  let activeLeads = 0;
  let abandonedForms = 0;
  let convertedLeads = 0;

  for (const l of store.leads) {
    const slug = stageMap.get(l.currentStageId)?.slug ?? "new_lead";
    if (l.customerStatus !== "unsubscribed" && slug !== "lost" && slug !== "closed" && slug !== "unsubscribed") {
      activeLeads += 1;
    }
    if (slug === "remarketing" || slug === "request_pending_completion") {
      abandonedForms += 1;
    }
    if (slug === "sale_confirmed" || slug === "request_completed" || l.customerStatus === "customer") {
      convertedLeads += 1;
    }
  }

  const eligibleX1LeadsCount = store.leads.filter(
    (l) => l.source.includes("whatsapp") || l.source.includes("x1"),
  ).length;

  const financial = await getConsolidatedFinancialData(
    { datePreset: preset, from: params?.from ?? null, to: params?.to ?? null },
    { nowMs, eligibleX1LeadsCount },
  );

  const sourceMap = new Map<string, number>();
  const campaignMap = new Map<string, number>();
  for (const l of leadsInRange) {
    const src = l.source || "direct";
    sourceMap.set(src, (sourceMap.get(src) || 0) + 1);
    const camp = l.acquisitionCampaign || "(sem campanha)";
    campaignMap.set(camp, (campaignMap.get(camp) || 0) + 1);
  }

  const distinctLeadIdsForEvent = (types: string[]) => {
    const set = new Set<string>();
    for (const ev of eventsInRange) {
      if (types.includes(ev.eventType)) set.add(ev.leadId);
    }
    return set;
  };

  const formStartLeads = distinctLeadIdsForEvent(["form.started"]);
  const formCompletedLeads = distinctLeadIdsForEvent(["form.step_completed"]);
  const checkoutStartLeads = distinctLeadIdsForEvent(["checkout.started", "payment.pending"]);
  const abandonedEventLeads = distinctLeadIdsForEvent(["form.abandoned"]);
  abandonedForms = Math.max(abandonedForms, abandonedEventLeads.size);

  const confirmedPaymentRefs = refsInRange.filter((r) => r.paymentStatusSummary === "paid");
  const confirmedPaymentLeads = new Set(confirmedPaymentRefs.map((r) => r.leadId));
  for (const ev of eventsInRange) {
    if (ev.eventType === "payment.confirmed") confirmedPaymentLeads.add(ev.leadId);
  }

  const completedRequestRefs = refsInRange.filter(
    (r) =>
      r.requestStatusSummary === "request.completed" ||
      r.requestStatusSummary === "concluido" ||
      r.requestStatusSummary === "entregue",
  );
  const completedRequestLeads = new Set(completedRequestRefs.map((r) => r.leadId));
  for (const l of store.leads) {
    const slug = stageMap.get(l.currentStageId)?.slug;
    if ((slug === "sale_confirmed" || slug === "request_completed") && inWindow(l.updatedAt, startMs, endMs)) {
      completedRequestLeads.add(l.id);
    }
  }

  const uniqueLeadsCount = store.leads.length;
  const confirmedSales = financial.summary.confirmedPayments || confirmedPaymentLeads.size;
  const conversionBase = newLeads > 0 ? newLeads : uniqueLeadsCount;
  const conversionRatePct =
    conversionBase > 0 ? Number(((confirmedSales / conversionBase) * 100).toFixed(1)) : 0;
  const abandonmentRatePct =
    uniqueLeadsCount > 0 ? Number(((abandonedForms / uniqueLeadsCount) * 100).toFixed(1)) : 0;

  let respondedConversations = 0;
  const responseLatenciesSec: number[] = [];
  for (const conv of store.conversations) {
    const msgs = store.messages
      .filter((m) => m.conversationId === conv.id)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const firstInbound = msgs.find((m) => m.direction === "inbound");
    if (!firstInbound) continue;
    const firstOutboundAfter = msgs.find(
      (m) => m.direction === "outbound" && Date.parse(m.createdAt) >= Date.parse(firstInbound.createdAt),
    );
    if (firstOutboundAfter) {
      respondedConversations += 1;
      const diffSec = Math.max(
        0,
        Math.round((Date.parse(firstOutboundAfter.createdAt) - Date.parse(firstInbound.createdAt)) / 1000),
      );
      responseLatenciesSec.push(diffSec);
    }
  }
  const inboundConvsCount = store.conversations.filter((c) =>
    store.messages.some((m) => m.conversationId === c.id && m.direction === "inbound"),
  ).length;
  const whatsappResponseRatePct =
    inboundConvsCount > 0 ? Number(((respondedConversations / inboundConvsCount) * 100).toFixed(1)) : 0;
  const avgResponseTimeSeconds =
    responseLatenciesSec.length > 0
      ? Math.round(responseLatenciesSec.reduce((a, b) => a + b, 0) / responseLatenciesSec.length)
      : null;

  const pendingConversations = store.conversations.filter(
    (c) => c.status === "open" || c.status === "waiting_human" || (c.unreadCount ?? 0) > 0,
  ).length;

  // Performance por representante (combinando leads atribuídos + financeiro/X1)
  const userReps = store.users
    .filter((u) => u.isActive && (u.role === "sales_agent" || u.role === "manager" || u.role === "super_admin"))
    .map((u) => {
      const assignedLeads = store.leads.filter((l) => l.assignedUserId === u.id).length;
      const finRep = financial.representativePerformance.find((r) => r.id === u.id || r.name === u.name);
      return {
        repId: u.id,
        repName: u.name,
        role: u.role,
        assignedLeads,
        confirmedSales: finRep?.confirmedCount ?? 0,
        grossRevenueCents: finRep?.grossCents ?? 0,
      };
    });

  // Daily series (7 or 14 buckets)
  const dayBuckets = new Map<
    string,
    { label: string; leads: number; abandoned: number; confirmed: number }
  >();
  const bucketCount = range === "today" || range === "yesterday" || range === "daily" || range === "last_7d" || range === "weekly" ? 7 : 14;
  for (let i = bucketCount - 1; i >= 0; i--) {
    const d = new Date(nowMs - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const label = `${key.slice(8, 10)}/${key.slice(5, 7)}`;
    dayBuckets.set(key, { label, leads: 0, abandoned: 0, confirmed: 0 });
  }
  for (const l of store.leads) {
    const bucket = dayBuckets.get(l.createdAt.slice(0, 10));
    if (bucket) bucket.leads += 1;
  }
  for (const ev of store.leadEvents) {
    const bucket = dayBuckets.get(ev.occurredAt.slice(0, 10));
    if (!bucket) continue;
    if (ev.eventType === "form.abandoned") bucket.abandoned += 1;
    if (ev.eventType === "payment.confirmed" || ev.eventType === "request.completed") {
      bucket.confirmed += 1;
    }
  }

  const conversionFunnel = [
    { stage: "Leads Captados", count: newLeads },
    { stage: "Formulário Iniciado", count: formStartLeads.size },
    { stage: "Etapa Concluída", count: formCompletedLeads.size },
    { stage: "Checkout / Pix", count: checkoutStartLeads.size },
    { stage: "Pagamento Confirmado", count: confirmedSales },
    { stage: "Solicitação Entregue", count: completedRequestLeads.size },
  ];

  const operationalAlerts: Array<{
    id: string;
    severity: "info" | "warning" | "critical";
    title: string;
    detail: string;
  }> = [];

  if (!readEnv("META_WA_ACCESS_TOKEN") || !readEnv("META_WA_PHONE_NUMBER_ID")) {
    operationalAlerts.push({
      id: "alert_wa_unconfigured",
      severity: "warning",
      title: "Meta WhatsApp Cloud API aguardando credenciais",
      detail: "Mensagens ficam registradas na fila local até configurar META_WA_ACCESS_TOKEN e META_WA_PHONE_NUMBER_ID.",
    });
  }
  if (pendingConversations > 0) {
    operationalAlerts.push({
      id: "alert_waiting_human",
      severity: "info",
      title: `${pendingConversations} conversa(s) pendente(s) de resposta`,
      detail: "Conversas abertas ou escaladas aguardam atendente na Inbox WhatsApp.",
    });
  }

  return {
    range,
    windowStart: startMs > 0 ? new Date(startMs).toISOString() : null,
    windowEnd: new Date(endMs).toISOString(),
    uniqueLeads: uniqueLeadsCount,
    newLeads,
    activeLeads,
    convertedLeads,
    leadsBySource: Array.from(sourceMap, ([source, count]) => ({ source, count })).sort(
      (a, b) => b.count - a.count,
    ),
    leadsByCampaign: Array.from(campaignMap, ([campaign, count]) => ({ campaign, count })).sort(
      (a, b) => b.count - a.count,
    ),
    formStarts: formStartLeads.size,
    formCompletions: formCompletedLeads.size,
    abandonedForms,
    abandonmentRatePct,
    checkoutStarts: checkoutStartLeads.size,
    confirmedPayments: confirmedPaymentLeads.size,
    confirmedSales,
    grossRevenueCents: financial.summary.grossRevenueCents,
    netRevenueCents: financial.summary.netRevenueCents,
    avgOrderValueCents: financial.summary.avgOrderValueCents,
    completedRequests: completedRequestLeads.size,
    conversionRatePct,
    remarketingRecovery: recovery,
    whatsappConversations: convsInRange.length,
    pendingConversations,
    whatsappResponseRatePct,
    avgResponseTimeSeconds,
    representativePerformance: userReps,
    x1Performance: financial.x1Metrics,
    acquisitionSeries: Array.from(dayBuckets.values()),
    conversionFunnel,
    activityTimeline: store.leadEvents.slice(0, 25),
    operationalAlerts,
    metricDefinitions: {
      uniqueLeads: "Total de contatos únicos em crm_leads.",
      grossRevenueCents: "Soma de pagamentos confirmados (checkout + X1 deduplicados). Pendentes nunca entram.",
      netRevenueCents: "Receita bruta confirmada menos estornos e deduções explícitas.",
      avgOrderValueCents: "Receita bruta confirmada dividida por vendas confirmadas.",
      conversionRatePct: "Vendas confirmadas dividido por novos leads no período (%).",
    },
  };
}
