import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getRedis, REDIS_KEYS } from "./redis.ts";
import type { TrackingUtms } from "./utm.ts";

export type PagamentoStatus = "pending" | "paid" | "expired" | "failed";

export type PagamentoRegistro = {
  orderId: string;
  transactionId: string;
  externalId?: string;
  referenceCode?: string;
  status: PagamentoStatus;
  amount: number;
  amountCents: number;
  feeAmount: number;
  netAmount: number;
  emv: string;
  qrImage?: string | null;
  createdAt: string;
  createdAtUtc: string;
  paidAt?: string;
  paidAtUtc?: string;
  customer: {
    name: string;
    email: string;
    phone: string;
    document: string;
    ip?: string;
  };
  tracking: TrackingUtms;
  products: Array<{
    id: string;
    name: string;
    quantity: number;
    priceInCents: number;
  }>;
  diasAfastamento?: number;
  hospitalId?: string;
  solicitacaoId?: string;
  solicitacaoHint?: string;
  pixLinkCode?: string;
  pacote3Creditos?: number;
  analyticsConsent?: boolean;
  criadoPorId?: string;
  criadoPorNome?: string;
  criadoPorEmail?: string;
};

type StoreShape = {
  byOrder: Record<string, PagamentoRegistro>;
  byTxn: Record<string, string>; // transactionId -> orderId
};

function emptyStore(): StoreShape {
  return { byOrder: {}, byTxn: {} };
}

const g = globalThis as typeof globalThis & {
  __meuatestadoPagamentos?: StoreShape;
  __meuatestadoWebhookLocks?: Map<string, { token: string; expiresAt: number }>;
};

function memory(): StoreShape {
  if (!g.__meuatestadoPagamentos) g.__meuatestadoPagamentos = emptyStore();
  return g.__meuatestadoPagamentos;
}

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "pagamentos");
  return { dir: base, file: join(base, "store.json") };
}

function paymentConfirmationLockKey(orderId: string) {
  return `${REDIS_KEYS.pagamentos}:confirmation-lock:${orderId}`;
}

export async function acquirePagamentoConfirmationLock(orderId: string): Promise<string | null> {
  const token = randomUUID();
  const key = paymentConfirmationLockKey(orderId);
  const redis = getRedis();

  if (redis) {
    const result = await redis.set(key, token, { nx: true, ex: 120 });
    return result === "OK" ? token : null;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Webhook idempotency requires durable Redis in production.");
  }

  const locks = (g.__meuatestadoWebhookLocks ??= new Map());
  const current = locks.get(key);
  if (current && current.expiresAt > Date.now()) return null;
  locks.set(key, { token, expiresAt: Date.now() + 120_000 });
  return token;
}

export async function releasePagamentoConfirmationLock(
  orderId: string,
  token: string,
): Promise<void> {
  const key = paymentConfirmationLockKey(orderId);
  const redis = getRedis();

  if (redis) {
    await redis.eval(
      'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end',
      [key],
      [token],
    );
    return;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Webhook idempotency requires durable Redis in production.");
  }

  const locks = g.__meuatestadoWebhookLocks;
  if (locks?.get(key)?.token === token) locks.delete(key);
}

async function loadDisk(): Promise<StoreShape | null> {
  try {
    const { file } = storePath();
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as StoreShape;
    if (!parsed?.byOrder || !parsed?.byTxn) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function saveDisk(store: StoreShape) {
  try {
    const { dir, file } = storePath();
    await mkdir(dir, { recursive: true });
    await writeFile(file, JSON.stringify(store), "utf8");
  } catch {
    /* ignore */
  }
}

async function hydrate(): Promise<StoreShape> {
  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<StoreShape>(REDIS_KEYS.pagamentos);
      if (remote?.byOrder && remote?.byTxn) {
        g.__meuatestadoPagamentos = remote;
        return remote;
      }
    } catch (err) {
      console.error("[pagamento-store] falha Redis get", err);
    }
  }
  const disk = await loadDisk();
  if (disk) {
    g.__meuatestadoPagamentos = disk;
    return disk;
  }
  return memory();
}

async function persist(store: StoreShape) {
  g.__meuatestadoPagamentos = store;
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.pagamentos, store);
      return;
    } catch (err) {
      console.error("[pagamento-store] falha Redis set", err);
    }
  }
  await saveDisk(store);
}

export async function salvarPagamento(reg: PagamentoRegistro) {
  const store = await hydrate();
  store.byOrder[reg.orderId] = reg;
  store.byTxn[reg.transactionId] = reg.orderId;
  await persist(store);
}

export async function buscarPagamentoPorOrder(orderId: string) {
  const store = await hydrate();
  return store.byOrder[orderId] ?? null;
}

export async function buscarPagamentoPorTxn(transactionId: string) {
  const store = await hydrate();
  const orderId = store.byTxn[transactionId];
  if (!orderId) {
    // fallback: scan
    return Object.values(store.byOrder).find((p) => p.transactionId === transactionId) ?? null;
  }
  return store.byOrder[orderId] ?? null;
}

export async function atualizarPagamento(
  orderId: string,
  patch: Partial<PagamentoRegistro>,
): Promise<PagamentoRegistro | null> {
  const store = await hydrate();
  const prev = store.byOrder[orderId];
  if (!prev) return null;
  const next = { ...prev, ...patch };
  store.byOrder[orderId] = next;
  if (next.transactionId) store.byTxn[next.transactionId] = orderId;
  await persist(store);
  return next;
}

export async function listarPagamentos(): Promise<PagamentoRegistro[]> {
  const store = await hydrate();
  return Object.values(store.byOrder).sort((a, b) =>
    (b.paidAt || b.createdAt || "").localeCompare(a.paidAt || a.createdAt || ""),
  );
}
