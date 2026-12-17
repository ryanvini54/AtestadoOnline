import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, describe, it } from "node:test";
import {
  createAutomation,
  createOrUpdateRemarketingTemplate,
  detectAbandonedLeads,
  executeDueAutomationRuns,
  getRecoveryAnalytics,
  scheduleAutomationsForLeadEvent,
  validateRemarketingTemplate,
} from "../crm/server/automation-engine.ts";
import { createCrmUser } from "../crm/server/auth.ts";
import { handleCrmHttpRequest } from "../crm/server/http-server.ts";
import { createOrDeduplicateLead, processVerifiedEvent } from "../crm/server/leads.ts";
import { eraseOrAnonymizeLeadData, exportLeadData } from "../crm/server/lgpd.ts";
import { createInitialCrmStore, loadCrmStore, resetCrmStoreForTests, saveCrmStore } from "../crm/server/store.ts";

async function invokeCrmHttp(opts: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}) {
  const stream = new PassThrough();
  const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : "";
  const req = Object.assign(stream, {
    method: opts.method,
    url: opts.url,
    headers: { host: "127.0.0.1:8083", ...(opts.headers || {}) },
    socket: { remoteAddress: "127.0.0.1" },
  }) as unknown as IncomingMessage;
  if (rawBody) stream.end(Buffer.from(rawBody, "utf8"));
  else stream.end();

  const resHeaders = new Map<string, string | string[]>();
  const chunks: Buffer[] = [];
  let statusCode = 200;
  let resolved = false;

  await new Promise<void>((resolve) => {
    const res = {
      get statusCode() {
        return statusCode;
      },
      set statusCode(code: number) {
        statusCode = code;
      },
      setHeader(name: string, value: string | string[]) {
        resHeaders.set(name.toLowerCase(), value);
      },
      getHeader(name: string) {
        return resHeaders.get(name.toLowerCase());
      },
      end(data?: string | Buffer) {
        if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8"));
        if (!resolved) {
          resolved = true;
          resolve();
        }
      },
    } as unknown as ServerResponse;

    void handleCrmHttpRequest(req, res).then(() => {
      if (!resolved) {
        resolved = true;
        resolve();
      }
    });
  });

  const text = Buffer.concat(chunks).toString("utf8");
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  return { status: statusCode, headers: resHeaders, text, json };
}

describe("Phases 10-13: Remarketing, LGPD DSAR, HTTP RBAC & Rule 1.1 Verification", () => {
  after(() => {
    resetCrmStoreForTests(null);
  });

  it("validates remarketing templates against clinical terms and missing opt-out", () => {
    const clinical = validateRemarketingTemplate({
      name: "bad_cid",
      category: "remarketing",
      bodyText: "Olá, conclua seu atestado para CID J00 hoje mesmo! Responda PARAR.",
    });
    assert.equal(clinical.valid, false);

    const noOptOut = validateRemarketingTemplate({
      name: "bad_no_optout",
      category: "remarketing",
      bodyText: "Olá, você deixou seu cadastro pendente no Meu Atestado.",
    });
    assert.equal(noOptOut.valid, false);

    const valid = validateRemarketingTemplate({
      name: "good_discreet",
      category: "remarketing",
      bodyText: "Olá, você iniciou um atendimento no Meu Atestado. Caso precise continuar, responda aqui. Para cancelar avisos, responda PARAR.",
    });
    assert.equal(valid.valid, true);
  });

  it("detects abandonment only past inactivity window and excludes completed/paid/opted-out/no-permission leads", async () => {
    const store = createInitialCrmStore();
    resetCrmStoreForTests(store);

    const nowMs = Date.now();
    const oldIso = new Date(nowMs - 60 * 60_000).toISOString();
    const recentIso = new Date(nowMs - 5 * 60_000).toISOString();

    const { lead: eligibleLead } = await createOrDeduplicateLead({
      name: "Carlos Elegivel",
      whatsapp: "11988887777",
      communicationPermission: true,
    });
    const { lead: completedLead } = await createOrDeduplicateLead({
      name: "Ana Concluida",
      whatsapp: "11988886666",
      communicationPermission: true,
    });
    const { lead: paidLead } = await createOrDeduplicateLead({
      name: "Bruno Pago",
      whatsapp: "11988885555",
      communicationPermission: true,
    });
    const { lead: noPermLead } = await createOrDeduplicateLead({
      name: "Sem Permissao",
      whatsapp: "11988884444",
      communicationPermission: false,
    });
    const { lead: recentLead } = await createOrDeduplicateLead({
      name: "Recente Ativo",
      whatsapp: "11988883333",
      communicationPermission: true,
    });

    const cur = await loadCrmStore();
    for (const l of cur.leads) {
      if (l.id === recentLead.id) {
        l.lastInteractionAt = recentIso;
      } else {
        l.lastInteractionAt = oldIso;
      }
      cur.leadEvents.push({
        id: `lev_start_${l.id}`,
        eventId: `start_${l.id}`,
        leadId: l.id,
        eventType: "form.started",
        source: "core",
        metadata: {},
        processingStatus: "processed",
        occurredAt: oldIso,
        createdAt: oldIso,
      });
    }
    cur.leadRequestRefs.push(
      {
        id: "ref_comp",
        leadId: completedLead.id,
        coreRequestRef: "req_comp",
        requestStatusSummary: "concluido",
        paymentStatusSummary: "pending",
        daysRequested: 2,
        amountCents: 2990,
        lastSyncedAt: oldIso,
      },
      {
        id: "ref_paid",
        leadId: paidLead.id,
        coreRequestRef: "req_paid",
        requestStatusSummary: "emitindo",
        paymentStatusSummary: "paid",
        daysRequested: 1,
        amountCents: 1990,
        lastSyncedAt: oldIso,
      },
    );
    await saveCrmStore(cur);

    await createAutomation(
      {
        name: "Recuperacao 30min",
        description: "Followup discreto apos abandono",
        triggerEvent: "form.abandoned",
        waitMinutes: 0,
        actions: [{ type: "send_whatsapp_template", templateName: "retomada_atendimento_discreto" }],
        maxRunsPerLead: 1,
        cooldownHours: 24,
      },
      "usr_dev_super_admin",
    );

    const detected = await detectAbandonedLeads({ formInactivityMinutes: 30, nowMs });
    assert.ok(detected.abandonedLeadIds.includes(eligibleLead.id));
    assert.ok(!detected.abandonedLeadIds.includes(completedLead.id));
    assert.ok(!detected.abandonedLeadIds.includes(paidLead.id));
    assert.ok(!detected.abandonedLeadIds.includes(recentLead.id));

    // Also schedule explicitly for completed/paid/noPerm to verify stop/skip gates
    await scheduleAutomationsForLeadEvent({
      eventType: "form.abandoned",
      leadId: completedLead.id,
      triggerEventId: "t_comp",
      nowMs,
    });
    await scheduleAutomationsForLeadEvent({
      eventType: "form.abandoned",
      leadId: noPermLead.id,
      triggerEventId: "t_noperm",
      nowMs,
    });

    // Duplicate frequency limit check on eligibleLead
    const dup = await scheduleAutomationsForLeadEvent({
      eventType: "form.abandoned",
      leadId: eligibleLead.id,
      triggerEventId: "t_dup",
      nowMs: nowMs + 1000,
    });
    assert.equal(dup.scheduled.length, 0);

    const exec = await executeDueAutomationRuns({ nowMs: nowMs + 60_000 });
    assert.equal(exec.executed, 1);

    // Sending message alone MUST NOT count as conversion
    const analyticsBefore = await getRecoveryAnalytics();
    assert.equal(analyticsBefore.messagesSent, 1);
    assert.equal(analyticsBefore.completedRequests, 0);
    assert.equal(analyticsBefore.conversionAttributedToRemarketingPct, 0);

    // Verified payment.confirmed after send attributes conversion
    await processVerifiedEvent({
      event_id: "pay_after_remkt_1",
      event_type: "payment.confirmed",
      source: "meuatestado_core",
      occurred_at: new Date(nowMs + 120_000).toISOString(),
      lead_ref: {
        lead_id: eligibleLead.id,
        phone_e164: eligibleLead.whatsappE164,
      },
      request_ref: "req_elig_1",
      metadata: {
        payment_status: "paid",
      },
      processing_status: "pending",
    });

    const analyticsAfter = await getRecoveryAnalytics();
    assert.equal(analyticsAfter.completedRequests, 1);
    assert.equal(analyticsAfter.conversionAttributedToRemarketingPct, 100);
  });

  it("supports LGPD DSAR export and anonymization with permanent suppression", async () => {
    const store = createInitialCrmStore();
    resetCrmStoreForTests(store);

    const { lead } = await createOrDeduplicateLead({
      name: "Titular LGPD",
      whatsapp: "11977776666",
      email: "titular@exemplo.com",
      communicationPermission: true,
    });

    const exported = await exportLeadData(lead.id, "usr_dev_super_admin");
    assert.ok(exported);
    assert.equal(exported.lead.email, "titular@exemplo.com");

    const anon = await eraseOrAnonymizeLeadData(lead.id, "usr_dev_super_admin");
    assert.equal(anon?.anonymized, true);

    const afterStore = await loadCrmStore();
    const updatedLead = afterStore.leads.find((l) => l.id === lead.id)!;
    assert.equal(updatedLead.whatsappE164, null);
    assert.equal(updatedLead.email, null);
    assert.equal(updatedLead.communicationPermission, false);
    assert.equal(updatedLead.customerStatus, "unsubscribed");
    assert.ok(afterStore.suppressionList.some((s) => s.reason === "lgpd_erasure"));

    // Template rejection check via createOrUpdateRemarketingTemplate
    const badTpl = await createOrUpdateRemarketingTemplate(
      {
        name: "bad_promise",
        category: "marketing",
        bodyText: "Emissão garantida do seu atestado agora mesmo! Responda SAIR.",
      },
      "usr_dev_super_admin",
    );
    assert.equal(badTpl.success, false);
  });

  it("enforces HTTP authentication, RBAC, CSRF, and never leaks passwordHash", async () => {
    const store = createInitialCrmStore();
    resetCrmStoreForTests(store);

    const createdAuditor = await createCrmUser(
      {
        email: "auditor@crm.meuatestado.local",
        name: "Auditor",
        password: "AuditorPassword2026!",
        role: "auditor",
      },
      "usr_dev_super_admin",
    );
    assert.equal(createdAuditor.success, true);

    // Unauthenticated -> 401
    const unauth = await invokeCrmHttp({ method: "GET", url: "/api/v1/crm/leads" });
    assert.equal(unauth.status, 401);

    // Login as auditor -> must get cookie, CSRF token, and no passwordHash
    const loginRes = await invokeCrmHttp({
      method: "POST",
      url: "/api/v1/crm/auth/login",
      headers: { "content-type": "application/json" },
      body: {
        email: "auditor@crm.meuatestado.local",
        password: "AuditorPassword2026!",
      },
    });
    assert.equal(loginRes.status, 200);
    const rawCookie = loginRes.headers.get("set-cookie");
    const setCookie = Array.isArray(rawCookie) ? rawCookie[0] || "" : rawCookie || "";
    assert.ok(setCookie.includes("crm_session="));
    assert.ok(setCookie.includes("HttpOnly"));
    const cookieVal = setCookie.split(";")[0]!;
    const loginJson = loginRes.json as {
      csrfToken: string;
      user: Record<string, unknown>;
    };
    assert.equal("passwordHash" in loginJson.user, false);

    // Missing CSRF header on mutation -> 403
    const noCsrf = await invokeCrmHttp({
      method: "POST",
      url: "/api/v1/crm/leads",
      headers: { "content-type": "application/json", cookie: cookieVal },
      body: { name: "Teste" },
    });
    assert.equal(noCsrf.status, 403);

    // Auditor trying to write leads with valid CSRF -> 403 Permissão negada
    const forbidden = await invokeCrmHttp({
      method: "POST",
      url: "/api/v1/crm/leads",
      headers: {
        "content-type": "application/json",
        cookie: cookieVal,
        "x-crm-csrf": loginJson.csrfToken,
      },
      body: { name: "Teste" },
    });
    assert.equal(forbidden.status, 403);
  });

  it("keeps SQL up/down migrations balanced and preserves public website CSS untouched (Rule 1.1)", async () => {
    const upSql = await readFile(
      join(process.cwd(), "migrations", "0001_initial_schema.up.sql"),
      "utf8",
    );
    const downSql = await readFile(
      join(process.cwd(), "migrations", "0001_initial_schema.down.sql"),
      "utf8",
    );
    const upTables = Array.from(
      upSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z0-9_]+)/gi),
    ).map((m) => m[1]!.toLowerCase());
    assert.ok(upTables.length >= 20);
    for (const tbl of upTables) {
      assert.ok(
        downSql.toLowerCase().includes(tbl),
        `Tabela ${tbl} ausente em 0001_initial_schema.down.sql`,
      );
    }

    const rootCssDiff = execSync("git diff -- src/styles.css", {
      encoding: "utf8",
    }).trim();
    assert.equal(rootCssDiff, "");

    const funnelCssAddDiff = execSync("git diff -- src/styles/funnel.css", {
      encoding: "utf8",
    })
      .split(/\r?\n/)
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"));
    assert.equal(funnelCssAddDiff.length, 0);

    const funnelCss = await readFile(
      join(process.cwd(), "src", "styles", "funnel.css"),
      "utf8",
    );
    assert.equal(funnelCss.includes("sales-popup"), false);
  });
});
