import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { readEnv } from "../../src/lib/env.ts";
import { listarSalesTemplates, SALES_TEMPLATE_CATEGORIES } from "../../src/lib/sales-templates-store.ts";
import { getCrmAnalytics, type AnalyticsRange } from "./analytics.ts";
import { ROLE_PERMISSIONS_MAP, loadCrmStore } from "./store.ts";
import {
  createCrmUser,
  loginCrmUser,
  logoutCrmSession,
  requirePermission,
  verifyCrmSessionToken,
} from "./auth.ts";
import {
  assignLead,
  createOrDeduplicateLead,
  getCrmDashboardMetrics,
  getLeadHistory,
  ingestSignedCoreEvent,
  moveLeadStage,
} from "./leads.ts";
import {
  addInternalNote,
  handleMetaWebhookPayload,
  handleTwilioWhatsAppWebhook,
  markConversationRead,
  releaseConversationToAi,
  resolveWhatsAppProviderMode,
  sendOutboundWhatsAppMessage,
  startOrOpenLeadConversation,
  takeoverConversation,
  transferConversation,
  updateConversationLabels,
  verifyMetaChallenge,
  verifyMetaWebhookSignature,
  verifyTwilioWebhookSignature,
  type MetaCloudWebhookPayload,
} from "./whatsapp.ts";
import { computeX1Metrics, listarVendasX1 } from "../../src/lib/x1-sales-store.ts";
import {
  generateSupervisedAiResponse,
  listKbArticles,
  upsertKbArticle,
} from "./ai-support.ts";
import {
  createAutomation,
  createOrUpdateRemarketingTemplate,
  detectAbandonedLeads,
  executeDueAutomationRuns,
  getRecoveryAnalytics,
  scheduleAutomationsForLeadEvent,
  toggleAutomation,
} from "./automation-engine.ts";
import { eraseOrAnonymizeLeadData, exportLeadData } from "./lgpd.ts";
import type { CrmKbCategory, CrmRole, CrmTemplate } from "./types.ts";

const MAX_BODY_BYTES = 1_048_576;

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function getAllowedOrigin(req: IncomingMessage): string {
  const origin = req.headers.origin;
  const configured = readEnv("CRM_FRONTEND_ORIGIN");
  const allowedProdOrigins = new Set(
    [
      configured,
      readEnv("APP_URL"),
      "https://www.meuatestado.co",
      "https://painel.meuatestado.co",
      "https://meuatestado.co",
      "https://crm.meuatestado.co",
      "https://crm-staging.meuatestado.co",
    ]
      .filter((v): v is string => Boolean(v))
      .map((v) => v.replace(/\/+$/, "")),
  );
  if (origin) {
    const cleanOrigin = origin.replace(/\/+$/, "");
    if (allowedProdOrigins.has(cleanOrigin)) return origin;
    if (
      cleanOrigin.startsWith("http://localhost:") ||
      cleanOrigin.startsWith("http://127.0.0.1:")
    ) {
      return origin;
    }
    if (cleanOrigin.endsWith(".vercel.app")) {
      return origin;
    }
  }
  return configured || "https://painel.meuatestado.co";
}

function applySecurityHeaders(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Access-Control-Allow-Origin", getAllowedOrigin(req));
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-CRM-CSRF");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Cache-Control", "no-store");
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(data));
}

async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error("PAYLOAD_TOO_LARGE");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseJsonBody<T = Record<string, unknown>>(raw: string): T {
  if (!raw.trim()) return {} as T;
  return JSON.parse(raw) as T;
}

function getClientIp(req: IncomingMessage): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0]!.trim();
  }
  return req.socket.remoteAddress || "127.0.0.1";
}

async function authenticateRequest(req: IncomingMessage, requireCsrfOnMutation: boolean) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies.crm_session;
  const session = await verifyCrmSessionToken(token);
  if (!session) {
    throw new Error("CRM_UNAUTHORIZED");
  }
  if (requireCsrfOnMutation) {
    const csrfHeader = req.headers["x-crm-csrf"];
    if (typeof csrfHeader !== "string" || csrfHeader !== session.csrfToken) {
      throw new Error("CRM_CSRF_INVALID");
    }
  }
  return session;
}

function isValidInternalBearer(req: IncomingMessage): boolean {
  const token =
    readEnv("INTERNAL_API_TOKEN") ||
    (process.env.NODE_ENV !== "production" ? "dev_internal_api_token_meuatestado_2026_ok" : undefined);
  if (!token || token.length < 16) return false;
  const auth = req.headers.authorization || "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(match[1]!.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

async function buildIntegrationHealthSummary() {
  const store = await loadCrmStore();
  const coreInt = store.integrations.find((i) => i.provider === "meuatestado_core");
  const waInt = store.integrations.find((i) => i.provider === "meta_whatsapp_cloud");
  const waMode = resolveWhatsAppProviderMode();
  const waTokenConfigured = Boolean(readEnv("META_WA_ACCESS_TOKEN"));
  const waPhoneId = readEnv("META_WA_PHONE_NUMBER_ID") || "";
  const waSecretConfigured = Boolean(readEnv("META_WA_APP_SECRET"));
  const waVerifyConfigured = Boolean(readEnv("META_WA_VERIFY_TOKEN"));
  const waBusinessNumber = (readEnv("WHATSAPP_BUSINESS_NUMBER") || "").replace(/\D/g, "");
  const businessNumberMasked = waBusinessNumber
    ? `+${waBusinessNumber.slice(0, 4)}***${waBusinessNumber.slice(-4)}`
    : null;
  const twilioSid = readEnv("TWILIO_ACCOUNT_SID") || "";
  const phoneNumberIdMasked = waPhoneId
    ? `${waPhoneId.slice(0, 3)}***${waPhoneId.slice(-3)}`
    : twilioSid
      ? `TW:${twilioSid.slice(0, 4)}***${twilioSid.slice(-4)}`
      : null;

  const waMessages = store.messages;
  const deliveryStats = {
    queued: waMessages.filter((m) => m.deliveryStatus === "queued").length,
    sent: waMessages.filter((m) => m.deliveryStatus === "sent").length,
    delivered: waMessages.filter((m) => m.deliveryStatus === "delivered").length,
    read: waMessages.filter((m) => m.deliveryStatus === "read").length,
    failed: waMessages.filter((m) => m.deliveryStatus === "failed").length,
  };

  const providerLabel =
    waMode === "twilio_bsp"
      ? "Twilio WhatsApp Business (BSP Oficial)"
      : waMode === "click_to_chat"
        ? "WhatsApp Business App (Click-to-Chat Oficial wa.me)"
        : "Meta WhatsApp Cloud API (Direto)";

  const waStatus =
    waMode === "meta_cloud" || waMode === "twilio_bsp"
      ? "connected"
      : waMode === "click_to_chat"
        ? "click_to_chat_active"
        : "unconfigured";

  return {
    checkedAt: new Date().toISOString(),
    coreSync: {
      status: coreInt?.status === "active" && store.leadEvents.length > 0 ? "connected" : "ready",
      lastSyncedAt: coreInt?.lastHealthcheckAt ?? store.leadEvents[0]?.createdAt ?? null,
      receivedEvents: store.leadEvents.length,
      failedEvents: store.leadEvents.filter((e) => e.processingStatus === "failed").length,
      pendingEvents: store.leadEvents.filter((e) => e.processingStatus === "received").length,
    },
    whatsappCloud: {
      mode: waMode,
      provider: providerLabel,
      status: waStatus,
      apiVersion: waMode === "twilio_bsp" ? "2010-04-01" : waMode === "click_to_chat" ? "wa.me" : "v21.0",
      phoneNumberIdMasked,
      businessNumberMasked,
      accessTokenConfigured: waTokenConfigured || waMode === "twilio_bsp",
      webhookConfigured:
        (waSecretConfigured && waVerifyConfigured) ||
        (waMode === "twilio_bsp" && Boolean(readEnv("TWILIO_AUTH_TOKEN"))),
      lastActivityAt: store.conversations[0]?.lastMessageAt ?? waInt?.lastHealthcheckAt ?? null,
      conversationsCount: store.conversations.length,
      deliveryStats,
      optOutCount: store.suppressionList.length,
    },
  };
}

export async function handleCrmHttpRequest(req: IncomingMessage, res: ServerResponse) {
  applySecurityHeaders(req, res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const method = req.method || "GET";
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost:8083"}`);
  const path = url.pathname;

  try {
    if (method === "GET" && path === "/api/v1/crm/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "meuatestado-crm-api",
        timestamp: new Date().toISOString(),
      });
    }

    // --- Webhooks externos autenticados ---
    if (method === "POST" && path === "/api/v1/crm/events/ingest") {
      const rawBody = await readRawBody(req);
      const secret =
        readEnv("CORE_CRM_WEBHOOK_SECRET") ||
        (process.env.NODE_ENV !== "production" ? "dev-core-crm-webhook-secret-32bytes" : undefined);
      const sigHeader =
        typeof req.headers["x-ma-signature"] === "string"
          ? req.headers["x-ma-signature"]
          : typeof req.headers["x-meuatestado-signature"] === "string"
            ? req.headers["x-meuatestado-signature"]
            : null;
      const tsHeader =
        typeof req.headers["x-ma-timestamp"] === "string"
          ? req.headers["x-ma-timestamp"]
          : typeof req.headers["x-meuatestado-timestamp"] === "string"
            ? req.headers["x-meuatestado-timestamp"]
            : null;
      const result = await ingestSignedCoreEvent({
        rawBody,
        signatureHeader: sigHeader,
        timestampHeader: tsHeader,
        secret,
      });

      if (result.ok && !result.duplicate && result.leadId) {
        const parsed = parseJsonBody<{
          event_id?: string;
          event_type?: string;
          request_ref?: string | null;
        }>(rawBody);
        if (parsed.event_type) {
          await scheduleAutomationsForLeadEvent({
            eventType: parsed.event_type,
            leadId: result.leadId,
            requestRef: parsed.request_ref ?? null,
            triggerEventId: parsed.event_id || `ev_${Date.now()}`,
          });
        }
      }
      return sendJson(res, result.status, result);
    }

    if (method === "GET" && path === "/api/v1/crm/whatsapp/webhook") {
      const check = verifyMetaChallenge({
        mode: url.searchParams.get("hub.mode"),
        token: url.searchParams.get("hub.verify_token"),
        challenge: url.searchParams.get("hub.challenge"),
        expectedToken: readEnv("META_WA_VERIFY_TOKEN"),
      });
      if (!check.ok) {
        res.statusCode = 403;
        res.end("Forbidden");
        return;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end(check.challenge);
      return;
    }

    if (method === "POST" && path === "/api/v1/crm/whatsapp/webhook") {
      const rawBody = await readRawBody(req);
      const sig =
        typeof req.headers["x-hub-signature-256"] === "string"
          ? req.headers["x-hub-signature-256"]
          : null;
      const ok = verifyMetaWebhookSignature(rawBody, sig, readEnv("META_WA_APP_SECRET"));
      if (!ok) {
        return sendJson(res, 401, { error: "Assinatura Meta Cloud API inválida." });
      }
      const payload = parseJsonBody<MetaCloudWebhookPayload>(rawBody);
      const processed = await handleMetaWebhookPayload(payload);
      return sendJson(res, 200, processed);
    }

    if (method === "POST" && path === "/api/v1/crm/webhooks/whatsapp-twilio") {
      const rawBody = await readRawBody(req);
      const params: Record<string, string> = {};
      for (const [k, v] of new URLSearchParams(rawBody).entries()) {
        params[k] = v;
      }
      const sig =
        typeof req.headers["x-twilio-signature"] === "string"
          ? req.headers["x-twilio-signature"]
          : null;
      const proto =
        typeof req.headers["x-forwarded-proto"] === "string"
          ? req.headers["x-forwarded-proto"]
          : "https";
      const host =
        typeof req.headers["x-forwarded-host"] === "string"
          ? req.headers["x-forwarded-host"]
          : req.headers.host || "localhost:8083";
      const configuredBase = readEnv("CRM_APP_URL")?.replace(/\/+$/, "");
      const webhookUrl = configuredBase
        ? `${configuredBase}${path}${url.search}`
        : `${proto}://${host}${path}${url.search}`;
      const ok = verifyTwilioWebhookSignature(
        webhookUrl,
        params,
        sig,
        readEnv("TWILIO_AUTH_TOKEN"),
      );
      if (!ok) {
        return sendJson(res, 401, { error: "Assinatura Twilio inválida." });
      }
      await handleTwilioWhatsAppWebhook(params);
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/xml; charset=utf-8");
      res.end("<Response/>");
      return;
    }

    if (method === "GET" && path === "/api/v1/crm/integrations/health") {
      if (!isValidInternalBearer(req)) {
        const s = await authenticateRequest(req, false);
        requirePermission(s.user, "dashboard.read");
      }
      const health = await buildIntegrationHealthSummary();
      return sendJson(res, 200, health);
    }

    // --- Auth ---
    if (method === "POST" && path === "/api/v1/crm/auth/login") {
      const raw = await readRawBody(req);
      const body = parseJsonBody<{ email?: string; password?: string }>(raw);
      const result = await loginCrmUser({
        email: body.email || "",
        password: body.password || "",
        ip: getClientIp(req),
      });
      if (!result.success) {
        return sendJson(res, result.status, { error: result.message });
      }
      const secureFlag = process.env.NODE_ENV === "production" ? "; Secure" : "";
      res.setHeader(
        "Set-Cookie",
        `crm_session=${encodeURIComponent(result.token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200${secureFlag}`,
      );
      return sendJson(res, 200, {
        user: result.user,
        csrfToken: result.csrfToken,
        expiresAt: result.expiresAt,
        permissions: ROLE_PERMISSIONS_MAP[result.user.role] ?? [],
      });
    }

    if (method === "POST" && path === "/api/v1/crm/auth/logout") {
      const cookies = parseCookies(req.headers.cookie);
      await logoutCrmSession(cookies.crm_session);
      res.setHeader("Set-Cookie", "crm_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
      return sendJson(res, 200, { ok: true });
    }

    if (method === "GET" && path === "/api/v1/crm/auth/me") {
      const session = await authenticateRequest(req, false);
      const { passwordHash: _omitted, ...safeUser } = session.user;
      return sendJson(res, 200, {
        user: safeUser,
        csrfToken: session.csrfToken,
        permissions: ROLE_PERMISSIONS_MAP[session.user.role] ?? [],
      });
    }

    // Todas as rotas abaixo exigem sessão + CSRF em mutações
    const isMutation = method !== "GET";
    const session = await authenticateRequest(req, isMutation);

    if (method === "GET" && path === "/api/v1/crm/dashboard") {
      requirePermission(session.user, "dashboard.read");
      const rangeParam = (url.searchParams.get("range") || "monthly") as AnalyticsRange;
      const fromParam = url.searchParams.get("from");
      const toParam = url.searchParams.get("to");
      const [metrics, recovery, analytics, health] = await Promise.all([
        getCrmDashboardMetrics(),
        getRecoveryAnalytics(),
        getCrmAnalytics({ range: rangeParam, from: fromParam, to: toParam }),
        buildIntegrationHealthSummary(),
      ]);
      return sendJson(res, 200, { metrics, recovery, analytics, health });
    }

    if (method === "GET" && path === "/api/v1/crm/analytics") {
      requirePermission(session.user, "dashboard.read");
      const rangeParam = (url.searchParams.get("range") || "monthly") as AnalyticsRange;
      const fromParam = url.searchParams.get("from");
      const toParam = url.searchParams.get("to");
      const analytics = await getCrmAnalytics({ range: rangeParam, from: fromParam, to: toParam });
      return sendJson(res, 200, analytics);
    }

    if (method === "GET" && path === "/api/v1/crm/sales-templates") {
      requirePermission(session.user, "templates.read");
      const resTpl = await listarSalesTemplates({});
      return sendJson(res, 200, {
        categories: SALES_TEMPLATE_CATEGORIES,
        templates: resTpl.templates,
      });
    }

    if (method === "GET" && path === "/api/v1/crm/leads") {
      requirePermission(session.user, "leads.read");
      const store = await loadCrmStore();
      const stageFilter = url.searchParams.get("stage")?.trim() || "";
      const query = url.searchParams.get("q")?.trim().toLowerCase() || "";
      const page = Math.max(1, Number(url.searchParams.get("page") || 1));
      const limit = Math.min(100, Math.max(10, Number(url.searchParams.get("limit") || 50)));

      const filtered = store.leads.filter((l) => {
        if (stageFilter) {
          const st = store.pipelineStages.find((s) => s.id === l.currentStageId);
          if (st?.slug !== stageFilter && l.currentStageId !== stageFilter) return false;
        }
        if (query) {
          const hay = `${l.leadCode} ${l.name || ""} ${l.whatsappE164 || ""} ${l.email || ""} ${l.source}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      const total = filtered.length;
      const items = filtered.slice((page - 1) * limit, page * limit);
      const users = store.users.map(({ passwordHash: _p, ...u }) => u);

      return sendJson(res, 200, {
        leads: items,
        total,
        page,
        limit,
        stages: store.pipelineStages,
        requestRefs: store.leadRequestRefs,
        users,
      });
    }

    if (method === "POST" && path === "/api/v1/crm/leads") {
      requirePermission(session.user, "leads.write");
      const body = parseJsonBody<{
        name?: string;
        whatsapp?: string;
        email?: string;
        source?: string;
        acquisitionCampaign?: string;
        communicationPermission?: boolean;
      }>(await readRawBody(req));
      const resLead = await createOrDeduplicateLead(body);
      return sendJson(res, resLead.created ? 201 : 200, resLead);
    }

    const leadHistoryMatch = path.match(/^\/api\/v1\/crm\/leads\/([^/]+)\/history$/);
    if (method === "GET" && leadHistoryMatch) {
      requirePermission(session.user, "leads.read");
      const history = await getLeadHistory(decodeURIComponent(leadHistoryMatch[1]!));
      if (!history) return sendJson(res, 404, { error: "Lead não encontrado." });
      return sendJson(res, 200, history);
    }

    const leadStageMatch = path.match(/^\/api\/v1\/crm\/leads\/([^/]+)\/stage$/);
    if (method === "POST" && leadStageMatch) {
      requirePermission(session.user, "pipeline.move");
      const body = parseJsonBody<{ stageSlug?: string; reason?: string }>(await readRawBody(req));
      const updated = await moveLeadStage({
        leadId: decodeURIComponent(leadStageMatch[1]!),
        stageSlug: body.stageSlug || "",
        actorUserId: session.user.id,
        actorType: "user",
        reason: body.reason,
      });
      if (!updated) return sendJson(res, 404, { error: "Lead ou etapa inválida." });
      return sendJson(res, 200, { lead: updated });
    }

    const leadAssignMatch = path.match(/^\/api\/v1\/crm\/leads\/([^/]+)\/assign$/);
    if (method === "POST" && leadAssignMatch) {
      requirePermission(session.user, "leads.assign");
      const body = parseJsonBody<{ toUserId?: string; reason?: string }>(await readRawBody(req));
      const updated = await assignLead({
        leadId: decodeURIComponent(leadAssignMatch[1]!),
        toUserId: body.toUserId || "",
        assignedByUserId: session.user.id,
        reason: body.reason,
      });
      if (!updated) return sendJson(res, 404, { error: "Lead ou atendente inválido." });
      return sendJson(res, 200, { lead: updated });
    }

    const leadExportMatch = path.match(/^\/api\/v1\/crm\/leads\/([^/]+)\/export$/);
    if (method === "POST" && leadExportMatch) {
      requirePermission(session.user, "audit.read");
      const exported = await exportLeadData(decodeURIComponent(leadExportMatch[1]!), session.user.id);
      if (!exported) return sendJson(res, 404, { error: "Lead não encontrado." });
      return sendJson(res, 200, exported);
    }

    const leadAnonMatch = path.match(/^\/api\/v1\/crm\/leads\/([^/]+)\/anonymize$/);
    if (method === "POST" && leadAnonMatch) {
      requirePermission(session.user, "users.manage");
      const body = parseJsonBody<{ reason?: string }>(await readRawBody(req));
      const resAnon = await eraseOrAnonymizeLeadData(
        decodeURIComponent(leadAnonMatch[1]!),
        session.user.id,
        body.reason,
      );
      if (!resAnon) return sendJson(res, 404, { error: "Lead não encontrado." });
      return sendJson(res, 200, resAnon);
    }

    if (method === "GET" && path === "/api/v1/crm/inbox") {
      requirePermission(session.user, "inbox.read");
      const store = await loadCrmStore();
      return sendJson(res, 200, {
        conversations: store.conversations,
        messages: store.messages.slice(-500),
        notes: store.internalNotes.slice(0, 200),
        leads: store.leads,
        users: store.users.map(({ passwordHash: _p, ...u }) => u),
      });
    }

    if (method === "POST" && path === "/api/v1/crm/inbox/open-for-lead") {
      requirePermission(session.user, "inbox.reply");
      const body = parseJsonBody<{ leadId?: string; initialText?: string }>(await readRawBody(req));
      const result = await startOrOpenLeadConversation({
        leadId: body.leadId || "",
        initialText: body.initialText,
        actorUserId: session.user.id,
      });
      return sendJson(res, result.success ? 200 : 400, result);
    }

    const convReplyMatch = path.match(/^\/api\/v1\/crm\/inbox\/([^/]+)\/reply$/);
    if (method === "POST" && convReplyMatch) {
      requirePermission(session.user, "inbox.reply");
      const body = parseJsonBody<{ text?: string; templateName?: string }>(await readRawBody(req));
      const result = await sendOutboundWhatsAppMessage({
        conversationId: decodeURIComponent(convReplyMatch[1]!),
        text: body.text || "",
        templateName: body.templateName,
        senderType: "human_agent",
        senderUserId: session.user.id,
      });
      return sendJson(res, result.success ? 200 : 400, result);
    }

    const convTakeoverMatch = path.match(/^\/api\/v1\/crm\/inbox\/([^/]+)\/takeover$/);
    if (method === "POST" && convTakeoverMatch) {
      requirePermission(session.user, "inbox.takeover");
      const conv = await takeoverConversation({
        conversationId: decodeURIComponent(convTakeoverMatch[1]!),
        userId: session.user.id,
      });
      if (!conv) return sendJson(res, 404, { error: "Conversa não encontrada." });
      return sendJson(res, 200, { conversation: conv });
    }

    const convReleaseMatch = path.match(/^\/api\/v1\/crm\/inbox\/([^/]+)\/release-ai$/);
    if (method === "POST" && convReleaseMatch) {
      requirePermission(session.user, "inbox.takeover");
      const conv = await releaseConversationToAi({
        conversationId: decodeURIComponent(convReleaseMatch[1]!),
        userId: session.user.id,
      });
      if (!conv) return sendJson(res, 404, { error: "Conversa não encontrada." });
      return sendJson(res, 200, { conversation: conv });
    }

    const convAiMatch = path.match(/^\/api\/v1\/crm\/inbox\/([^/]+)\/ai-suggest$/);
    if (method === "POST" && convAiMatch) {
      requirePermission(session.user, "ai.suggest");
      const body = parseJsonBody<{ incomingText?: string }>(await readRawBody(req));
      const suggestion = await generateSupervisedAiResponse({
        conversationId: decodeURIComponent(convAiMatch[1]!),
        incomingText: body.incomingText || "",
      });
      return sendJson(res, 200, suggestion);
    }

    const convNoteMatch = path.match(/^\/api\/v1\/crm\/inbox\/([^/]+)\/notes$/);
    if (method === "POST" && convNoteMatch) {
      requirePermission(session.user, "inbox.reply");
      const body = parseJsonBody<{ leadId?: string; noteText?: string }>(await readRawBody(req));
      const note = await addInternalNote({
        leadId: body.leadId || "",
        conversationId: decodeURIComponent(convNoteMatch[1]!),
        authorUserId: session.user.id,
        noteText: body.noteText || "",
      });
      return sendJson(res, 201, { note });
    }

    const convTransferMatch = path.match(/^\/api\/v1\/crm\/inbox\/([^/]+)\/transfer$/);
    if (method === "POST" && convTransferMatch) {
      requirePermission(session.user, "inbox.takeover");
      const body = parseJsonBody<{ toUserId?: string }>(await readRawBody(req));
      const resTransfer = await transferConversation({
        conversationId: decodeURIComponent(convTransferMatch[1]!),
        toUserId: body.toUserId || "",
        actorUserId: session.user.id,
      });
      return sendJson(res, resTransfer.success ? 200 : 400, resTransfer);
    }

    const convLabelsMatch = path.match(/^\/api\/v1\/crm\/inbox\/([^/]+)\/labels$/);
    if (method === "POST" && convLabelsMatch) {
      requirePermission(session.user, "inbox.reply");
      const body = parseJsonBody<{ labels?: string[] }>(await readRawBody(req));
      const resLabels = await updateConversationLabels({
        conversationId: decodeURIComponent(convLabelsMatch[1]!),
        labels: Array.isArray(body.labels) ? body.labels : [],
        actorUserId: session.user.id,
      });
      return sendJson(res, resLabels.success ? 200 : 400, resLabels);
    }

    const convReadMatch = path.match(/^\/api\/v1\/crm\/inbox\/([^/]+)\/read$/);
    if (method === "POST" && convReadMatch) {
      requirePermission(session.user, "inbox.read");
      const ok = await markConversationRead(decodeURIComponent(convReadMatch[1]!));
      return sendJson(res, ok ? 200 : 404, { ok });
    }

    if (method === "GET" && path === "/api/v1/crm/x1-sales") {
      requirePermission(session.user, "dashboard.read");
      const { sales } = await listarVendasX1();
      return sendJson(res, 200, { sales, metrics: computeX1Metrics(sales) });
    }

    if (method === "GET" && path === "/api/v1/crm/kb") {
      requirePermission(session.user, "kb.read");
      const articles = await listKbArticles();
      return sendJson(res, 200, { articles });
    }

    if (method === "POST" && path === "/api/v1/crm/kb") {
      requirePermission(session.user, "kb.manage");
      const body = parseJsonBody<{
        id?: string;
        slug: string;
        category: CrmKbCategory;
        title: string;
        keywords: string[];
        contentMd: string;
        isApproved?: boolean;
      }>(await readRawBody(req));
      const article = await upsertKbArticle(
        { ...body, isApproved: body.isApproved ?? true },
        session.user.id,
      );
      return sendJson(res, 200, { article });
    }

    if (method === "GET" && path === "/api/v1/crm/templates") {
      requirePermission(session.user, "templates.read");
      const store = await loadCrmStore();
      return sendJson(res, 200, { templates: store.templates });
    }

    if (method === "POST" && path === "/api/v1/crm/templates") {
      requirePermission(session.user, "templates.manage");
      const body = parseJsonBody<{
        id?: string;
        name: string;
        category: CrmTemplate["category"];
        metaTemplateName?: string | null;
        bodyText: string;
        variables?: string[];
        isActive?: boolean;
      }>(await readRawBody(req));
      const result = await createOrUpdateRemarketingTemplate(body, session.user.id);
      return sendJson(res, result.success ? 200 : 400, result);
    }

    if (method === "GET" && path === "/api/v1/crm/automations") {
      requirePermission(session.user, "automations.read");
      const [store, analytics] = await Promise.all([loadCrmStore(), getRecoveryAnalytics()]);
      return sendJson(res, 200, {
        automations: store.automations,
        runs: store.automationRuns.slice(0, 200),
        templates: store.templates,
        analytics,
      });
    }

    if (method === "POST" && path === "/api/v1/crm/automations") {
      requirePermission(session.user, "automations.manage");
      const body = parseJsonBody<Parameters<typeof createAutomation>[0]>(await readRawBody(req));
      const auto = await createAutomation(body, session.user.id);
      return sendJson(res, 201, { automation: auto });
    }

    if (method === "POST" && path === "/api/v1/crm/automations/run-tick") {
      requirePermission(session.user, "automations.manage");
      const abandoned = await detectAbandonedLeads();
      const execution = await executeDueAutomationRuns();
      const analytics = await getRecoveryAnalytics();
      return sendJson(res, 200, { abandoned, execution, analytics });
    }

    const autoToggleMatch = path.match(/^\/api\/v1\/crm\/automations\/([^/]+)\/toggle$/);
    if (method === "POST" && autoToggleMatch) {
      requirePermission(session.user, "automations.manage");
      const body = parseJsonBody<{ isActive?: boolean }>(await readRawBody(req));
      const auto = await toggleAutomation(
        decodeURIComponent(autoToggleMatch[1]!),
        Boolean(body.isActive),
        session.user.id,
      );
      if (!auto) return sendJson(res, 404, { error: "Automação não encontrada." });
      return sendJson(res, 200, { automation: auto });
    }

    if (method === "GET" && path === "/api/v1/crm/audit") {
      requirePermission(session.user, "audit.read");
      const store = await loadCrmStore();
      return sendJson(res, 200, {
        auditLogs: store.auditLogs.slice(0, 300),
        suppressionList: store.suppressionList,
        integrations: store.integrations,
        users: store.users.map(({ passwordHash: _p, ...u }) => u),
      });
    }

    if (method === "POST" && path === "/api/v1/crm/users") {
      requirePermission(session.user, "users.manage");
      const body = parseJsonBody<{
        email: string;
        name: string;
        password: string;
        role: CrmRole;
        teamId?: string | null;
      }>(await readRawBody(req));
      const resUser = await createCrmUser(body, session.user.id);
      return sendJson(res, resUser.success ? 201 : 400, resUser);
    }

    return sendJson(res, 404, { error: "Rota CRM não encontrada." });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro interno";
    if (message === "CRM_UNAUTHORIZED") {
      return sendJson(res, 401, { error: "Sessão inválida ou expirada." });
    }
    if (message === "CRM_CSRF_INVALID") {
      return sendJson(res, 403, { error: "Token CSRF inválido." });
    }
    if (message.startsWith("CRM_FORBIDDEN:")) {
      return sendJson(res, 403, { error: `Permissão negada (${message.split(":")[1]}).` });
    }
    if (message === "PAYLOAD_TOO_LARGE") {
      return sendJson(res, 413, { error: "Payload excede o limite de 1 MB." });
    }
    return sendJson(res, 500, { error: "Erro interno no servidor CRM." });
  }
}

function loadLocalEnvForServer() {
  if (process.env.NODE_ENV === "production") return;
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["'](.*)["']$/, "$1");
    if (key && val && !process.env[key]) process.env[key] = val;
  }
}

export function startCrmHttpServer(port = Number(process.env.CRM_API_PORT || 8083)) {
  loadLocalEnvForServer();
  const host = process.env.CRM_API_HOST || "127.0.0.1";
  const server = createServer((req, res) => {
    void handleCrmHttpRequest(req, res);
  });
  server.listen(port, host, () => {
    console.log(`[CRM API] Meu Atestado CRM Backend rodando em http://${host}:${port}`);
  });
  return server;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("crm/server/http-server.ts")) {
  startCrmHttpServer();
}
