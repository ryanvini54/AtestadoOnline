import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readEnv } from "./env.ts";
import { getFeatureFlags } from "./feature-flags.ts";
import { getRedis, REDIS_KEYS } from "./redis.ts";

export type CanonicalEventType =
  | "lead.created"
  | "lead.consent.updated"
  | "form.started"
  | "form.step_completed"
  | "form.abandoned"
  | "checkout.started"
  | "payment.pending"
  | "payment.confirmed"
  | "request.completed"
  | "conversation.received"
  | "conversation.assigned"
  | "message.sent"
  | "message.delivered"
  | "message.failed"
  | "lead.converted"
  | "lead.unsubscribed"
  | "document.issued"
  | "document.revoked"
  | "document.verified";

export type CanonicalEventEnvelope = {
  event_id: string;
  event_type: CanonicalEventType;
  occurred_at: string;
  source: "meuatestado_core" | "meuatestado_crm" | "whatsapp_cloud";
  lead_ref: {
    lead_id?: string | null;
    phone_e164?: string | null;
    email?: string | null;
    name?: string | null;
  };
  request_ref?: string | null;
  metadata: Record<string, string | number | boolean | null | undefined>;
  processing_status: "pending" | "delivered" | "failed" | "processed";
  retry_count?: number;
  last_error?: string | null;
  last_attempt_at?: string | null;
};

export const FORBIDDEN_CLINICAL_KEYS = [
  "cid",
  "cidcode",
  "cid_code",
  "doenca",
  "disease",
  "diagnostico",
  "diagnosis",
  "cpf",
  "cpfdigits",
  "cpf_digits",
  "datanascimento",
  "birthdate",
  "birth_date",
  "pdf",
  "medico",
  "crm",
] as const;

const FORBIDDEN_SET = new Set<string>(FORBIDDEN_CLINICAL_KEYS);

export function containsClinicalData(payload: unknown, depth = 0): string | null {
  if (depth > 8 || payload === null || typeof payload !== "object") return null;
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const found = containsClinicalData(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (FORBIDDEN_SET.has(key.toLowerCase())) return key;
    const nested = containsClinicalData(value, depth + 1);
    if (nested) return nested;
  }
  return null;
}

export function scrubClinicalMetadata(
  obj: Record<string, string | number | boolean | null | undefined>,
): Record<string, string | number | boolean | null | undefined> {
  const out: Record<string, string | number | boolean | null | undefined> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (!FORBIDDEN_SET.has(key.toLowerCase())) {
      out[key] = val;
    }
  }
  return out;
}

export function signIntegrationWebhook(
  rawBody: string,
  timestampSec: number,
  secret: string,
): string {
  const hex = createHmac("sha256", secret).update(`${timestampSec}.${rawBody}`).digest("hex");
  return `sha256=${hex}`;
}

export function verifyIntegrationWebhook(
  rawBody: string,
  signatureHeader: string | null,
  timestampHeader: string | null,
  secret: string | undefined,
  nowMs = Date.now(),
): boolean {
  if (!secret || Buffer.byteLength(secret, "utf8") < 16 || !signatureHeader || !timestampHeader) {
    return false;
  }
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts) || Math.abs(Math.floor(nowMs / 1000) - ts) > 300) {
    return false;
  }
  const expected = signIntegrationWebhook(rawBody, ts, secret);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function normalizeBrPhoneE164(raw?: string | null): string | null {
  const digits = (raw || "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  if (digits.startsWith("55") && digits.length >= 12) return `+${digits}`;
  if (digits.length === 10 || digits.length === 11) return `+55${digits}`;
  return `+${digits}`;
}

const g = globalThis as typeof globalThis & {
  __meuatestadoOutbox?: CanonicalEventEnvelope[];
};
const MAX_OUTBOX = 500;

async function persistOutboxList(list: CanonicalEventEnvelope[]) {
  if (list.length > MAX_OUTBOX) list.length = MAX_OUTBOX;
  g.__meuatestadoOutbox = list;
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.outboxEvents, list);
    } catch {
      /* outbox Redis best-effort */
    }
  }
}

async function deliverEnvelopeToCrm(
  envelope: CanonicalEventEnvelope,
  webhookUrl: string,
  webhookSecret: string,
): Promise<boolean> {
  const rawBody = JSON.stringify(envelope);
  let lastErr: string | null = null;

  for (let attempt = 1; attempt <= 3; attempt++) {
    envelope.retry_count = (envelope.retry_count ?? 0) + (attempt > 1 ? 1 : 0);
    envelope.last_attempt_at = new Date().toISOString();
    try {
      const ts = Math.floor(Date.now() / 1000);
      const sig = signIntegrationWebhook(rawBody, ts, webhookSecret);
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-MA-Event-Id": envelope.event_id,
          "X-MA-Timestamp": String(ts),
          "X-MA-Signature": sig,
        },
        body: rawBody,
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        envelope.processing_status = "delivered";
        envelope.last_error = null;
        return true;
      }
      lastErr = `HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 429) {
        break;
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : "Erro de rede ao entregar evento CRM";
    }
  }

  envelope.processing_status = "failed";
  envelope.last_error = lastErr;
  return false;
}

export async function listarOutboxEventos(limit = 100): Promise<CanonicalEventEnvelope[]> {
  if (g.__meuatestadoOutbox && g.__meuatestadoOutbox.length > 0) {
    return g.__meuatestadoOutbox.slice(0, limit);
  }
  const redis = getRedis();
  if (redis) {
    try {
      const remote = (await redis.get<CanonicalEventEnvelope[]>(REDIS_KEYS.outboxEvents)) ?? [];
      if (Array.isArray(remote)) {
        g.__meuatestadoOutbox = remote;
        return remote.slice(0, limit);
      }
    } catch {
      /* ignore */
    }
  }
  return [];
}

export async function obterSaudeOutboxCore() {
  const flags = getFeatureFlags();
  const webhookUrl = readEnv("CORE_CRM_WEBHOOK_URL");
  const webhookSecret = readEnv("CORE_CRM_WEBHOOK_SECRET");
  const events = await listarOutboxEventos(MAX_OUTBOX);

  const deliveredCount = events.filter((e) => e.processing_status === "delivered" || e.processing_status === "processed").length;
  const failedCount = events.filter((e) => e.processing_status === "failed").length;
  const pendingCount = events.filter((e) => e.processing_status === "pending").length;
  const lastDelivered = events.find((e) => e.processing_status === "delivered" || e.processing_status === "processed");
  const lastFailed = events.find((e) => e.processing_status === "failed");

  return {
    enabled: Boolean(flags.FF_CRM_EVENTS),
    targetConfigured: Boolean(webhookUrl && webhookSecret && webhookSecret.length >= 16),
    totalEvents: events.length,
    deliveredCount,
    pendingCount,
    failedCount,
    lastSuccessAt: lastDelivered?.last_attempt_at ?? lastDelivered?.occurred_at ?? null,
    lastError: lastFailed?.last_error ?? null,
    recentFailed: events.filter((e) => e.processing_status === "failed").slice(0, 10),
  };
}

export async function reprocessarEventosFalhos(): Promise<{
  attempted: number;
  delivered: number;
  stillFailed: number;
}> {
  const flags = getFeatureFlags();
  const webhookUrl = readEnv("CORE_CRM_WEBHOOK_URL");
  const webhookSecret = readEnv("CORE_CRM_WEBHOOK_SECRET");
  if (!flags.FF_CRM_EVENTS || !webhookUrl || !webhookSecret) {
    return { attempted: 0, delivered: 0, stillFailed: 0 };
  }
  const events = await listarOutboxEventos(MAX_OUTBOX);
  let attempted = 0;
  let delivered = 0;
  let stillFailed = 0;

  for (const ev of events) {
    if (ev.processing_status !== "failed" && ev.processing_status !== "pending") continue;
    attempted += 1;
    ev.retry_count = (ev.retry_count ?? 0) + 1;
    const ok = await deliverEnvelopeToCrm(ev, webhookUrl, webhookSecret);
    if (ok) delivered += 1;
    else stillFailed += 1;
  }

  if (attempted > 0) {
    await persistOutboxList(events);
  }
  return { attempted, delivered, stillFailed };
}

export async function emitirEventoCore(input: {
  event_type: CanonicalEventType;
  lead_ref?: CanonicalEventEnvelope["lead_ref"];
  request_ref?: string | null;
  metadata?: Record<string, string | number | boolean | null | undefined>;
}): Promise<CanonicalEventEnvelope> {
  const rawMeta = input.metadata ?? {};
  const clinicalKey = containsClinicalData(rawMeta);
  if (clinicalKey) {
    throw new Error(`CLINICAL_DATA_FORBIDDEN_IN_EVENT:${clinicalKey}`);
  }

  const envelope: CanonicalEventEnvelope = {
    event_id: `evt_${randomBytes(10).toString("hex")}`,
    event_type: input.event_type,
    occurred_at: new Date().toISOString(),
    source: "meuatestado_core",
    lead_ref: {
      lead_id: input.lead_ref?.lead_id ?? null,
      phone_e164: normalizeBrPhoneE164(input.lead_ref?.phone_e164),
      email: input.lead_ref?.email?.trim().toLowerCase() || null,
      name: input.lead_ref?.name?.trim() || null,
    },
    request_ref: input.request_ref ?? null,
    metadata: scrubClinicalMetadata(rawMeta),
    processing_status: "pending",
    retry_count: 0,
    last_error: null,
    last_attempt_at: null,
  };

  const flags = getFeatureFlags();
  const webhookUrl = readEnv("CORE_CRM_WEBHOOK_URL");
  const webhookSecret = readEnv("CORE_CRM_WEBHOOK_SECRET");

  if (flags.FF_CRM_EVENTS && webhookUrl && webhookSecret) {
    await deliverEnvelopeToCrm(envelope, webhookUrl, webhookSecret);
  }

  const current = await listarOutboxEventos(MAX_OUTBOX);
  await persistOutboxList([envelope, ...current]);
  return envelope;
}
