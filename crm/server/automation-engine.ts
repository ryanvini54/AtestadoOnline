import { createHash, randomBytes } from "node:crypto";
import { loadCrmStore, saveCrmStore } from "./store.ts";
import type {
  CrmAutomation,
  CrmAutomationRun,
  CrmConversation,
  CrmLead,
  CrmStoreShape,
  CrmTemplate,
} from "./types.ts";
import { sendOutboundWhatsAppMessage } from "./whatsapp.ts";

const CLINICAL_FORBIDDEN_IN_TEMPLATE = [
  /\bcid\b/i,
  /\bdiagn[oó]stic[oa]/i,
  /\bdoen[cç]a/i,
  /\bsintoma/i,
  /\baprova[cç][aã]o garantida/i,
  /\bemiss[aã]o garantida/i,
  /\batestado garantido/i,
  /\b100%\s*aprovad/i,
];

function hashIdentifier(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

function isLeadSuppressed(store: CrmStoreShape, lead: CrmLead): boolean {
  if (lead.customerStatus === "unsubscribed") return true;
  if (lead.whatsappE164) {
    const h = hashIdentifier(lead.whatsappE164);
    if (store.suppressionList.some((s) => s.channel === "whatsapp" && s.identifierHash === h)) {
      return true;
    }
  }
  if (lead.email) {
    const h = hashIdentifier(lead.email);
    if (store.suppressionList.some((s) => s.channel === "email" && s.identifierHash === h)) {
      return true;
    }
  }
  const pref = store.contactPreferences.find((p) => p.leadId === lead.id);
  if (pref && (!pref.remarketingOptIn || pref.optOutAt)) return true;
  return false;
}

export function validateRemarketingTemplate(template: {
  name: string;
  bodyText: string;
  category: CrmTemplate["category"];
}): { valid: boolean; reason?: string } {
  const body = template.bodyText.trim();
  if (body.length < 15) {
    return { valid: false, reason: "Template muito curto (mínimo 15 caracteres)." };
  }
  for (const pattern of CLINICAL_FORBIDDEN_IN_TEMPLATE) {
    if (pattern.test(body)) {
      return {
        valid: false,
        reason:
          "Template viola regras de LGPD/compliance: não mencione diagnósticos, CID, doenças ou promessas de aprovação garantida.",
      };
    }
  }
  if (template.category === "remarketing" || template.category === "marketing") {
    const hasOptOut = /sair|cancelar|descadastr|opt-out|parar/i.test(body);
    if (!hasOptOut) {
      return {
        valid: false,
        reason:
          "Templates de remarketing/marketing exigem menção explícita de opção de descadastro (ex: responda SAIR).",
      };
    }
  }
  return { valid: true };
}

export async function createOrUpdateRemarketingTemplate(
  input: {
    id?: string;
    name: string;
    category: CrmTemplate["category"];
    metaTemplateName?: string | null;
    bodyText: string;
    variables?: string[];
    isActive?: boolean;
  },
  actorUserId: string,
): Promise<{ success: true; template: CrmTemplate } | { success: false; message: string }> {
  const check = validateRemarketingTemplate({
    name: input.name,
    bodyText: input.bodyText,
    category: input.category,
  });
  if (!check.valid) {
    return { success: false, message: check.reason || "Template inválido." };
  }

  const store = await loadCrmStore();
  const now = new Date().toISOString();
  const existing = input.id ? store.templates.find((t) => t.id === input.id) : undefined;

  let template: CrmTemplate;
  if (existing) {
    existing.name = input.name.trim();
    existing.category = input.category;
    existing.metaTemplateName = input.metaTemplateName?.trim() || existing.metaTemplateName;
    existing.bodyText = input.bodyText.trim();
    existing.variables = input.variables ?? existing.variables;
    if (typeof input.isActive === "boolean") existing.isActive = input.isActive;
    existing.updatedAt = now;
    template = existing;
  } else {
    template = {
      id: `tpl_${randomBytes(6).toString("hex")}`,
      name: input.name.trim(),
      category: input.category,
      channel: "whatsapp_cloud",
      metaTemplateName: input.metaTemplateName?.trim() || null,
      metaLanguage: "pt_BR",
      metaStatus: "approved",
      bodyText: input.bodyText.trim(),
      variables: input.variables ?? [],
      isActive: input.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };
    store.templates.unshift(template);
  }

  store.auditLogs.unshift({
    id: `aud_${randomBytes(6).toString("hex")}`,
    actorUserId,
    actorType: "user",
    action: existing ? "crm.template.updated" : "crm.template.created",
    resourceType: "crm_template",
    resourceId: template.id,
    ipHash: null,
    metadata: { name: template.name, category: template.category },
    createdAt: now,
  });

  await saveCrmStore(store);
  return { success: true, template };
}

export async function createAutomation(
  input: {
    name: string;
    description: string;
    triggerEvent: string;
    waitMinutes: number;
    conditions?: Partial<CrmAutomation["conditions"]>;
    actions: CrmAutomation["actions"];
    maxRunsPerLead?: number;
    cooldownHours?: number;
    isActive?: boolean;
  },
  actorUserId: string,
): Promise<CrmAutomation> {
  const store = await loadCrmStore();
  const now = new Date().toISOString();
  const automation: CrmAutomation = {
    id: `auto_${randomBytes(6).toString("hex")}`,
    name: input.name.trim(),
    description: input.description.trim(),
    triggerEvent: input.triggerEvent.trim(),
    waitMinutes: Math.max(0, Math.min(10_080, Math.round(input.waitMinutes))),
    conditions: {
      requireCommunicationPermission:
        input.conditions?.requireCommunicationPermission ?? true,
      excludeCompletedRequest: input.conditions?.excludeCompletedRequest ?? true,
      excludePaidRequest: input.conditions?.excludePaidRequest ?? true,
      excludeOptedOut: input.conditions?.excludeOptedOut ?? true,
      stageSlugs: input.conditions?.stageSlugs,
    },
    actions: input.actions,
    maxRunsPerLead: Math.max(1, input.maxRunsPerLead ?? 2),
    cooldownHours: Math.max(1, input.cooldownHours ?? 24),
    isActive: input.isActive ?? true,
    createdByUserId: actorUserId,
    createdAt: now,
    updatedAt: now,
  };
  store.automations.unshift(automation);
  store.auditLogs.unshift({
    id: `aud_${randomBytes(6).toString("hex")}`,
    actorUserId,
    actorType: "user",
    action: "crm.automation.created",
    resourceType: "crm_automation",
    resourceId: automation.id,
    ipHash: null,
    metadata: { name: automation.name, triggerEvent: automation.triggerEvent },
    createdAt: now,
  });
  await saveCrmStore(store);
  return automation;
}

export async function toggleAutomation(
  automationId: string,
  isActive: boolean,
  actorUserId: string,
): Promise<CrmAutomation | null> {
  const store = await loadCrmStore();
  const auto = store.automations.find((a) => a.id === automationId);
  if (!auto) return null;
  auto.isActive = isActive;
  auto.updatedAt = new Date().toISOString();
  store.auditLogs.unshift({
    id: `aud_${randomBytes(6).toString("hex")}`,
    actorUserId,
    actorType: "user",
    action: isActive ? "crm.automation.enabled" : "crm.automation.disabled",
    resourceType: "crm_automation",
    resourceId: auto.id,
    ipHash: null,
    metadata: { isActive },
    createdAt: auto.updatedAt,
  });
  await saveCrmStore(store);
  return auto;
}

function evaluateLeadStopReason(
  store: CrmStoreShape,
  auto: CrmAutomation,
  lead: CrmLead,
  requestRefId: string | null,
): string | null {
  if (auto.conditions.excludeOptedOut && isLeadSuppressed(store, lead)) {
    return "lead_opted_out_or_suppressed";
  }
  if (auto.conditions.requireCommunicationPermission && !lead.communicationPermission) {
    return "missing_communication_permission";
  }
  const refs = store.leadRequestRefs.filter(
    (r) => r.leadId === lead.id && (!requestRefId || r.coreRequestRef === requestRefId),
  );
  const allRefsForLead = refs.length > 0 ? refs : store.leadRequestRefs.filter((r) => r.leadId === lead.id);

  if (
    auto.conditions.excludeCompletedRequest &&
    allRefsForLead.some((r) => r.requestStatusSummary === "concluido" || r.requestStatusSummary === "completed")
  ) {
    return "request_already_completed";
  }
  if (
    auto.conditions.excludePaidRequest &&
    allRefsForLead.some((r) => r.paymentStatusSummary === "paid")
  ) {
    return "payment_already_confirmed";
  }
  if (auto.conditions.stageSlugs && auto.conditions.stageSlugs.length > 0) {
    const stage = store.pipelineStages.find((s) => s.id === lead.currentStageId);
    if (!stage || !auto.conditions.stageSlugs.includes(stage.slug)) {
      return `stage_mismatch:${stage?.slug ?? "none"}`;
    }
  }
  return null;
}

/**
 * Detecta abandonos configuráveis (formulário iniciado ou checkout pendente sem conclusão após janela de inatividade)
 * sem classificar clientes recém-ativos como abandonados.
 */
export async function detectAbandonedLeads(options?: {
  formInactivityMinutes?: number;
  checkoutInactivityMinutes?: number;
  nowMs?: number;
}): Promise<{
  detected: number;
  abandonedLeadIds: string[];
}> {
  const formMin = options?.formInactivityMinutes ?? 30;
  const checkoutMin = options?.checkoutInactivityMinutes ?? 45;
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const store = await loadCrmStore();
  const pendingStageId = store.pipelineStages.find(
    (s) => s.slug === "remarketing" || s.slug === "request_pending_completion",
  )?.id;
  const abandonedLeadIds: string[] = [];

  for (const lead of store.leads) {
    if (lead.customerStatus === "unsubscribed") continue;
    const refs = store.leadRequestRefs.filter((r) => r.leadId === lead.id);
    if (refs.some((r) => r.paymentStatusSummary === "paid" || r.requestStatusSummary === "concluido")) {
      continue;
    }

    const lastMs = Date.parse(lead.lastInteractionAt || lead.updatedAt || lead.createdAt);
    if (!Number.isFinite(lastMs)) continue;
    const idleMinutes = (nowMs - lastMs) / 60_000;

    const alreadyDetected = store.leadEvents.some(
      (e) =>
        e.leadId === lead.id &&
        e.eventType === "form.abandoned" &&
        nowMs - Date.parse(e.occurredAt) < 12 * 3600_000,
    );
    if (alreadyDetected) continue;

    const events = store.leadEvents.filter((e) => e.leadId === lead.id);
    const hasStartedCheckout = events.some((e) => e.eventType === "checkout.started");
    const hasStartedForm = events.some(
      (e) => e.eventType === "form.started" || e.eventType === "form.step_completed",
    );

    const isCheckoutAbandoned = hasStartedCheckout && idleMinutes >= checkoutMin;
    const isFormAbandoned = !hasStartedCheckout && hasStartedForm && idleMinutes >= formMin;

    if (isCheckoutAbandoned || isFormAbandoned) {
      store.leadEvents.unshift({
        id: `lev_${randomBytes(6).toString("hex")}`,
        eventId: `abandon_${lead.id}_${Math.floor(nowMs / 60_000)}`,
        leadId: lead.id,
        eventType: "form.abandoned",
        source: "crm_abandonment_detector",
        metadata: {
          idleMinutes: Math.round(idleMinutes),
          kind: isCheckoutAbandoned ? "checkout_abandoned" : "form_abandoned",
        },
        processingStatus: "processed",
        occurredAt: nowIso,
        createdAt: nowIso,
      });
      if (pendingStageId) {
        lead.currentStageId = pendingStageId;
        lead.updatedAt = nowIso;
      }
      abandonedLeadIds.push(lead.id);
    }
  }

  if (abandonedLeadIds.length > 0) {
    await saveCrmStore(store);
    for (const leadId of abandonedLeadIds) {
      await scheduleAutomationsForLeadEvent({
        eventType: "form.abandoned",
        leadId,
        triggerEventId: `abandon_auto_${leadId}`,
        nowMs,
      });
    }
  }

  return { detected: abandonedLeadIds.length, abandonedLeadIds };
}

export async function scheduleAutomationsForLeadEvent(input: {
  eventType: string;
  leadId: string;
  requestRef?: string | null;
  triggerEventId: string;
  nowMs?: number;
}): Promise<{ scheduled: CrmAutomationRun[]; skippedReasons: string[] }> {
  const store = await loadCrmStore();
  const lead = store.leads.find((l) => l.id === input.leadId);
  if (!lead) return { scheduled: [], skippedReasons: ["lead_not_found"] };

  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const scheduled: CrmAutomationRun[] = [];
  const skippedReasons: string[] = [];

  const matchingAutomations = store.automations.filter(
    (a) => a.isActive && a.triggerEvent === input.eventType,
  );

  for (const auto of matchingAutomations) {
    // Frequency limit & cooldown check
    const priorRuns = store.automationRuns.filter(
      (r) => r.automationId === auto.id && r.leadId === lead.id && r.status !== "cancelled_by_stop_condition",
    );
    if (priorRuns.length >= auto.maxRunsPerLead) {
      skippedReasons.push(`${auto.id}:max_runs_reached`);
      continue;
    }

    const cooldownMs = auto.cooldownHours * 3600_000;
    const withinCooldown = priorRuns.some((r) => {
      const ts = Date.parse(r.executedAt || r.scheduledFor || r.createdAt);
      return Number.isFinite(ts) && nowMs - ts < cooldownMs;
    });
    if (withinCooldown) {
      skippedReasons.push(`${auto.id}:cooldown_active`);
      continue;
    }

    // Dedup same triggerEventId + automationId
    if (
      store.automationRuns.some(
        (r) => r.automationId === auto.id && r.triggerEventId === input.triggerEventId,
      )
    ) {
      skippedReasons.push(`${auto.id}:duplicate_trigger_event`);
      continue;
    }

    const stopReason = evaluateLeadStopReason(store, auto, lead, input.requestRef ?? null);
    if (stopReason) {
      skippedReasons.push(`${auto.id}:${stopReason}`);
      continue;
    }

    const scheduledFor = new Date(nowMs + auto.waitMinutes * 60_000).toISOString();
    const run: CrmAutomationRun = {
      id: `run_${randomBytes(6).toString("hex")}`,
      automationId: auto.id,
      leadId: lead.id,
      requestRef: input.requestRef ?? null,
      triggerEventId: input.triggerEventId,
      status: auto.waitMinutes > 0 ? "waiting" : "scheduled",
      scheduledFor,
      executedAt: null,
      cancelReason: null,
      messageId: null,
      deliveredAt: null,
      responseReceivedAt: null,
      resumedAt: null,
      attributedConversionAt: null,
      createdAt: nowIso,
    };
    store.automationRuns.unshift(run);
    scheduled.push(run);
  }

  if (scheduled.length > 0) {
    await saveCrmStore(store);
  }
  return { scheduled, skippedReasons };
}

function ensureConversationInStore(store: CrmStoreShape, lead: CrmLead): CrmConversation | null {
  if (!lead.whatsappE164) return null;
  let conv = store.conversations.find((c) => c.leadId === lead.id);
  if (conv) return conv;
  const now = new Date().toISOString();
  conv = {
    id: `conv_${randomBytes(6).toString("hex")}`,
    leadId: lead.id,
    channel: "whatsapp_cloud",
    externalPhoneE164: lead.whatsappE164,
    status: "open",
    assignedUserId: lead.assignedUserId,
    aiPaused: false,
    aiPausedReason: null,
    aiPausedAt: null,
    lockedByUserId: null,
    lastMessageAt: null,
    createdAt: now,
    updatedAt: now,
  };
  store.conversations.unshift(conv);
  return conv;
}

export async function executeDueAutomationRuns(options?: {
  nowMs?: number;
}): Promise<{
  executed: number;
  cancelled: number;
  skipped: number;
  failed: number;
}> {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const store = await loadCrmStore();
  const dueRuns = store.automationRuns.filter(
    (r) =>
      (r.status === "scheduled" || r.status === "waiting") &&
      Date.parse(r.scheduledFor) <= nowMs,
  );

  let executed = 0;
  let cancelled = 0;
  let skipped = 0;
  let failed = 0;

  for (const runRef of dueRuns) {
    const freshStore = await loadCrmStore();
    const run = freshStore.automationRuns.find((r) => r.id === runRef.id);
    if (!run || (run.status !== "scheduled" && run.status !== "waiting")) continue;

    const auto = freshStore.automations.find((a) => a.id === run.automationId);
    const lead = freshStore.leads.find((l) => l.id === run.leadId);
    if (!auto || !auto.isActive || !lead) {
      run.status = "cancelled_by_stop_condition";
      run.cancelReason = !auto ? "automation_deleted" : !auto.isActive ? "automation_paused" : "lead_deleted";
      await saveCrmStore(freshStore);
      cancelled += 1;
      continue;
    }

    // Re-verificação rigorosa antes de executar após janela de espera
    const stopReason = evaluateLeadStopReason(freshStore, auto, lead, run.requestRef);
    if (stopReason) {
      run.status =
        stopReason === "lead_opted_out_or_suppressed" || stopReason === "missing_communication_permission"
          ? "skipped_suppression"
          : "cancelled_by_stop_condition";
      run.cancelReason = stopReason;
      freshStore.auditLogs.unshift({
        id: `aud_${randomBytes(6).toString("hex")}`,
        actorUserId: null,
        actorType: "system",
        action: "crm.automation_run.stopped",
        resourceType: "crm_automation_run",
        resourceId: run.id,
        ipHash: null,
        metadata: { reason: stopReason, leadId: lead.id },
        createdAt: nowIso,
      });
      await saveCrmStore(freshStore);
      if (run.status === "skipped_suppression") skipped += 1;
      else cancelled += 1;
      continue;
    }

    let actionSuccess = false;
    let actionMessageId: string | null = null;
    let failReason: string | null = null;

    for (const action of auto.actions) {
      if (action.type === "create_followup_task") {
        freshStore.internalNotes.unshift({
          id: `note_${randomBytes(6).toString("hex")}`,
          leadId: lead.id,
          conversationId: null,
          authorUserId: auto.createdByUserId || "usr_super_admin",
          noteText: `[Automação: ${auto.name}] ${action.taskNote || "Realizar acompanhamento com o lead."}`,
          createdAt: nowIso,
        });
        actionSuccess = true;
      }

      if (action.type === "send_whatsapp_template") {
        const tpl =
          freshStore.templates.find(
            (t) => t.isActive && (t.name === action.templateName || t.metaTemplateName === action.templateName),
          ) ?? freshStore.templates.find((t) => t.isActive && t.category === "remarketing");

        if (!tpl) {
          failReason = "template_not_found_or_inactive";
          continue;
        }
        const tplCheck = validateRemarketingTemplate({
          name: tpl.name,
          bodyText: tpl.bodyText,
          category: tpl.category,
        });
        if (!tplCheck.valid) {
          failReason = tplCheck.reason || "template_compliance_failed";
          continue;
        }
        const conv = ensureConversationInStore(freshStore, lead);
        if (!conv) {
          failReason = "lead_without_whatsapp";
          continue;
        }
        await saveCrmStore(freshStore);

        const rendered = tpl.bodyText.replace(/\{\{1\}\}|\{\{nome\}\}/gi, lead.name || "tudo bem");
        const sent = await sendOutboundWhatsAppMessage({
          conversationId: conv.id,
          text: rendered,
          templateName: tpl.metaTemplateName || tpl.name,
          senderType: "automation",
          isMarketingOrAutomation: true,
        });

        const afterSendStore = await loadCrmStore();
        const runAfter = afterSendStore.automationRuns.find((r) => r.id === run.id)!;
        if (sent.success) {
          runAfter.status = "executed";
          runAfter.executedAt = nowIso;
          runAfter.messageId = sent.message.id;
          afterSendStore.leadEvents.unshift({
            id: `lev_${randomBytes(6).toString("hex")}`,
            eventId: `auto_sent_${run.id}`,
            leadId: lead.id,
            eventType: "message.sent",
            source: "crm_automation",
            metadata: { automationId: auto.id, messageId: sent.message.id },
            processingStatus: "processed",
            occurredAt: nowIso,
            createdAt: nowIso,
          });
          await saveCrmStore(afterSendStore);
          actionSuccess = true;
          actionMessageId = sent.message.id;
          break;
        } else {
          failReason = sent.message;
        }
      }
    }

    if (actionSuccess) {
      if (!actionMessageId) {
        run.status = "executed";
        run.executedAt = nowIso;
        await saveCrmStore(freshStore);
      }
      executed += 1;
    } else {
      const storeErr = await loadCrmStore();
      const rErr = storeErr.automationRuns.find((r) => r.id === run.id);
      if (rErr) {
        rErr.status = "failed";
        rErr.cancelReason = failReason || "action_failed";
        await saveCrmStore(storeErr);
      }
      failed += 1;
    }
  }

  return { executed, cancelled, skipped, failed };
}

/**
 * Atualiza marcos de recuperação nas execuções de automação usando atribuição conservadora:
 * um envio nunca conta como conversão por si só; exige resposta/retomada e confirmação posterior ao envio.
 */
export function reconcileRecoveryAttributionInStore(store: CrmStoreShape): boolean {
  let dirty = false;
  const ATTRIBUTION_WINDOW_MS = 72 * 3600_000;

  for (const run of store.automationRuns) {
    if (run.status !== "executed" || !run.executedAt) continue;
    const execMs = Date.parse(run.executedAt);
    if (!Number.isFinite(execMs)) continue;

    if (run.messageId && !run.deliveredAt) {
      const msg = store.messages.find((m) => m.id === run.messageId);
      if (msg && (msg.deliveryStatus === "delivered" || msg.deliveryStatus === "read")) {
        run.deliveredAt = msg.deliveredAt || msg.createdAt;
        dirty = true;
      }
    }

    if (!run.responseReceivedAt) {
      const convIds = store.conversations
        .filter((c) => c.leadId === run.leadId)
        .map((c) => c.id);
      const reply = store.messages.find(
        (m) =>
          convIds.includes(m.conversationId) &&
          m.direction === "inbound" &&
          Date.parse(m.createdAt) > execMs &&
          Date.parse(m.createdAt) - execMs <= ATTRIBUTION_WINDOW_MS,
      );
      if (reply) {
        run.responseReceivedAt = reply.createdAt;
        dirty = true;
      }
    }

    if (!run.resumedAt) {
      const resumeEv = store.leadEvents.find(
        (e) =>
          e.leadId === run.leadId &&
          (e.eventType === "form.started" || e.eventType === "checkout.started") &&
          Date.parse(e.occurredAt) > execMs &&
          Date.parse(e.occurredAt) - execMs <= ATTRIBUTION_WINDOW_MS,
      );
      if (resumeEv) {
        run.resumedAt = resumeEv.occurredAt;
        dirty = true;
      }
    }

    if (!run.attributedConversionAt) {
      const convEv = store.leadEvents.find(
        (e) =>
          e.leadId === run.leadId &&
          (e.eventType === "payment.confirmed" || e.eventType === "request.completed") &&
          Date.parse(e.occurredAt) > execMs &&
          Date.parse(e.occurredAt) - execMs <= ATTRIBUTION_WINDOW_MS,
      );
      if (convEv) {
        run.attributedConversionAt = convEv.occurredAt;
        dirty = true;
      }
    }
  }

  return dirty;
}

export async function getRecoveryAnalytics() {
  const store = await loadCrmStore();
  if (reconcileRecoveryAttributionInStore(store)) {
    await saveCrmStore(store);
  }

  const eligibleLeads = store.leads.filter(
    (l) => l.communicationPermission && !isLeadSuppressed(store, l),
  ).length;
  const scheduled = store.automationRuns.filter(
    (r) => r.status === "scheduled" || r.status === "waiting",
  ).length;
  const executedRuns = store.automationRuns.filter((r) => r.status === "executed");
  const messagesSent = executedRuns.filter((r) => Boolean(r.messageId)).length;
  const messagesDelivered = executedRuns.filter((r) => Boolean(r.deliveredAt)).length;
  const responsesReceived = executedRuns.filter((r) => Boolean(r.responseReceivedAt)).length;
  const requestsResumed = executedRuns.filter((r) => Boolean(r.resumedAt)).length;
  const completedRequests = executedRuns.filter((r) => Boolean(r.attributedConversionAt)).length;
  const failedMessages =
    store.automationRuns.filter((r) => r.status === "failed").length +
    store.messages.filter(
      (m) => m.senderType === "automation" && m.deliveryStatus === "failed",
    ).length;

  const totalLeads = store.leads.length;
  const unsubscribedLeads = store.leads.filter(
    (l) => l.customerStatus === "unsubscribed",
  ).length;
  const optOutRatePct =
    totalLeads > 0 ? Number(((unsubscribedLeads / totalLeads) * 100).toFixed(2)) : 0;
  const conversionAttributedPct =
    messagesSent > 0
      ? Number(((completedRequests / messagesSent) * 100).toFixed(2))
      : 0;

  return {
    attributionModel: "post_message_72h_verified_conversion_only",
    eligibleLeads,
    messagesScheduled: scheduled,
    messagesSent,
    messagesDelivered,
    responsesReceived,
    requestsResumed,
    completedRequests,
    conversionAttributedToRemarketingPct: conversionAttributedPct,
    optOutRatePct,
    failedMessages,
  };
}
