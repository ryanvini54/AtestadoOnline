import { createHash, randomBytes } from "node:crypto";
import { loadCrmStore, saveCrmStore } from "./store.ts";

function hashIdentifier(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

/**
 * Portabilidade / Direito de Acesso (LGPD Art. 18, II e V):
 * exporta todos os registros associados ao lead no CRM (sem incluir dados clínicos do Core).
 */
export async function exportLeadData(leadId: string, actorUserId: string) {
  const store = await loadCrmStore();
  const lead = store.leads.find((l) => l.id === leadId);
  if (!lead) return null;

  const preferences = store.contactPreferences.filter((p) => p.leadId === lead.id);
  const requestRefs = store.leadRequestRefs.filter((r) => r.leadId === lead.id);
  const events = store.leadEvents.filter((e) => e.leadId === lead.id);
  const conversations = store.conversations.filter((c) => c.leadId === lead.id);
  const convIds = conversations.map((c) => c.id);
  const messages = store.messages.filter((m) => convIds.includes(m.conversationId));
  const internalNotes = store.internalNotes.filter((n) => n.leadId === lead.id);
  const automationRuns = store.automationRuns.filter((r) => r.leadId === lead.id);

  const now = new Date().toISOString();
  store.auditLogs.unshift({
    id: `aud_${randomBytes(6).toString("hex")}`,
    actorUserId,
    actorType: "user",
    action: "lgpd.lead_data.exported",
    resourceType: "crm_lead",
    resourceId: lead.id,
    ipHash: null,
    metadata: { leadCode: lead.leadCode },
    createdAt: now,
  });
  await saveCrmStore(store);

  return {
    exportedAt: now,
    scope: "crm_operational_records_non_clinical",
    lead,
    preferences,
    requestRefs,
    events,
    conversations,
    messages,
    internalNotes,
    automationRuns,
  };
}

/**
 * Eliminação / Anonimização (LGPD Art. 18, VI):
 * anonimiza identificadores diretos do lead, adiciona hashes à lista de supressão (para impedir novos envios),
 * cancela execuções de automação pendentes e preserva referências anônimas para trilha de auditoria.
 */
export async function eraseOrAnonymizeLeadData(
  leadId: string,
  actorUserId: string,
  reason = "solicitacao_titular_lgpd",
) {
  const store = await loadCrmStore();
  const lead = store.leads.find((l) => l.id === leadId);
  if (!lead) return null;

  const now = new Date().toISOString();
  if (lead.whatsappE164) {
    const h = hashIdentifier(lead.whatsappE164);
    if (!store.suppressionList.some((s) => s.channel === "whatsapp" && s.identifierHash === h)) {
      store.suppressionList.push({
        id: `sup_${randomBytes(6).toString("hex")}`,
        channel: "whatsapp",
        identifierHash: h,
        reason: "lgpd_erasure",
        sourceEventId: null,
        createdAt: now,
      });
    }
  }
  if (lead.email) {
    const h = hashIdentifier(lead.email);
    if (!store.suppressionList.some((s) => s.channel === "email" && s.identifierHash === h)) {
      store.suppressionList.push({
        id: `sup_${randomBytes(6).toString("hex")}`,
        channel: "email",
        identifierHash: h,
        reason: "lgpd_erasure",
        sourceEventId: null,
        createdAt: now,
      });
    }
  }

  lead.name = `[ANONIMIZADO_${lead.leadCode}]`;
  lead.whatsappE164 = null;
  lead.email = null;
  lead.communicationPermission = false;
  lead.communicationPreference = "none";
  lead.customerStatus = "unsubscribed";
  const unsubStage = store.pipelineStages.find((s) => s.slug === "unsubscribed");
  if (unsubStage) lead.currentStageId = unsubStage.id;
  lead.updatedAt = now;

  for (const pref of store.contactPreferences) {
    if (pref.leadId === lead.id) {
      pref.whatsappOptIn = false;
      pref.remarketingOptIn = false;
      pref.preferredChannel = "none";
      pref.optOutAt = now;
      pref.consentUpdatedAt = now;
    }
  }

  const convIds: string[] = [];
  for (const conv of store.conversations) {
    if (conv.leadId === lead.id) {
      conv.externalPhoneE164 = "[ANONIMIZADO]";
      conv.status = "closed";
      conv.aiPaused = true;
      conv.aiPausedReason = "lgpd_erasure";
      conv.aiPausedAt = now;
      conv.updatedAt = now;
      convIds.push(conv.id);
    }
  }

  for (const msg of store.messages) {
    if (convIds.includes(msg.conversationId)) {
      msg.contentText = "[Conteúdo removido por solicitação LGPD]";
    }
  }

  for (const note of store.internalNotes) {
    if (note.leadId === lead.id) {
      note.noteText = "[Nota anonimizada por solicitação LGPD]";
    }
  }

  for (const run of store.automationRuns) {
    if (run.leadId === lead.id && (run.status === "scheduled" || run.status === "waiting")) {
      run.status = "cancelled_by_stop_condition";
      run.cancelReason = "lgpd_erasure";
    }
  }

  store.auditLogs.unshift({
    id: `aud_${randomBytes(6).toString("hex")}`,
    actorUserId,
    actorType: "user",
    action: "lgpd.lead_data.anonymized",
    resourceType: "crm_lead",
    resourceId: lead.id,
    ipHash: null,
    metadata: { reason, leadCode: lead.leadCode },
    createdAt: now,
  });

  await saveCrmStore(store);
  return {
    anonymized: true,
    leadId: lead.id,
    leadCode: lead.leadCode,
    anonymizedAt: now,
  };
}
