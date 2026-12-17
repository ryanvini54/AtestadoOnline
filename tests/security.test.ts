import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, test } from "node:test";
import {
  adminAuthConfigured,
  criarSessaoAdmin,
  isRetainedAnalyticsEvent,
  validarSessaoAdmin,
  verificarSenhaAdmin,
} from "../src/lib/admin-store.ts";
import {
  getAnalyticsSessionId,
  hasAnalyticsConsent,
  shouldTrackAnalyticsPath,
  setAnalyticsConsent,
} from "../src/lib/analytics-consent.ts";
import { loginAdmin } from "../src/lib/admin-auth.ts";
import {
  consumeAdminLoginAttempt,
  createLocalAdminLoginLimiter,
} from "../src/lib/admin-login-rate-limit.ts";
import {
  acquirePagamentoConfirmationLock,
  releasePagamentoConfirmationLock,
} from "../src/lib/pagamento-store.ts";
import { loadFunnelState } from "../src/lib/funnel-persist.ts";
import { linkWhatsAppComprovante, PIX_PAGAMENTO } from "../src/lib/pagamento-pix.ts";
import {
  isVerifiedPaidTransaction,
  verifyPaymentWebhookSignature,
  webhookSecretConfigured,
} from "../src/lib/payment-webhook-security.ts";
import { PLANO_MELHOR_CUSTO_DIA, PLANOS_DIAS, precoPorDias } from "../src/lib/precos-atestado.ts";
import {
  buildSigiloCheckoutPayload,
  validateSigiloCheckoutUrl,
} from "../src/lib/sigilo-checkout.ts";
import {
  isVerifiedSigiloPaidTransaction,
  sigiloWebhookTokenConfigured,
  verifySigiloWebhookToken,
} from "../src/lib/sigilo-webhook.ts";
import { enviarPedidoUtmify } from "../src/lib/utmify.ts";
import { PIX_REUSE_WINDOW_MS, toPublicPixLink } from "../src/lib/link-pagamento-store.ts";
import { buscarValidacao } from "../src/lib/validacao-store.ts";

const adminEnv = ["ADMIN_PASSWORD", "ADMIN_SESSION_SECRET"] as const;
const redisEnv = [
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
  "ARMAZENAMENTO_KV_REST_API_URL",
  "ARMAZENAMENTO_KV_REST_API_TOKEN",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "UPSTASH_REDIS_URL",
  "UPSTASH_REDIS_TOKEN",
] as const;
const savedEnv = new Map<string, string | undefined>();

function saveAndClear(names: readonly string[]) {
  for (const name of names) {
    if (!savedEnv.has(name)) savedEnv.set(name, process.env[name]);
    delete process.env[name];
  }
}

function restoreEnv() {
  for (const [name, value] of savedEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  savedEnv.clear();
}

afterEach(restoreEnv);

test("admin authentication fails closed without configured secrets", () => {
  saveAndClear(adminEnv);

  assert.equal(adminAuthConfigured(), false);
  assert.equal(verificarSenhaAdmin("any-password"), false);
  assert.equal(validarSessaoAdmin("forged.token"), false);
  assert.throws(() => criarSessaoAdmin());
});

test("analytics tracking requires explicit consent and removes attribution when denied", () => {
  assert.equal(shouldTrackAnalyticsPath("/validar/bearer-token"), false);
  assert.equal(shouldTrackAnalyticsPath("/MfcgzQhVNZkBWLL"), false);
  assert.equal(shouldTrackAnalyticsPath("/solicitar-atestado"), true);

  const descriptors = {
    window: Object.getOwnPropertyDescriptor(globalThis, "window"),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    document: Object.getOwnPropertyDescriptor(globalThis, "document"),
  };
  const values = new Map<string, string>();
  const cookieWrites: string[] = [];
  let cookieValue = "";

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: { protocol: "https:", pathname: "/", search: "" },
      dispatchEvent: () => true,
    } as unknown as Window,
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    } as unknown as Storage,
  });
  const documentMock = {};
  Object.defineProperty(documentMock, "cookie", {
    configurable: true,
    get: () => cookieValue,
    set: (value: string) => {
      cookieWrites.push(value);
      cookieValue = value.includes("Max-Age=0") ? "" : value.split(";")[0] || "";
    },
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: documentMock as Document,
  });

  try {
    assert.equal(hasAnalyticsConsent(), false);
    assert.equal(getAnalyticsSessionId(), null);

    values.set("meuatestado:utms-v1", '{"utm_source":"test"}');
    setAnalyticsConsent("granted");
    assert.equal(hasAnalyticsConsent(), true);
    const visitorId = getAnalyticsSessionId();
    assert.match(visitorId || "", /^[0-9a-f-]{36}$/i);
    assert.equal(getAnalyticsSessionId(), visitorId);
    assert.ok(cookieWrites.some((value) => value.includes("Max-Age=5184000")));

    setAnalyticsConsent("denied");
    assert.equal(hasAnalyticsConsent(), false);
    assert.equal(getAnalyticsSessionId(), null);
    assert.equal(values.has("meuatestado:utms-v1"), false);
  } finally {
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("Utmify order export requires explicit analytics consent", async () => {
  saveAndClear([
    "UTMIFY_API_TOKEN",
    "UTMIFY_TOKEN",
    "UTMIFY_API_TOKEN_GOOGLE",
    "UTMIFY_API_TOKEN_2",
  ]);
  process.env.UTMIFY_API_TOKEN = "test-token";

  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return new Response("{}", { status: 200 });
  };

  const input = {
    orderId: "ord_test",
    status: "waiting_payment" as const,
    createdAtUtc: "2026-01-01 00:00:00",
    approvedDateUtc: null,
    customer: {
      name: "Pessoa Exemplo",
      email: "exemplo@example.com",
      phone: null,
      document: null,
    },
    products: [{ id: "item", name: "Item", quantity: 1, priceInCents: 100 }],
    tracking: {
      src: null,
      sck: null,
      utm_source: null,
      utm_campaign: null,
      utm_medium: null,
      utm_content: null,
      utm_term: null,
    },
    totalPriceInCents: 100,
    gatewayFeeInCents: 0,
    userCommissionInCents: 100,
  };

  try {
    await enviarPedidoUtmify(input, false);
    assert.equal(requests, 0);

    await enviarPedidoUtmify(input, true);
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("legacy validation links fail closed in production without a strong dedicated secret", async () => {
  saveAndClear(["VALIDACAO_SECRET", "APP_URL", "VITE_APP_URL", "NODE_ENV"]);
  process.env.NODE_ENV = "production";

  const payload = {
    v: 1,
    p: "Pessoa Exemplo",
    c: "00000000000",
    ci: "São Paulo",
    cid: "A09",
    d: "Exemplo",
    da: "2026-01-01",
    pe: "1 dia",
    m: "Profissional",
    crm: "CRM",
    de: "2026-01-01",
    ce: "2026-01-01T00:00:00.000Z",
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const tokenForSecret = (secret: string) =>
    `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;

  assert.equal(await buscarValidacao(tokenForSecret("dev-only-change-me")), null);
  assert.equal(await buscarValidacao(tokenForSecret("short")), null);

  process.env.VALIDACAO_SECRET = "v".repeat(32);
  assert.ok(await buscarValidacao(tokenForSecret(process.env.VALIDACAO_SECRET)));
});

test("analytics retention requires a pseudonymous session and expires after 60 days", () => {
  const now = Date.parse("2026-01-01T00:00:00.000Z");
  const base = {
    id: "analytics-test",
    path: "/solicitar-atestado",
    step: "4",
    sessionHash: "ab".repeat(32),
  };
  const retainedAtBoundary = {
    ...base,
    em: new Date(now - 60 * 24 * 60 * 60 * 1000).toISOString(),
  };
  const expired = {
    ...base,
    em: new Date(now - 60 * 24 * 60 * 60 * 1000 - 1).toISOString(),
  };
  const invalidSession = {
    ...base,
    sessionHash: "not-a-hash",
    em: new Date(now).toISOString(),
  };

  assert.equal(isRetainedAnalyticsEvent(retainedAtBoundary, now), true);
  assert.equal(isRetainedAnalyticsEvent(expired, now), false);
  assert.equal(isRetainedAnalyticsEvent(invalidSession, now), false);
});

test("custom duration prices use the existing server-side pricing formula", () => {
  assert.equal(precoPorDias(1), 28.9);
  assert.equal(precoPorDias(2), 38.9);
  assert.equal(precoPorDias(3), 48.9);
  assert.equal(precoPorDias(6), 75.9);
  assert.equal(precoPorDias(8), 93.9);
});

test("the highlighted fixed plan has the lowest price per day", () => {
  const custoPorDia = PLANO_MELHOR_CUSTO_DIA.preco / PLANO_MELHOR_CUSTO_DIA.dias;

  assert.ok(PLANOS_DIAS.every((plano) => custoPorDia <= plano.preco / plano.dias));
});

test("persisted end date is recalculated from the inclusive selected duration", () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const persisted = {
    form: {
      cid: "J00",
      doenca: "Resfriado comum",
      dataInicio: "2026-12-30",
      dataFim: "2026-12-30",
      diasAfastamento: 5,
    },
    selecionada: null,
    clinicas: [],
  };

  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => JSON.stringify(persisted) },
  });

  try {
    assert.equal(loadFunnelState()?.form.dataFim, "2027-01-03");
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("WhatsApp payment links use the updated support number", () => {
  assert.equal(PIX_PAGAMENTO.whatsapp, "5561982910554");
  assert.equal(linkWhatsAppComprovante("Oi"), "https://wa.me/5561982910554?text=Oi");
});

test("Sigilo checkout uses the selected amount and only accepts secure provider URLs", () => {
  const payload = buildSigiloCheckoutPayload({
    code: "shortLinkCode1",
    name: "Pessoa Exemplo",
    cpf: "529.982.247-25",
    whatsapp: "(11) 98765-4321",
    days: 3,
    amount: 49.9,
    uf: "SP",
  });

  assert.equal(payload.product.offer.price, 49.9);
  assert.deepEqual(payload.settings.paymentMethods, ["PIX"]);
  assert.equal(payload.customer.document, "52998224725");
  assert.equal(payload.customer.phone, "5511987654321");
  assert.equal(payload.trackProps.uf, "SP");
  assert.equal(
    validateSigiloCheckoutUrl("https://app.sigilopay.com.br/checkout/example"),
    "https://app.sigilopay.com.br/checkout/example",
  );
  assert.throws(() => validateSigiloCheckoutUrl("http://app.sigilopay.com.br/checkout/example"));
  assert.throws(() => validateSigiloCheckoutUrl("https://evil.example/checkout/example"));
});

test("admin password and session require strong configuration", () => {
  saveAndClear(adminEnv);
  process.env.ADMIN_PASSWORD = "security-test-admin-passphrase";
  process.env.ADMIN_SESSION_SECRET = "security-test-session-secret-".padEnd(40, "x");

  assert.equal(adminAuthConfigured(), true);
  assert.equal(verificarSenhaAdmin("security-test-admin-passphrase"), true);
  assert.equal(verificarSenhaAdmin("incorrect-password"), false);

  const session = criarSessaoAdmin();
  assert.equal(validarSessaoAdmin(session), true);
  assert.equal(validarSessaoAdmin(`${session}tampered`), false);
});

test("short admin passwords are allowed in development but not production", () => {
  saveAndClear([...adminEnv, "NODE_ENV"]);
  process.env.ADMIN_PASSWORD = "short";
  process.env.ADMIN_SESSION_SECRET = "security-test-session-secret-".padEnd(40, "x");
  process.env.NODE_ENV = "development";

  assert.equal(adminAuthConfigured(), true);
  assert.equal(verificarSenhaAdmin("short"), true);

  process.env.NODE_ENV = "test";
  assert.equal(adminAuthConfigured(), false);
  assert.equal(verificarSenhaAdmin("short"), false);

  process.env.NODE_ENV = "production";
  assert.equal(adminAuthConfigured(), false);
  assert.equal(verificarSenhaAdmin("short"), false);
});

test("admin password and session secret must be independent", () => {
  saveAndClear(adminEnv);
  const sharedSecret = "security-test-shared-admin-secret-123456";
  process.env.ADMIN_PASSWORD = sharedSecret;
  process.env.ADMIN_SESSION_SECRET = sharedSecret;

  assert.equal(adminAuthConfigured(), false);
  assert.equal(verificarSenhaAdmin(sharedSecret), false);
});

test("admin login blocks the sixth failure and then blocks correct credentials", async () => {
  saveAndClear([...adminEnv, ...redisEnv, "NODE_ENV"]);
  process.env.NODE_ENV = "test";
  const password = "security-test-admin-passphrase";
  process.env.ADMIN_PASSWORD = password;
  process.env.ADMIN_SESSION_SECRET = "security-test-session-secret-".padEnd(40, "x");
  const identity = "security-test-admin-limit";

  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await loginAdmin("incorrect-password", identity);
    assert.deepEqual(result, { success: false, message: "Senha incorreta" });
  }
  assert.deepEqual(await loginAdmin(password, identity), {
    success: false,
    message: "Muitas tentativas. Aguarde antes de tentar novamente.",
  });
});

test("successful admin login clears the failure counter", async () => {
  saveAndClear([...adminEnv, ...redisEnv, "NODE_ENV"]);
  process.env.NODE_ENV = "test";
  const password = "security-test-admin-passphrase";
  process.env.ADMIN_PASSWORD = password;
  process.env.ADMIN_SESSION_SECRET = "security-test-session-secret-".padEnd(40, "x");
  const identity = "security-test-admin-reset";

  for (let attempt = 0; attempt < 4; attempt++) {
    await loginAdmin("incorrect-password", identity);
  }
  const result = await loginAdmin(password, identity);
  assert.equal(result.success, true);
  if (result.success) assert.equal(validarSessaoAdmin(result.session), true);

  for (let attempt = 0; attempt < 5; attempt++) {
    assert.deepEqual(await loginAdmin("incorrect-password", identity), {
      success: false,
      message: "Senha incorreta",
    });
  }
  assert.deepEqual(await loginAdmin("incorrect-password", identity), {
    success: false,
    message: "Muitas tentativas. Aguarde antes de tentar novamente.",
  });
});

test("local admin limiter blocks attempts and resets after the window", () => {
  let now = 1_800_000_000_000;
  const limiter = createLocalAdminLoginLimiter(() => now);

  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal(limiter.consume("198.51.100.10").allowed, true);
  }
  const blocked = limiter.consume("198.51.100.10");
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds > 0);
  assert.equal(limiter.consume("198.51.100.11").allowed, true);

  now += 15 * 60 * 1000;
  assert.equal(limiter.consume("198.51.100.10").allowed, true);
});

test("production admin login fails closed without durable Redis", async () => {
  saveAndClear([...redisEnv, "NODE_ENV"]);
  process.env.NODE_ENV = "production";
  await assert.rejects(consumeAdminLoginAttempt("198.51.100.12"), /requer Redis em produção/);
});

test("admin login does not issue a session in production without Redis", async () => {
  saveAndClear([...adminEnv, ...redisEnv, "NODE_ENV"]);
  process.env.NODE_ENV = "production";
  process.env.ADMIN_PASSWORD = "security-test-admin-passphrase";
  process.env.ADMIN_SESSION_SECRET = "security-test-session-secret-".padEnd(40, "x");

  assert.deepEqual(await loginAdmin("security-test-admin-passphrase", "security-test-no-redis"), {
    success: false,
    message: "Login administrativo indisponível.",
  });
});

test("webhook signature rejects missing, short-secret, and altered signatures", () => {
  const rawBody = '{"type":"pix.in.confirmation"}';
  const secret = "security-test-webhook-secret".padEnd(40, "x");
  const signature = `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;

  assert.equal(webhookSecretConfigured(secret), true);
  assert.equal(webhookSecretConfigured("whsec_testprovidersecret123"), true);
  assert.equal(webhookSecretConfigured("whsec_short15by"), false);
  assert.equal(webhookSecretConfigured("short"), false);
  assert.equal(verifyPaymentWebhookSignature(rawBody, signature, secret), true);
  assert.equal(verifyPaymentWebhookSignature(rawBody, null, secret), false);
  assert.equal(verifyPaymentWebhookSignature(`${rawBody} `, signature, secret), false);
  assert.equal(verifyPaymentWebhookSignature(rawBody, signature, "short"), false);
});

test("provider transaction must match ID, approved status, and exact amount", () => {
  const expected = { id: "txn-test-1", status: "APPROVED", amount: 19.9 };

  assert.equal(isVerifiedPaidTransaction("txn-test-1", 1990, expected), true);
  assert.equal(isVerifiedPaidTransaction("txn-test-2", 1990, expected), false);
  assert.equal(isVerifiedPaidTransaction("txn-test-1", 1991, expected), false);
  assert.equal(
    isVerifiedPaidTransaction("txn-test-1", 1990, { ...expected, status: "PENDING" }),
    false,
  );
});

test("SigiloPay webhook token is required and compared exactly", () => {
  const token = "sigilopay-generated-webhook-token-012345";

  assert.equal(sigiloWebhookTokenConfigured(token), true);
  assert.equal(sigiloWebhookTokenConfigured("short"), false);
  assert.equal(verifySigiloWebhookToken(token, token), true);
  assert.equal(verifySigiloWebhookToken(`${token} `, token), false);
  assert.equal(verifySigiloWebhookToken(token, "short"), false);
  assert.equal(verifySigiloWebhookToken(undefined, token), false);
});

test("SigiloPay paid event must match transaction, BRL currency, completed status, and amount", () => {
  const transaction = {
    id: "sigilo-transaction-1",
    status: "COMPLETED",
    originalAmount: 19.9,
    originalCurrency: "BRL",
    currency: "BRL",
  };

  assert.equal(isVerifiedSigiloPaidTransaction("sigilo-transaction-1", 1990, transaction), true);
  assert.equal(isVerifiedSigiloPaidTransaction("different-id", 1990, transaction), false);
  assert.equal(
    isVerifiedSigiloPaidTransaction("sigilo-transaction-1", 1990, {
      ...transaction,
      status: "PENDING",
    }),
    false,
  );
  assert.equal(
    isVerifiedSigiloPaidTransaction("sigilo-transaction-1", 1990, {
      ...transaction,
      originalAmount: 19.91,
    }),
    false,
  );
  assert.equal(
    isVerifiedSigiloPaidTransaction("sigilo-transaction-1", 1990, {
      ...transaction,
      originalCurrency: "USD",
    }),
    false,
  );
});

test("webhook processing lock admits only one concurrent claim", async () => {
  saveAndClear([...redisEnv, "NODE_ENV"]);
  process.env.NODE_ENV = "development";

  const orderId = "security-test-order-idempotency";
  const [first, second] = await Promise.all([
    acquirePagamentoConfirmationLock(orderId),
    acquirePagamentoConfirmationLock(orderId),
  ]);

  assert.ok(first);
  assert.equal(second, null);
  await releasePagamentoConfirmationLock(orderId, first);
  const afterRelease = await acquirePagamentoConfirmationLock(orderId);
  assert.ok(afterRelease);
  await releasePagamentoConfirmationLock(orderId, afterRelease);
});

test("public PIX link projection strips PII and hides expired PIX payloads", () => {
  const created = Date.parse("2026-12-16T12:00:00.000Z");
  const record = {
    code: "AbCdEf12",
    createdAt: "2026-12-16T11:55:00.000Z",
    name: "Paciente Teste",
    cpf: "52998224725",
    whatsapp: "5511987654321",
    uf: "SP",
    days: 2,
    amount: 29.9,
    paymentStatus: "pending" as const,
    orderId: "ord_internal_123",
    transactionId: "txn_internal_456",
    emv: "00020126580014br.gov.bcb.pix0136example",
    qrImage: "data:image/png;base64,iVBORw0KGgo=",
    pixGeneratedAt: new Date(created).toISOString(),
  };

  const active = toPublicPixLink(record, created + 5 * 60 * 1000);
  assert.equal("cpf" in active, false);
  assert.equal("whatsapp" in active, false);
  assert.equal("orderId" in active, false);
  assert.equal("transactionId" in active, false);
  assert.equal(active.emv, record.emv);
  assert.equal(active.qrImage, record.qrImage);

  const expired = toPublicPixLink(record, created + PIX_REUSE_WINDOW_MS + 1);
  assert.equal(expired.emv, undefined);
  assert.equal(expired.qrImage, undefined);

  const paid = toPublicPixLink(
    { ...record, paymentStatus: "paid", paidAt: "2026-12-16T12:05:00.000Z" },
    created + 5 * 60 * 1000,
  );
  assert.equal(paid.paymentStatus, "paid");
  assert.equal(paid.emv, undefined);
});
