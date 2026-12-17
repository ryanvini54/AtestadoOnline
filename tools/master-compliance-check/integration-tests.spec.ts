import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, describe, it } from "node:test";
import { getCrmAnalytics } from "../../crm/server/analytics.ts";
import { handleCrmHttpRequest } from "../../crm/server/http-server.ts";
import { createInitialCrmStore, resetCrmStoreForTests } from "../../crm/server/store.ts";
import {
  handleCpfValidationRequest,
  resetCpfRateLimitForTests,
} from "../../src/lib/cpf-validation.ts";
import { signIntegrationWebhook } from "../../src/lib/integration-events.ts";
import { sanitizeAdvertisingPayload, trackMetaEvent } from "../../src/lib/tracking-events.ts";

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
        resolve();
      },
    } as unknown as ServerResponse;

    void handleCrmHttpRequest(req, res).then(() => resolve());
  });

  const text = Buffer.concat(chunks).toString("utf8");
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  return { status: statusCode, json };
}

describe("Master Compliance Verification Suite", () => {
  after(() => {
    resetCrmStoreForTests(null);
    resetCpfRateLimitForTests();
  });

  it("REQ-01: keeps public website CSS untouched except fake popup removal", async () => {
    const rootCssDiff = execSync("git diff -- src/styles.css", { encoding: "utf8" }).trim();
    assert.equal(rootCssDiff, "");
    const addedInFunnel = execSync("git diff -- src/styles/funnel.css", { encoding: "utf8" })
      .split(/\r?\n/)
      .filter((l) => l.startsWith("+") && !l.startsWith("+++"));
    assert.equal(addedInFunnel.length, 0);
  });

  it("REQ-02: guarantees zero fake social-proof popup files, CSS, or usages remain", async () => {
    const root = process.cwd();
    assert.equal(existsSync(join(root, "src/components/SalesPopup.tsx")), false);
    const funnelRoute = await readFile(join(root, "src/routes/solicitar-atestado.index.tsx"), "utf8");
    const funnelCss = await readFile(join(root, "src/styles/funnel.css"), "utf8");
    assert.equal(funnelRoute.includes("SalesPopup"), false);
    assert.equal(funnelCss.includes("sales-popup"), false);
  });

  it("REQ-03: verifies required Core, Admin, Verification, and CRM modules/routes exist", () => {
    const root = process.cwd();
    const required = [
      "src/routes/api.health.ts",
      "src/routes/api.v1.cpf.validate.ts",
      "src/routes/api.v1.verifications.$token.ts",
      "src/routes/validar.index.tsx",
      "src/components/AdminIntegrationsHealth.tsx",
      "src/lib/integration-events.ts",
      "src/lib/cpf-validation.ts",
      "crm/server/http-server.ts",
      "crm/server/analytics.ts",
      "crm/src/App.tsx",
      "crm/src/crm.css",
    ];
    for (const rel of required) {
      assert.ok(existsSync(join(root, rel)), `Arquivo obrigatório ausente: ${rel}`);
    }
  });

  it("REQ-04: reconciles CRM analytics solely from real records (starts at 0 when empty)", async () => {
    resetCrmStoreForTests(createInitialCrmStore());
    const emptyAnalytics = await getCrmAnalytics({ range: "monthly" });
    assert.equal(emptyAnalytics.uniqueLeads, 0);
    assert.equal(emptyAnalytics.newLeads, 0);
    assert.equal(emptyAnalytics.confirmedPayments, 0);
    assert.equal(emptyAnalytics.conversionRatePct, 0);
  });

  it("REQ-06 & REQ-07: ingests Core webhook signed with X-MA-* headers, updates funnel step & reconciles analytics", async () => {
    resetCrmStoreForTests(createInitialCrmStore());
    const secret = "dev-core-crm-webhook-secret-32bytes";
    const ts = Math.floor(Date.now() / 1000);

    const stepBody = JSON.stringify({
      event_id: "evt_master_step_8",
      event_type: "form.step_completed",
      occurred_at: new Date().toISOString(),
      source: "meuatestado_core",
      lead_ref: {
        name: "Paciente Master",
        phone_e164: "+5511998765432",
        email: "master@exemplo.com",
      },
      request_ref: "req_master_1",
      metadata: { step: 8, step_label: "Prévia", days_requested: 2 },
      processing_status: "pending",
    });

    const ingestStep = await invokeCrmHttp({
      method: "POST",
      url: "/api/v1/crm/events/ingest",
      headers: {
        "content-type": "application/json",
        "x-ma-timestamp": String(ts),
        "x-ma-signature": signIntegrationWebhook(stepBody, ts, secret),
      },
      body: JSON.parse(stepBody),
    });
    assert.equal(ingestStep.status, 200);
    assert.equal(ingestStep.json.ok, true);

    // Clinical payload MUST be rejected (422)
    const clinicalBody = JSON.stringify({
      event_id: "evt_master_clinical",
      event_type: "form.step_completed",
      occurred_at: new Date().toISOString(),
      source: "meuatestado_core",
      lead_ref: { phone_e164: "+5511998765432" },
      metadata: { cid: "J00" },
      processing_status: "pending",
    });
    const clinicalRes = await invokeCrmHttp({
      method: "POST",
      url: "/api/v1/crm/events/ingest",
      headers: {
        "content-type": "application/json",
        "x-ma-timestamp": String(ts),
        "x-ma-signature": signIntegrationWebhook(clinicalBody, ts, secret),
      },
      body: JSON.parse(clinicalBody),
    });
    assert.equal(clinicalRes.status, 422);

    const analytics = await getCrmAnalytics({ range: "monthly" });
    assert.equal(analytics.uniqueLeads, 1);
    assert.equal(analytics.formCompletions, 1);
  });

  it("REQ-09: exposes unified WhatsApp Cloud health without tokens", async () => {
    resetCrmStoreForTests(createInitialCrmStore());
    const unauth = await invokeCrmHttp({
      method: "GET",
      url: "/api/v1/crm/integrations/health",
    });
    assert.equal(unauth.status, 401);

    const ok = await invokeCrmHttp({
      method: "GET",
      url: "/api/v1/crm/integrations/health",
      headers: { authorization: "Bearer dev_internal_api_token_meuatestado_2026_ok" },
    });
    assert.equal(ok.status, 200);
    assert.ok(ok.json.whatsappCloud);
    assert.equal(JSON.stringify(ok.json).includes("accessTokenSecret"), false);
  });

  it("REQ-10: strips clinical & PII fields from advertising payloads and deduplicates with eventID", () => {
    const clean = sanitizeAdvertisingPayload({
      value: 29.9,
      currency: "BRL",
      transaction_id: "ord_123",
      cid: "J00",
      cpf: "123.456.789-00",
      doenca: "Resfriado",
      email: "a@b.com",
    });
    assert.equal("cid" in clean, false);
    assert.equal("cpf" in clean, false);
    assert.equal("doenca" in clean, false);
    assert.equal("email" in clean, false);
    assert.equal(clean.value, 29.9);

    const prevWin = Object.getOwnPropertyDescriptor(globalThis, "window");
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const calls: unknown[][] = [];
    try {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: {
          getItem: (k: string) =>
            k === "meuatestado:analytics-consent:v1"
              ? JSON.stringify({ choice: "granted", expiresAt: Date.now() + 60_000 })
              : null,
          setItem: () => {},
          removeItem: () => {},
        },
      });
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
          location: { pathname: "/solicitar-atestado", protocol: "https:", search: "" },
          fbq: (...args: unknown[]) => calls.push(args),
        },
      });
      trackMetaEvent("Purchase", {
        value: 19.9,
        currency: "BRL",
        transaction_id: "tx_dedup_1",
        cid: "M54.5",
      });
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0]?.[3], { eventID: "Purchase:tx_dedup_1" });
      assert.equal("cid" in (calls[0]?.[2] as Record<string, unknown>), false);
    } finally {
      if (prevWin) Object.defineProperty(globalThis, "window", prevWin);
      if (prevStorage) Object.defineProperty(globalThis, "localStorage", prevStorage);
    }
  });

  it("REQ-11: validates CPF mathematically on server endpoint, rejects repeated digits, and rate limits abuse", async () => {
    resetCpfRateLimitForTests();
    const okRes = await handleCpfValidationRequest(
      new Request("http://localhost/api/v1/cpf/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cpf: "52998224725" }),
      }),
      "203.0.113.1",
    );
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { valid: boolean; masked: string; provesOwnership: boolean };
    assert.equal(okJson.valid, true);
    assert.equal(okJson.masked, "***.982.247-**");
    assert.equal(okJson.provesOwnership, false);

    const repeatedRes = await handleCpfValidationRequest(
      new Request("http://localhost/api/v1/cpf/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cpf: "111.111.111-11" }),
      }),
      "203.0.113.1",
    );
    assert.equal(repeatedRes.status, 422);

    // Trigger rate limit (limit is 25 per 5 min)
    for (let i = 0; i < 24; i++) {
      await handleCpfValidationRequest(
        new Request("http://localhost/api/v1/cpf/validate", {
          method: "POST",
          body: JSON.stringify({ cpf: "52998224725" }),
        }),
        "203.0.113.1",
      );
    }
    const throttled = await handleCpfValidationRequest(
      new Request("http://localhost/api/v1/cpf/validate", {
        method: "POST",
        body: JSON.stringify({ cpf: "52998224725" }),
      }),
      "203.0.113.1",
    );
    assert.equal(throttled.status, 429);
  });

  it("REQ-13: verifies CRM futuristic dark navy/blue/violet design tokens, reduced-motion, 3-col WA, and lean 6-item essential navigation", async () => {
    const root = process.cwd();
    const css = await readFile(join(root, "crm/src/crm.css"), "utf8");
    const app = await readFile(join(root, "crm/src/App.tsx"), "utf8");
    assert.ok(css.includes("#8b5cf6") && css.includes("#3b82f6") && css.includes("nx-wa-grid"));
    assert.ok(css.includes("prefers-reduced-motion: reduce"));
    for (const navLabel of [
      "Visão Geral",
      "Leads",
      "WhatsApp",
      "Remarketing",
      "Integrações",
      "Configurações",
    ]) {
      assert.ok(app.includes(`label: "${navLabel}"`), `Nav item ausente: ${navLabel}`);
    }
    assert.ok(app.includes("Pipeline") && app.includes("Scripts X1") && app.includes("Atendimento"));
  });
});
