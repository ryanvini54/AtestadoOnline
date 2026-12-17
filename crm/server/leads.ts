import { createHash, randomBytes } from "node:crypto";
import {
  containsClinicalData,
  normalizeBrPhoneE164,
  verifyIntegrationWebhook,
  type CanonicalEventEnvelope,
} from "../../src/lib/integration-events.ts";
import { loadCrmStore, saveCrmStore } from "./store.ts";
import type {
  CrmLead,
  CrmLeadEvent,
  CrmLeadRequestRef,
  CrmStoreShape,
} from "./types.ts";

export { normalizeBrPhoneE164 };

function hashIdentifier(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

const STAGE_SLUG_ALIASES: Record<string, string> = {
  initial_contact: "first_contact",
  info_requested: "interest_identified",
  request_started: "in_progress",
  request_pending_completion: "remarketing",
  payment_pending: "awaiting_payment",
  request_completed: "sale_confirmed",
  closed: "lost",
  unsubscribed: "lost",
};

function resolveStageBySlug(store: CrmStoreShape, slug: string) {
  const exact = store.pipelineStages.find((s) => s.slug === slug && s.isActive);
  if (exact) return exact;
  const alias = STAGE_SLUG_ALIASES[slug];
  if (alias) return store.pipelineStages.find((s) => s.slug === alias && s.isActive);
  return undefined;
}

function stageIdBySlug(store: CrmStoreShape, slug: string): string {
  return resolveStageBySlug(store, slug)?.id ?? store.pipelineStages[0]?.id ?? "stage_new_lead";
}

export function createOrDeduplicateLeadInStore(
  store: CrmStoreShape,
  input: {
    name?: string | null;
    whatsapp?: string | null;
    email?: string | null;
    source?: string;
    acquisitionCampaign?: string | null;
    communicationPermission?: boolean;
  },
): { lead: CrmLead; created: boolean } {
  const phone = normalizeBrPhoneE164(input.whatsapp);
  const email = input.email?.trim().toLowerCase() || null;

  let existing = phone ? store.leads.find((l) => l.whatsappE164 === phone) : undefined;
  if (!existing && email) {
    existing = store.leads.find((l) => l.email?.toLowerCase() === email);
  }

  const now = new Date().toISOString();
  if (existing) {
    if (!existing.name && input.name?.trim()) existing.name = input.name.trim();
    if (!existing.whatsappE164 && phone) existing.whatsappE164 = phone;
    if (!existing.email && email) existing.email = email;
    if (typeof input.communicationPermission === "boolean") {
      existing.communicationPermission = input.communicationPermission;
    }
    existing.lastInteractionAt = now;
    existing.updatedAt = now;
    return { lead: existing, created: false };
  }

  const lead: CrmLead = {
    id: `lead_${randomBytes(8).toString("hex")}`,
    leadCode: `LD-${randomBytes(3).toString("hex").toUpperCase()}`,
    name: input.name?.trim() || null,
    whatsappE164: phone,
    email,
    source: input.source?.trim() || "direct",
    acquisitionCampaign: input.acquisitionCampaign?.trim() || null,
    currentStageId: stageIdBySlug(store, "new_lead"),
    assignedUserId: null,
    communicationPermission: Boolean(input.communicationPermission),
    communicationPreference: phone ? "whatsapp" : email ? "email" : "none",
    customerStatus: "lead",
    lastCompletedStep: null,
    lastCompletedStepLabel: null,
    sessionRef: null,
    lastInteractionAt: now,
    createdAt: now,
    updatedAt: now,
  };
  store.leads.unshift(lead);
  store.contactPreferences.push({
    id: `pref_${randomBytes(6).toString("hex")}`,
    leadId: lead.id,
    whatsappOptIn: Boolean(input.communicationPermission && phone),
    remarketingOptIn: Boolean(input.communicationPermission),
    preferredChannel: lead.communicationPreference,
    consentSource: lead.source,
    consentUpdatedAt: now,
    optOutAt: null,
  });
  return { lead, created: true };
}

export async function createOrDeduplicateLead(input: {
  name?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  source?: string;
  acquisitionCampaign?: string | null;
  communicationPermission?: boolean;
}) {
  const clinicalKey = containsClinicalData(input);
  if (clinicalKey) {
    throw new Error(`CLINICAL_DATA_FORBIDDEN:${clinicalKey}`);
  }
  const store = await loadCrmStore();
  const res = createOrDeduplicateLeadInStore(store, input);
  if (res.created) {
    const now = new Date().toISOString();
    store.leadEvents.unshift({
      id: `lev_${randomBytes(8).toString("hex")}`,
      eventId: `evt_${randomBytes(8).toString("hex")}`,
      leadId: res.lead.id,
      eventType: "lead.created",
      source: res.lead.source,
      metadata: {},
      processingStatus: "processed",
      occurredAt: now,
      createdAt: now,
    });
  }
  await saveCrmStore(store);
  return res;
}

export async function moveLeadStage(input: {
  leadId: string;
  stageSlug: string;
  actorUserId: string | null;
  actorType?: "user" | "system";
  reason?: string;
}): Promise<{ success: true; lead: CrmLead } | { success: false; message: string }> {
  const store = await loadCrmStore();
  const lead = store.leads.find((l) => l.id === input.leadId);
  if (!lead) return { success: false, message: "Lead não encontrado." };
  const stage = resolveStageBySlug(store, input.stageSlug);
  if (!stage) return { success: false, message: "Estágio inválido." };

  const prevStageId = lead.currentStageId;
  const now = new Date().toISOString();
  lead.currentStageId = stage.id;
  lead.updatedAt = now;
  lead.lastInteractionAt = now;

  if (stage.slug === "sale_confirmed" || stage.slug === "request_completed") {
    lead.customerStatus = "customer";
  } else if (stage.slug === "unsubscribed") {
    lead.customerStatus = "unsubscribed";
  }

  store.leadEvents.unshift({
    id: `lev_${randomBytes(8).toString("hex")}`,
    eventId: `evt_${randomBytes(8).toString("hex")}`,
    leadId: lead.id,
    eventType: "pipeline.stage_changed",
    source: input.actorType === "system" ? "automation_or_event" : "crm_ui",
    metadata: {
      fromStageId: prevStageId,
      toStageId: stage.id,
      toStageSlug: stage.slug,
      reason: input.reason || "",
    },
    processingStatus: "processed",
    occurredAt: now,
    createdAt: now,
  });

  store.auditLogs.unshift({
    id: `aud_${randomBytes(8).toString("hex")}`,
    actorUserId: input.actorUserId,
    actorType: input.actorType ?? "user",
    action: "crm.lead.stage_moved",
    resourceType: "crm_lead",
    resourceId: lead.id,
    ipHash: null,
    metadata: { fromStageId: prevStageId, toStageSlug: stage.slug, reason: input.reason || "" },
    createdAt: now,
  });

  await saveCrmStore(store);
  return { success: true, lead };
}

export async function assignLead(input: {
  leadId: string;
  toUserId: string;
  assignedByUserId: string | null;
  reason?: string;
}): Promise<{ success: true; lead: CrmLead } | { success: false; message: string }> {
  const store = await loadCrmStore();
  const lead = store.leads.find((l) => l.id === input.leadId);
  if (!lead) return { success: false, message: "Lead não encontrado." };
  const targetUser = store.users.find((u) => u.id === input.toUserId && u.isActive);
  if (!targetUser) return { success: false, message: "Responsável inválido." };

  const fromUserId = lead.assignedUserId;
  const now = new Date().toISOString();
  lead.assignedUserId = targetUser.id;
  lead.updatedAt = now;

  store.assignments.unshift({
    id: `asn_${randomBytes(8).toString("hex")}`,
    leadId: lead.id,
    fromUserId,
    toUserId: targetUser.id,
    assignedByUserId: input.assignedByUserId,
    reason: input.reason?.trim() || "Atribuição manual",
    createdAt: now,
  });

  store.leadEvents.unshift({
    id: `lev_${randomBytes(8).toString("hex")}`,
    eventId: `evt_${randomBytes(8).toString("hex")}`,
    leadId: lead.id,
    eventType: "conversation.assigned",
    source: "crm_ui",
    metadata: { fromUserId, toUserId: targetUser.id },
    processingStatus: "processed",
    occurredAt: now,
    createdAt: now,
  });

  store.auditLogs.unshift({
    id: `aud_${randomBytes(8).toString("hex")}`,
    actorUserId: input.assignedByUserId,
    actorType: "user",
    action: "crm.lead.assigned",
    resourceType: "crm_lead",
    resourceId: lead.id,
    ipHash: null,
    metadata: { fromUserId, toUserId: targetUser.id },
    createdAt: now,
  });

  await saveCrmStore(store);
  return { success: true, lead };
}

function autoStageForEvent(eventType: string): string | null {
  switch (eventType) {
    case "lead.created":
      return "new_lead";
    case "conversation.received":
      return "first_contact";
    case "form.started":
      return "in_progress";
    case "form.step_completed":
      return "interest_identified";
    case "checkout.started":
      return "offer_presented";
    case "payment.pending":
      return "awaiting_payment";
    case "payment.confirmed":
    case "request.completed":
    case "lead.converted":
      return "sale_confirmed";
    case "form.abandoned":
      return "remarketing";
    case "lead.unsubscribed":
      return "lost";
    default:
      return null;
  }
}

export async function processVerifiedEvent(envelope: CanonicalEventEnvelope): Promise<{
  ok: boolean;
  status: number;
  duplicate?: boolean;
  leadId?: string;
  error?: string;
}> {
  const offending = containsClinicalData(envelope);
  if (offending) {
    return {
      ok: false,
      status: 422,
      error: `Payload rejeitado: dado clínico proibido (${offending}).`,
    };
  }

  const store = await loadCrmStore();
  if (store.leadEvents.some((e) => e.eventId === envelope.event_id)) {
    return { ok: true, status: 200, duplicate: true };
  }

  let lead = envelope.lead_ref.lead_id
    ? store.leads.find((l) => l.id === envelope.lead_ref.lead_id)
    : undefined;

  if (!lead) {
    const res = createOrDeduplicateLeadInStore(store, {
      name: envelope.lead_ref.name,
      whatsapp: envelope.lead_ref.phone_e164,
      email: envelope.lead_ref.email,
      source: typeof envelope.metadata.utm_source === "string" ? envelope.metadata.utm_source : envelope.source,
      acquisitionCampaign:
        typeof envelope.metadata.utm_campaign === "string" ? envelope.metadata.utm_campaign : null,
      communicationPermission:
        typeof envelope.metadata.has_recovery_consent === "boolean"
          ? envelope.metadata.has_recovery_consent
          : undefined,
    });
    lead = res.lead;
  }

  const now = new Date().toISOString();
  lead.lastInteractionAt = envelope.occurred_at || now;
  lead.updatedAt = now;

  if (typeof envelope.metadata.session_ref === "string" && envelope.metadata.session_ref) {
    lead.sessionRef = envelope.metadata.session_ref;
  }

  const confirmedStep =
    typeof envelope.metadata.step === "number"
      ? envelope.metadata.step
      : envelope.event_type === "form.started"
        ? 1
        : envelope.event_type === "checkout.started" || envelope.event_type === "payment.pending"
          ? 9
          : envelope.event_type === "payment.confirmed" || envelope.event_type === "request.completed"
            ? 10
            : null;
  if (
    confirmedStep !== null &&
    (envelope.event_type === "form.started" ||
      envelope.event_type === "form.step_completed" ||
      envelope.event_type === "checkout.started" ||
      envelope.event_type === "payment.pending" ||
      envelope.event_type === "payment.confirmed" ||
      envelope.event_type === "request.completed")
  ) {
    if (!lead.lastCompletedStep || confirmedStep >= lead.lastCompletedStep) {
      lead.lastCompletedStep = confirmedStep;
      lead.lastCompletedStepLabel =
        typeof envelope.metadata.step_label === "string"
          ? envelope.metadata.step_label
          : `Etapa ${confirmedStep}`;
    }
  }

  if (envelope.request_ref) {
    let ref: CrmLeadRequestRef | undefined = store.leadRequestRefs.find(
      (r) => r.coreRequestRef === envelope.request_ref,
    );
    const paymentStatus =
      envelope.event_type === "payment.confirmed" || envelope.event_type === "request.completed"
        ? "paid"
        : envelope.event_type === "payment.pending"
          ? "pending"
          : undefined;
    if (!ref) {
      ref = {
        id: `ref_${randomBytes(6).toString("hex")}`,
        leadId: lead.id,
        coreRequestRef: envelope.request_ref,
        requestStatusSummary: envelope.event_type,
        paymentStatusSummary: paymentStatus ?? "pending",
        daysRequested:
          typeof envelope.metadata.days_requested === "number"
            ? envelope.metadata.days_requested
            : null,
        amountCents:
          typeof envelope.metadata.amount_cents === "number"
            ? envelope.metadata.amount_cents
            : null,
        lastSyncedAt: now,
      };
      store.leadRequestRefs.unshift(ref);
    } else {
      ref.requestStatusSummary = envelope.event_type;
      if (paymentStatus) ref.paymentStatusSummary = paymentStatus;
      if (typeof envelope.metadata.amount_cents === "number") {
        ref.amountCents = envelope.metadata.amount_cents;
      }
      ref.lastSyncedAt = now;
    }
  }

  if (envelope.event_type === "lead.unsubscribed") {
    lead.communicationPermission = false;
    lead.customerStatus = "unsubscribed";
    const pref = store.contactPreferences.find((p) => p.leadId === lead!.id);
    if (pref) {
      pref.whatsappOptIn = false;
      pref.remarketingOptIn = false;
      pref.optOutAt = now;
      pref.consentUpdatedAt = now;
    }
    if (lead.whatsappE164) {
      const hash = hashIdentifier(lead.whatsappE164);
      if (!store.suppressionList.some((s) => s.channel === "whatsapp" && s.identifierHash === hash)) {
        store.suppressionList.push({
          id: `sup_${randomBytes(6).toString("hex")}`,
          channel: "whatsapp",
          identifierHash: hash,
          reason: "user_opt_out",
          sourceEventId: envelope.event_id,
          createdAt: now,
        });
      }
    }
    // Cancela runs pendentes desse lead imediatamente
    for (const run of store.automationRuns) {
      if (run.leadId === lead.id && (run.status === "scheduled" || run.status === "waiting")) {
        run.status = "cancelled_by_stop_condition";
        run.cancelReason = "lead_unsubscribed";
      }
    }
  }

  if (envelope.event_type === "payment.confirmed" || envelope.event_type === "request.completed") {
    lead.customerStatus = "customer";
    for (const run of store.automationRuns) {
      if (run.leadId === lead.id && (run.status === "scheduled" || run.status === "waiting")) {
        run.status = "cancelled_by_stop_condition";
        run.cancelReason = envelope.event_type;
      } else if (
        run.leadId === lead.id &&
        run.status === "executed" &&
        !run.attributedConversionAt &&
        envelope.event_type === "payment.confirmed"
      ) {
        run.attributedConversionAt = now;
      }
    }
  }

  const nextSlug = autoStageForEvent(envelope.event_type);
  if (nextSlug) {
    lead.currentStageId = stageIdBySlug(store, nextSlug);
  }

  const evt: CrmLeadEvent = {
    id: `lev_${randomBytes(8).toString("hex")}`,
    eventId: envelope.event_id,
    leadId: lead.id,
    eventType: envelope.event_type,
    source: envelope.source,
    metadata: envelope.metadata,
    processingStatus: "processed",
    occurredAt: envelope.occurred_at || now,
    createdAt: now,
  };
  store.leadEvents.unshift(evt);

  const coreInt = store.integrations.find((i) => i.provider === "meuatestado_core");
  if (coreInt) {
    coreInt.status = "active";
    coreInt.lastHealthcheckAt = now;
    coreInt.updatedAt = now;
  }

  await saveCrmStore(store);
  return { ok: true, status: 200, leadId: lead.id };
}

export async function ingestSignedCoreEvent(input: {
  rawBody: string;
  signatureHeader: string | null;
  timestampHeader: string | null;
  secret: string | undefined;
}) {
  if (
    !verifyIntegrationWebhook(
      input.rawBody,
      input.signatureHeader,
      input.timestampHeader,
      input.secret,
    )
  ) {
    return { ok: false, status: 401, error: "Assinatura ou timestamp do webhook inválido." };
  }
  let parsed: CanonicalEventEnvelope;
  try {
    parsed = JSON.parse(input.rawBody) as CanonicalEventEnvelope;
  } catch {
    return { ok: false, status: 400, error: "JSON inválido." };
  }
  return processVerifiedEvent(parsed);
}

export async function getLeadHistory(leadId: string) {
  const store = await loadCrmStore();
  const lead = store.leads.find((l) => l.id === leadId);
  if (!lead) return null;

  return {
    lead,
    stage: store.pipelineStages.find((s) => s.id === lead.currentStageId) ?? null,
    preferences: store.contactPreferences.find((p) => p.leadId === lead.id) ?? null,
    requestRefs: store.leadRequestRefs.filter((r) => r.leadId === lead.id),
    events: store.leadEvents.filter((e) => e.leadId === lead.id),
    assignments: store.assignments.filter((a) => a.leadId === lead.id),
    conversations: store.conversations.filter((c) => c.leadId === lead.id),
    notes: store.internalNotes.filter((n) => n.leadId === lead.id),
    automationRuns: store.automationRuns.filter((r) => r.leadId === lead.id),
  };
}

export async function getCrmDashboardMetrics() {
  const store = await loadCrmStore();
  const stageMap = new Map(store.pipelineStages.map((s) => [s.id, s]));
  const since24h = Date.now() - 24 * 60 * 60 * 1000;

  let newLeads = 0;
  let activeLeads = 0;
  let leadsAwaitingContact = 0;
  let requestsInProgress = 0;
  let abandonedRequests = 0;
  let completedRequests = 0;
  let paymentPendingRequests = 0;

  const sourceCounts = new Map<string, number>();

  for (const lead of store.leads) {
    const slug = stageMap.get(lead.currentStageId)?.slug ?? "new_lead";
    if (Date.parse(lead.createdAt) >= since24h || slug === "new_lead") newLeads += 1;
    if (lead.customerStatus !== "unsubscribed" && slug !== "closed" && slug !== "unsubscribed" && slug !== "lost") {
      activeLeads += 1;
    }
    if (slug === "new_lead" || slug === "first_contact" || slug === "initial_contact") {
      const hasOutbound = store.conversations.some(
        (c) =>
          c.leadId === lead.id &&
          store.messages.some((m) => m.conversationId === c.id && m.direction === "outbound"),
      );
      if (!hasOutbound) leadsAwaitingContact += 1;
    }
    if (slug === "in_progress" || slug === "request_started" || slug === "interest_identified") {
      requestsInProgress += 1;
    }
    if (slug === "remarketing" || slug === "request_pending_completion") {
      abandonedRequests += 1;
    }
    if (slug === "sale_confirmed" || slug === "request_completed") {
      completedRequests += 1;
    }
    if (slug === "awaiting_payment" || slug === "payment_pending" || slug === "offer_presented") {
      paymentPendingRequests += 1;
    }

    const src = lead.source || "direct";
    sourceCounts.set(src, (sourceCounts.get(src) || 0) + 1);
  }

  const totalLeads = store.leads.length;
  const conversionRatePct =
    totalLeads > 0 ? Math.round((completedRequests / totalLeads) * 1000) / 10 : 0;

  return {
    totalLeads,
    newLeads,
    activeLeads,
    leadsAwaitingContact,
    requestsInProgress,
    abandonedRequests,
    completedRequests,
    paymentPendingRequests,
    conversionRatePct,
    leadSources: Array.from(sourceCounts, ([source, count]) => ({ source, count })).sort(
      (a, b) => b.count - a.count,
    ),
    recentConversations: [...store.conversations]
      .sort((a, b) => (b.lastMessageAt || b.updatedAt).localeCompare(a.lastMessageAt || a.updatedAt))
      .slice(0, 10),
    automationActivity: {
      totalAutomations: store.automations.length,
      activeAutomations: store.automations.filter((a) => a.isActive).length,
      recentRuns: store.automationRuns.slice(0, 15),
    },
  };
}
