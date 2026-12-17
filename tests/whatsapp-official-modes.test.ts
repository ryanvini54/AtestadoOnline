import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { loginCrmUser, verifyCrmSessionToken } from "../crm/server/auth.ts";
import { createOrDeduplicateLead } from "../crm/server/leads.ts";
import { createInitialCrmStore, loadCrmStore, resetCrmStoreForTests, saveCrmStore } from "../crm/server/store.ts";
import {
  buildOfficialClickToChatUrl,
  handleTwilioWhatsAppWebhook,
  resolveWhatsAppProviderMode,
  sendOutboundWhatsAppMessage,
  startOrOpenLeadConversation,
  verifyTwilioWebhookSignature,
} from "../crm/server/whatsapp.ts";

describe("WhatsApp Official Multi-Provider (Click-to-Chat + Twilio BSP + Meta Cloud)", () => {
  const prevEnv = {
    META_WA_ACCESS_TOKEN: process.env.META_WA_ACCESS_TOKEN,
    META_WA_PHONE_NUMBER_ID: process.env.META_WA_PHONE_NUMBER_ID,
    TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN,
    TWILIO_WHATSAPP_FROM: process.env.TWILIO_WHATSAPP_FROM,
    WHATSAPP_MODE: process.env.WHATSAPP_MODE,
    WHATSAPP_BUSINESS_NUMBER: process.env.WHATSAPP_BUSINESS_NUMBER,
  };

  after(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetCrmStoreForTests();
  });

  it("gera links oficiais wa.me corretamente normalizando DDD brasileiro", () => {
    const urlBr = buildOfficialClickToChatUrl("61982910554", "Olá, como posso ajudar?");
    assert.equal(
      urlBr,
      "https://wa.me/5561982910554?text=Ol%C3%A1%2C%20como%20posso%20ajudar%3F",
    );

    const urlE164 = buildOfficialClickToChatUrl("+55 (11) 98765-4321");
    assert.equal(urlE164, "https://wa.me/5511987654321");

    const invalid = buildOfficialClickToChatUrl("12345");
    assert.equal(invalid, null);
  });

  it("ativa Click-to-Chat Oficial quando WHATSAPP_MODE=click_to_chat, pausa IA e rejeita opt-out", async () => {
    delete process.env.META_WA_ACCESS_TOKEN;
    delete process.env.META_WA_PHONE_NUMBER_ID;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_WHATSAPP_FROM;
    process.env.WHATSAPP_MODE = "click_to_chat";
    process.env.WHATSAPP_BUSINESS_NUMBER = "+5561982910554";

    await saveCrmStore(createInitialCrmStore());
    assert.equal(resolveWhatsAppProviderMode(), "click_to_chat");

    const { lead } = await createOrDeduplicateLead({
      name: "Carlos X1",
      whatsapp: "61999998888",
      source: "whatsapp_direct",
      communicationPermission: true,
    });

    const opened = await startOrOpenLeadConversation({
      leadId: lead.id,
      initialText: "Olá Carlos! Plano de 1 dia a R$ 28,90 disponível.",
      actorUserId: "usr_admin",
    });
    assert.equal(opened.success, true);
    if (!opened.success) throw new Error("Falhou ao abrir conversa");
    assert.equal(opened.providerMode, "click_to_chat");
    assert.equal(opened.conversation.channel, "whatsapp_click_to_chat");
    assert.equal(opened.conversation.aiPaused, true);
    assert.ok(opened.clickToChatUrl?.startsWith("https://wa.me/5561999998888?text="));

    const outbound = await sendOutboundWhatsAppMessage({
      conversationId: opened.conversation.id,
      text: "Seguimos por aqui.",
      senderType: "human_agent",
      senderUserId: "usr_admin",
    });
    assert.equal(outbound.success, true);
    if (!outbound.success) throw new Error("Falhou envio click_to_chat");
    assert.equal(outbound.providerMode, "click_to_chat");
    assert.equal(outbound.message.deliveryStatus, "queued");
    assert.ok(outbound.clickToChatUrl?.includes("https://wa.me/5561999998888?text="));

    // Lead em lista de supressão (opt-out) deve ser bloqueado
    const store = await loadCrmStore();
    store.suppressionList.push({
      id: "sup_test_c2c",
      channel: "whatsapp",
      identifierHash: createHash("sha256").update("+5561999998888").digest("hex"),
      reason: "user_opt_out",
      sourceEventId: "evt_optout",
      createdAt: new Date().toISOString(),
    });
    await saveCrmStore(store);

    const blocked = await startOrOpenLeadConversation({ leadId: lead.id });
    assert.equal(blocked.success, false);
  });

  it("valida assinatura HMAC-SHA1 oficial Twilio BSP e ingere webhook de entrada", async () => {
    await saveCrmStore(createInitialCrmStore());

    const webhookUrl = "https://crm.meuatestado.co/api/v1/crm/webhooks/whatsapp-twilio";
    const authToken = "twilio_test_auth_token_32bytes_ok";
    const params: Record<string, string> = {
      MessageSid: "SM1234567890abcdef",
      From: "whatsapp:+5511977776666",
      ProfileName: "Ana Twilio",
      Body: "Quero saber sobre o plano de 1 dia",
    };

    const sortedPayload =
      webhookUrl +
      Object.keys(params)
        .sort()
        .map((k) => k + params[k])
        .join("");
    const validSig = createHmac("sha1", authToken).update(sortedPayload, "utf8").digest("base64");

    assert.equal(verifyTwilioWebhookSignature(webhookUrl, params, validSig, authToken), true);
    assert.equal(
      verifyTwilioWebhookSignature(webhookUrl, { ...params, Body: "alterado" }, validSig, authToken),
      false,
    );

    const processed = await handleTwilioWhatsAppWebhook(params);
    assert.equal(processed.ok, true);
    assert.equal(processed.processedMessages, 1);

    const store = await loadCrmStore();
    assert.ok(store.messages.some((m) => m.providerMessageId === "SM1234567890abcdef"));
  });

  it("permite login no CRM com a mesma senha do Painel Admin e isola store em testes", async () => {
    const prevAdminPass = process.env.ADMIN_PASSWORD;
    const prevAdminSecret = process.env.ADMIN_SESSION_SECRET;
    const prevCrmSecret = process.env.CRM_SESSION_SECRET;
    try {
      process.env.ADMIN_PASSWORD = "AdminSharedTestPass2026!";
      process.env.ADMIN_SESSION_SECRET = "shared_session_secret_with_more_than_32_bytes_length_ok";
      delete process.env.CRM_SESSION_SECRET;

      resetCrmStoreForTests(createInitialCrmStore());
      const loginOk = await loginCrmUser({
        email: "admin@meuatestado.co",
        password: "AdminSharedTestPass2026!",
        ip: "127.0.0.10",
      });
      assert.equal(loginOk.success, true);
      if (!loginOk.success) throw new Error("Falhou login compartilhado");
      assert.equal(loginOk.user.role, "super_admin");

      const verified = await verifyCrmSessionToken(loginOk.token);
      assert.ok(verified);
      assert.equal(verified?.user.email, "admin@meuatestado.co");

      // Nunca deve vazar leads ou conversas falsas para o disco durante os testes
      assert.equal(existsSync(join(process.cwd(), "crm", "data", "store.json")), false);
    } finally {
      if (prevAdminPass === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = prevAdminPass;
      if (prevAdminSecret === undefined) delete process.env.ADMIN_SESSION_SECRET;
      else process.env.ADMIN_SESSION_SECRET = prevAdminSecret;
      if (prevCrmSecret === undefined) delete process.env.CRM_SESSION_SECRET;
      else process.env.CRM_SESSION_SECRET = prevCrmSecret;
    }
  });
});
