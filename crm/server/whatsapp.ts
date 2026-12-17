import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readEnv } from "../../src/lib/env.ts";
import { createOrDeduplicateLeadInStore, normalizeBrPhoneE164 } from "./leads.ts";
import { loadCrmStore, saveCrmStore } from "./store.ts";
import type { CrmConversation, CrmMessage } from "./types.ts";

export type WhatsAppProviderMode = "meta_cloud" | "twilio_bsp" | "click_to_chat" | "unconfigured";

export function resolveWhatsAppProviderMode(): WhatsAppProviderMode {
  if (readEnv("META_WA_ACCESS_TOKEN") && readEnv("META_WA_PHONE_NUMBER_ID")) {
    return "meta_cloud";
  }
  if (
    readEnv("TWILIO_ACCOUNT_SID") &&
    readEnv("TWILIO_AUTH_TOKEN") &&
    readEnv("TWILIO_WHATSAPP_FROM")
  ) {
    return "twilio_bsp";
  }
  if (
    readEnv("WHATSAPP_MODE")?.toLowerCase() === "click_to_chat" ||
    Boolean(readEnv("WHATSAPP_BUSINESS_NUMBER"))
  ) {
    return "click_to_chat";
  }
  return "unconfigured";
}

export function buildOfficialClickToChatUrl(
  phoneE164: string,
  messageText?: string | null,
): string | null {
  let digits = String(phoneE164 || "").replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) {
    digits = `55${digits}`;
  }
  if (digits.length < 10 || digits.length > 15) {
    return null;
  }
  const cleanText = messageText?.trim();
  if (cleanText) {
    return `https://wa.me/${digits}?text=${encodeURIComponent(cleanText)}`;
  }
  return `https://wa.me/${digits}`;
}

export function verifyTwilioWebhookSignature(
  url: string,
  params: Record<string, string>,
  signatureHeader: string | null,
  authToken: string | undefined,
): boolean {
  if (!authToken || !signatureHeader) return false;
  const sortedKeys = Object.keys(params).sort();
  let dataToSign = url;
  for (const key of sortedKeys) {
    dataToSign += key + (params[key] ?? "");
  }
  const expected = createHmac("sha1", authToken).update(dataToSign, "utf8").digest("base64");
  const a = Buffer.from(signatureHeader.trim(), "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function handleTwilioWhatsAppWebhook(params: Record<string, string>) {
  const fromRaw = (params.From || "").replace(/^whatsapp:/i, "").trim();
  const msgSid = params.MessageSid || params.SmsSid || "";
  const msgStatusRaw = (params.MessageStatus || params.SmsStatus || "").toLowerCase();
  const hasInboundBody = Boolean(params.Body) && Boolean(fromRaw) && !msgStatusRaw;
  const isInbound = Boolean(fromRaw) && (!msgStatusRaw || msgStatusRaw === "received");

  const payload: MetaCloudWebhookPayload = {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              contacts:
                isInbound && fromRaw
                  ? [{ wa_id: fromRaw.replace(/^\+/, ""), profile: { name: params.ProfileName } }]
                  : [],
              messages:
                (isInbound || hasInboundBody) && msgSid && fromRaw
                  ? [
                      {
                        id: msgSid,
                        from: fromRaw,
                        type: "text",
                        text: { body: params.Body || "" },
                      },
                    ]
                  : [],
              statuses:
                !isInbound && msgSid && msgStatusRaw
                  ? [
                      {
                        id: msgSid,
                        status:
                          msgStatusRaw === "read"
                            ? "read"
                            : msgStatusRaw === "delivered"
                              ? "delivered"
                              : msgStatusRaw === "failed" || msgStatusRaw === "undelivered"
                                ? "failed"
                                : "sent",
                        errors:
                          params.ErrorMessage || params.ErrorCode
                            ? [{ message: params.ErrorMessage || `Twilio error ${params.ErrorCode}` }]
                            : undefined,
                      },
                    ]
                  : [],
            },
          },
        ],
      },
    ],
  };

  return handleMetaWebhookPayload(payload);
}

function hashPhone(e164: string) {
  return createHash("sha256").update(e164.trim().toLowerCase()).digest("hex");
}

export function verifyMetaChallenge(params: {
  mode: string | null;
  token: string | null;
  challenge: string | null;
  expectedToken: string | undefined;
}): { ok: true; challenge: string } | { ok: false } {
  if (
    params.mode !== "subscribe" ||
    !params.token ||
    !params.challenge ||
    !params.expectedToken
  ) {
    return { ok: false };
  }
  const a = Buffer.from(params.token, "utf8");
  const b = Buffer.from(params.expectedToken, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false };
  return { ok: true, challenge: params.challenge };
}

export function verifyMetaWebhookSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null,
  appSecret: string | undefined,
): boolean {
  if (!appSecret || appSecret.length < 16 || !signatureHeader) return false;
  const clean = signatureHeader.trim().replace(/^sha256=/i, "");
  if (!/^[\da-f]{64}$/i.test(clean)) return false;
  const received = Buffer.from(clean, "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export type MetaCloudWebhookPayload = {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      value?: {
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        messages?: Array<{
          id: string;
          from: string;
          timestamp?: string;
          type?: string;
          text?: { body?: string };
        }>;
        statuses?: Array<{
          id: string;
          status: "sent" | "delivered" | "read" | "failed";
          timestamp?: string;
          errors?: Array<{ code?: number; title?: string; message?: string }>;
        }>;
      };
    }>;
  }>;
};

export async function handleMetaWebhookPayload(payload: MetaCloudWebhookPayload) {
  const store = await loadCrmStore();
  const now = new Date().toISOString();
  let processedMessages = 0;
  let duplicatesSkipped = 0;
  let statusUpdates = 0;
  const newInboundEvents: Array<{ conversationId: string; leadId: string; text: string }> = [];

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (!value) continue;

      const contactNames = new Map<string, string>();
      for (const c of value.contacts ?? []) {
        if (c.wa_id && c.profile?.name) contactNames.set(c.wa_id, c.profile.name);
      }

      for (const msg of value.messages ?? []) {
        if (!msg.id || !msg.from) continue;
        if (store.messages.some((m) => m.providerMessageId === msg.id)) {
          duplicatesSkipped += 1;
          continue;
        }

        const phone = normalizeBrPhoneE164(msg.from) || `+${msg.from.replace(/\D/g, "")}`;
        const contactName = contactNames.get(msg.from) || null;
        const textBody = msg.text?.body?.trim() || "[Mensagem não textual]";

        const { lead } = createOrDeduplicateLeadInStore(store, {
          name: contactName,
          whatsapp: phone,
          source: "whatsapp_inbound",
          communicationPermission: true,
        });

        let conv = store.conversations.find((c) => c.externalPhoneE164 === phone);
        if (!conv) {
          conv = {
            id: `conv_${randomBytes(8).toString("hex")}`,
            leadId: lead.id,
            channel: "whatsapp_cloud",
            externalPhoneE164: phone,
            status: "open",
            assignedUserId: lead.assignedUserId,
            aiPaused: false,
            aiPausedReason: null,
            aiPausedAt: null,
            lockedByUserId: null,
            labels: [],
            unreadCount: 1,
            lastMessageAt: now,
            createdAt: now,
            updatedAt: now,
          };
          store.conversations.unshift(conv);
        } else {
          conv.lastMessageAt = now;
          conv.updatedAt = now;
          conv.unreadCount = (conv.unreadCount ?? 0) + 1;
          if (conv.status === "closed" || conv.status === "resolved") conv.status = "open";
        }

        const savedMsg: CrmMessage = {
          id: `msg_${randomBytes(8).toString("hex")}`,
          conversationId: conv.id,
          providerMessageId: msg.id,
          direction: "inbound",
          senderType: "customer",
          senderUserId: null,
          messageType: "text",
          contentText: textBody,
          templateName: null,
          deliveryStatus: "delivered",
          failureReason: null,
          sentAt: now,
          deliveredAt: now,
          createdAt: now,
        };
        store.messages.push(savedMsg);

        // Detecta opt-out direto via WhatsApp ("PARAR", "SAIR", "CANCELAR MENSAGENS")
        if (/^(parar|sair|stop|descadastrar|cancelar mensagens)$/i.test(textBody)) {
          lead.communicationPermission = false;
          lead.customerStatus = "unsubscribed";
          const hash = hashPhone(phone);
          if (!store.suppressionList.some((s) => s.channel === "whatsapp" && s.identifierHash === hash)) {
            store.suppressionList.push({
              id: `sup_${randomBytes(6).toString("hex")}`,
              channel: "whatsapp",
              identifierHash: hash,
              reason: "user_opt_out",
              sourceEventId: msg.id,
              createdAt: now,
            });
          }
          for (const run of store.automationRuns) {
            if (run.leadId === lead.id && (run.status === "scheduled" || run.status === "waiting")) {
              run.status = "cancelled_by_stop_condition";
              run.cancelReason = "whatsapp_opt_out";
            }
          }
        }

        // Marca resposta em runs de automação recentes desse lead
        for (const run of store.automationRuns) {
          if (run.leadId === lead.id && run.status === "executed" && !run.responseReceivedAt) {
            run.responseReceivedAt = now;
          }
        }

        store.leadEvents.unshift({
          id: `lev_${randomBytes(8).toString("hex")}`,
          eventId: `wa_in_${msg.id}`,
          leadId: lead.id,
          eventType: "conversation.received",
          source: "whatsapp_cloud",
          metadata: { conversationId: conv.id, messageId: savedMsg.id },
          processingStatus: "processed",
          occurredAt: now,
          createdAt: now,
        });

        processedMessages += 1;
        newInboundEvents.push({ conversationId: conv.id, leadId: lead.id, text: textBody });
      }

      for (const st of value.statuses ?? []) {
        const msg = store.messages.find((m) => m.providerMessageId === st.id);
        if (!msg) continue;
        msg.deliveryStatus = st.status;
        if (st.status === "delivered" || st.status === "read") {
          msg.deliveredAt = now;
        }
        if (st.status === "failed") {
          msg.failureReason =
            st.errors?.[0]?.title || st.errors?.[0]?.message || "Falha reportada pela Meta";
        }
        statusUpdates += 1;
      }
    }
  }

  await saveCrmStore(store);
  return {
    ok: true,
    processedMessages,
    duplicatesSkipped,
    statusUpdates,
    newInboundEvents,
  };
}

export async function sendOutboundWhatsAppMessage(input: {
  conversationId: string;
  text: string;
  templateName?: string | null;
  senderType: "human_agent" | "ai_agent" | "automation";
  senderUserId?: string | null;
  isMarketingOrAutomation?: boolean;
}): Promise<
  | {
      success: true;
      message: CrmMessage;
      providerMode: "meta_cloud" | "twilio_bsp" | "click_to_chat" | "unconfigured_sandbox";
      clickToChatUrl: string | null;
    }
  | { success: false; message: string }
> {
  const store = await loadCrmStore();
  const conv = store.conversations.find((c) => c.id === input.conversationId);
  if (!conv) return { success: false, message: "Conversa não encontrada." };

  const lead = store.leads.find((l) => l.id === conv.leadId);
  if (input.senderType === "ai_agent" && (conv.aiPaused || conv.lockedByUserId)) {
    return {
      success: false,
      message: "IA pausada nesta conversa após assumida por atendente humano.",
    };
  }

  const suppressed = store.suppressionList.some(
    (s) => s.channel === "whatsapp" && s.identifierHash === hashPhone(conv.externalPhoneE164),
  );
  if (suppressed && (input.isMarketingOrAutomation || input.senderType === "automation")) {
    return { success: false, message: "Contato na lista de supressão (opt-out)." };
  }
  if (
    lead &&
    !lead.communicationPermission &&
    (input.isMarketingOrAutomation || input.senderType === "automation")
  ) {
    return { success: false, message: "Lead sem permissão ativa de comunicação." };
  }

  const now = new Date().toISOString();
  // Se humano respondeu manualmente, pausa IA automaticamente e zera não lidas
  if (input.senderType === "human_agent") {
    conv.aiPaused = true;
    conv.aiPausedReason = "human_reply";
    conv.aiPausedAt = now;
    conv.unreadCount = 0;
    if (input.senderUserId) conv.assignedUserId = input.senderUserId;
  }

  const activeMode = resolveWhatsAppProviderMode();
  const accessToken = readEnv("META_WA_ACCESS_TOKEN");
  const phoneNumberId = readEnv("META_WA_PHONE_NUMBER_ID");

  let providerMessageId: string | null = null;
  let deliveryStatus: CrmMessage["deliveryStatus"] = "queued";
  let failureReason: string | null = null;
  let providerMode: "meta_cloud" | "twilio_bsp" | "click_to_chat" | "unconfigured_sandbox" =
    "unconfigured_sandbox";
  let clickToChatUrl: string | null = null;

  if (activeMode === "meta_cloud" && accessToken && phoneNumberId) {
    providerMode = "meta_cloud";
    const toDigits = conv.externalPhoneE164.replace(/\D/g, "");
    const body = input.templateName
      ? {
          messaging_product: "whatsapp",
          to: toDigits,
          type: "template",
          template: { name: input.templateName, language: { code: "pt_BR" } },
        }
      : {
          messaging_product: "whatsapp",
          to: toDigits,
          type: "text",
          text: { body: input.text },
        };

    let sentOk = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(8000),
        });
        const data = (await res.json()) as {
          messages?: Array<{ id?: string }>;
          error?: { message?: string };
        };
        if (res.ok && data.messages?.[0]?.id) {
          providerMessageId = data.messages[0].id;
          deliveryStatus = "sent";
          sentOk = true;
          break;
        }
        failureReason = data.error?.message || `HTTP ${res.status}`;
        if (res.status < 500) break;
      } catch (err) {
        failureReason = err instanceof Error ? err.message : "Erro de rede Meta Cloud API";
      }
    }
    if (!sentOk) deliveryStatus = "failed";
  } else if (activeMode === "twilio_bsp") {
    providerMode = "twilio_bsp";
    const sid = readEnv("TWILIO_ACCOUNT_SID")!;
    const authToken = readEnv("TWILIO_AUTH_TOKEN")!;
    const rawFrom = readEnv("TWILIO_WHATSAPP_FROM")!;
    const fromVal = rawFrom.startsWith("whatsapp:") ? rawFrom : `whatsapp:${rawFrom}`;
    const normalizedTo = conv.externalPhoneE164.startsWith("+")
      ? conv.externalPhoneE164
      : `+${conv.externalPhoneE164.replace(/\D/g, "")}`;
    const form = new URLSearchParams({
      From: fromVal,
      To: `whatsapp:${normalizedTo}`,
      Body: input.text,
    });
    const authHeader = `Basic ${Buffer.from(`${sid}:${authToken}`).toString("base64")}`;

    let sentOk = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
          method: "POST",
          headers: {
            Authorization: authHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
          signal: AbortSignal.timeout(8000),
        });
        const data = (await res.json()) as { sid?: string; message?: string };
        if (res.ok && data.sid) {
          providerMessageId = data.sid;
          deliveryStatus = "sent";
          sentOk = true;
          break;
        }
        failureReason = data.message || `HTTP ${res.status}`;
        if (res.status < 500) break;
      } catch (err) {
        failureReason = err instanceof Error ? err.message : "Erro de rede Twilio BSP";
      }
    }
    if (!sentOk) deliveryStatus = "failed";
  } else if (activeMode === "click_to_chat") {
    providerMode = "click_to_chat";
    providerMessageId = `wa_c2c_${randomBytes(6).toString("hex")}`;
    deliveryStatus = "queued";
    clickToChatUrl = buildOfficialClickToChatUrl(conv.externalPhoneE164, input.text);
  } else {
    // Sem credenciais Meta/Twilio/Business configuradas: registra em fila local e gera link wa.me opcional
    providerMessageId = `local_${randomBytes(6).toString("hex")}`;
    deliveryStatus = "queued";
    clickToChatUrl = buildOfficialClickToChatUrl(conv.externalPhoneE164, input.text);
  }

  const saved: CrmMessage = {
    id: `msg_${randomBytes(8).toString("hex")}`,
    conversationId: conv.id,
    providerMessageId,
    direction: "outbound",
    senderType: input.senderType,
    senderUserId: input.senderUserId ?? null,
    messageType: input.templateName ? "template" : "text",
    contentText: input.text,
    templateName: input.templateName ?? null,
    deliveryStatus,
    failureReason,
    sentAt: deliveryStatus === "sent" ? now : null,
    deliveredAt: null,
    createdAt: now,
  };
  store.messages.push(saved);
  conv.lastMessageAt = now;
  conv.updatedAt = now;

  store.leadEvents.unshift({
    id: `lev_${randomBytes(8).toString("hex")}`,
    eventId: `wa_out_${saved.id}`,
    leadId: conv.leadId,
    eventType: deliveryStatus === "failed" ? "message.failed" : "message.sent",
    source:
      providerMode === "twilio_bsp"
        ? "whatsapp_twilio_bsp"
        : providerMode === "click_to_chat"
          ? "whatsapp_click_to_chat"
          : "whatsapp_cloud",
    metadata: { conversationId: conv.id, messageId: saved.id, deliveryStatus, providerMode },
    processingStatus: "processed",
    occurredAt: now,
    createdAt: now,
  });

  await saveCrmStore(store);
  return { success: true, message: saved, providerMode, clickToChatUrl };
}

export async function takeoverConversation(input: {
  conversationId: string;
  userId: string;
}): Promise<{ success: true; conversation: CrmConversation } | { success: false; message: string }> {
  const store = await loadCrmStore();
  const conv = store.conversations.find((c) => c.id === input.conversationId);
  if (!conv) return { success: false, message: "Conversa não encontrada." };

  const now = new Date().toISOString();
  conv.assignedUserId = input.userId;
  conv.lockedByUserId = input.userId;
  conv.aiPaused = true;
  conv.aiPausedReason = "human_takeover";
  conv.aiPausedAt = now;
  conv.status = "waiting_human";
  conv.updatedAt = now;

  store.auditLogs.unshift({
    id: `aud_${randomBytes(8).toString("hex")}`,
    actorUserId: input.userId,
    actorType: "user",
    action: "crm.inbox.takeover",
    resourceType: "crm_conversation",
    resourceId: conv.id,
    ipHash: null,
    metadata: { aiPaused: true },
    createdAt: now,
  });
  await saveCrmStore(store);
  return { success: true, conversation: conv };
}

export async function releaseConversationToAi(input: {
  conversationId: string;
  userId: string;
}): Promise<{ success: true; conversation: CrmConversation } | { success: false; message: string }> {
  const store = await loadCrmStore();
  const conv = store.conversations.find((c) => c.id === input.conversationId);
  if (!conv) return { success: false, message: "Conversa não encontrada." };

  const now = new Date().toISOString();
  conv.lockedByUserId = null;
  conv.aiPaused = false;
  conv.aiPausedReason = null;
  conv.aiPausedAt = null;
  conv.status = "ai_active";
  conv.updatedAt = now;

  await saveCrmStore(store);
  return { success: true, conversation: conv };
}

export async function addInternalNote(input: {
  leadId: string;
  conversationId?: string | null;
  authorUserId: string;
  noteText: string;
}) {
  const store = await loadCrmStore();
  const note = {
    id: `note_${randomBytes(6).toString("hex")}`,
    leadId: input.leadId,
    conversationId: input.conversationId ?? null,
    authorUserId: input.authorUserId,
    noteText: input.noteText.trim(),
    createdAt: new Date().toISOString(),
  };
  store.internalNotes.unshift(note);
  await saveCrmStore(store);
  return note;
}

export async function transferConversation(input: {
  conversationId: string;
  toUserId: string;
  actorUserId: string;
}): Promise<{ success: true; conversation: CrmConversation } | { success: false; message: string }> {
  const store = await loadCrmStore();
  const conv = store.conversations.find((c) => c.id === input.conversationId);
  if (!conv) return { success: false, message: "Conversa não encontrada." };
  const targetUser = store.users.find((u) => u.id === input.toUserId && u.isActive);
  if (!targetUser) return { success: false, message: "Atendente inválido." };

  const prevUserId = conv.assignedUserId;
  const now = new Date().toISOString();
  conv.assignedUserId = targetUser.id;
  conv.lockedByUserId = targetUser.id;
  conv.aiPaused = true;
  conv.aiPausedReason = "human_transfer";
  conv.aiPausedAt = now;
  conv.status = "waiting_human";
  conv.updatedAt = now;

  store.auditLogs.unshift({
    id: `aud_${randomBytes(8).toString("hex")}`,
    actorUserId: input.actorUserId,
    actorType: "user",
    action: "crm.inbox.transferred",
    resourceType: "crm_conversation",
    resourceId: conv.id,
    ipHash: null,
    metadata: { fromUserId: prevUserId, toUserId: targetUser.id },
    createdAt: now,
  });
  await saveCrmStore(store);
  return { success: true, conversation: conv };
}

export async function updateConversationLabels(input: {
  conversationId: string;
  labels: string[];
  actorUserId: string;
}): Promise<{ success: true; conversation: CrmConversation } | { success: false; message: string }> {
  const store = await loadCrmStore();
  const conv = store.conversations.find((c) => c.id === input.conversationId);
  if (!conv) return { success: false, message: "Conversa não encontrada." };

  const clean = Array.from(
    new Set(input.labels.map((l) => l.trim().slice(0, 32)).filter(Boolean)),
  ).slice(0, 12);
  conv.labels = clean;
  conv.updatedAt = new Date().toISOString();

  await saveCrmStore(store);
  return { success: true, conversation: conv };
}

export async function markConversationRead(conversationId: string): Promise<boolean> {
  const store = await loadCrmStore();
  const conv = store.conversations.find((c) => c.id === conversationId);
  if (!conv) return false;
  conv.unreadCount = 0;
  await saveCrmStore(store);
  return true;
}

export async function startOrOpenLeadConversation(input: {
  leadId: string;
  initialText?: string | null;
  actorUserId?: string | null;
}): Promise<
  | {
      success: true;
      conversation: CrmConversation;
      clickToChatUrl: string | null;
      providerMode: WhatsAppProviderMode;
    }
  | { success: false; message: string }
> {
  const store = await loadCrmStore();
  const lead = store.leads.find((l) => l.id === input.leadId);
  if (!lead) return { success: false, message: "Lead não encontrado." };
  if (!lead.whatsappE164) {
    return { success: false, message: "Lead não possui WhatsApp cadastrado." };
  }

  const normalizedPhone = normalizeBrPhoneE164(lead.whatsappE164) || lead.whatsappE164;
  const suppressed = store.suppressionList.some(
    (s) => s.channel === "whatsapp" && s.identifierHash === hashPhone(normalizedPhone),
  );
  if (lead.customerStatus === "unsubscribed" || suppressed) {
    return { success: false, message: "Contato realizou opt-out (lista de supressão)." };
  }

  const mode = resolveWhatsAppProviderMode();
  const channel: CrmConversation["channel"] =
    mode === "twilio_bsp"
      ? "whatsapp_twilio_bsp"
      : mode === "click_to_chat"
        ? "whatsapp_click_to_chat"
        : "whatsapp_cloud";

  const now = new Date().toISOString();
  let conv = store.conversations.find(
    (c) => c.leadId === lead.id || c.externalPhoneE164 === normalizedPhone,
  );

  if (!conv) {
    conv = {
      id: `conv_${randomBytes(8).toString("hex")}`,
      leadId: lead.id,
      channel,
      externalPhoneE164: normalizedPhone,
      status: "waiting_human",
      assignedUserId: input.actorUserId ?? lead.assignedUserId ?? null,
      aiPaused: true,
      aiPausedReason: "human_click_to_chat",
      aiPausedAt: now,
      lockedByUserId: input.actorUserId ?? null,
      labels: [],
      unreadCount: 0,
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    };
    store.conversations.unshift(conv);
  } else {
    conv.channel = channel;
    conv.aiPaused = true;
    conv.aiPausedReason = "human_click_to_chat";
    conv.aiPausedAt = now;
    if (input.actorUserId) {
      conv.assignedUserId = input.actorUserId;
      conv.lockedByUserId = input.actorUserId;
    }
    conv.status = "waiting_human";
    conv.updatedAt = now;
  }

  await saveCrmStore(store);

  const cleanInitial = input.initialText?.trim();
  if (cleanInitial) {
    await sendOutboundWhatsAppMessage({
      conversationId: conv.id,
      text: cleanInitial,
      senderType: "human_agent",
      senderUserId: input.actorUserId ?? null,
    });
  }

  return {
    success: true,
    conversation: conv,
    clickToChatUrl: buildOfficialClickToChatUrl(normalizedPhone, cleanInitial),
    providerMode: mode,
  };
}
