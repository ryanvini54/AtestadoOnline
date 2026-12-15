import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getRedis, REDIS_KEYS } from "./redis.ts";

export type CheckoutLinkRecord = {
  code: string;
  createdAt: string;
  name: string;
  days: number;
  amount: number;
  checkoutUrl: string;
  paymentStatus?: "pending" | "paid";
  sigiloTransactionId?: string;
  paidAt?: string;
};

type StoreShape = Record<string, CheckoutLinkRecord>;

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "checkout-links");
  return { dir: base, file: join(base, "store.json") };
}

function isCheckoutLinkRecord(value: unknown): value is CheckoutLinkRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<CheckoutLinkRecord>;
  return (
    typeof record.code === "string" &&
    typeof record.createdAt === "string" &&
    typeof record.name === "string" &&
    typeof record.days === "number" &&
    typeof record.amount === "number" &&
    typeof record.checkoutUrl === "string" &&
    (record.paymentStatus === undefined ||
      record.paymentStatus === "pending" ||
      record.paymentStatus === "paid") &&
    (record.sigiloTransactionId === undefined || typeof record.sigiloTransactionId === "string") &&
    (record.paidAt === undefined || typeof record.paidAt === "string")
  );
}

function parseRecords(values: Record<string, CheckoutLinkRecord | string> | null) {
  const records: StoreShape = {};
  for (const [code, value] of Object.entries(values ?? {})) {
    try {
      const record = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
      if (isCheckoutLinkRecord(record) && record.code === code) records[code] = record;
    } catch (error) {
      console.error("[sigilo-checkout-store] registro inválido", {
        code,
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
    }
  }
  return records;
}

async function loadDisk(): Promise<StoreShape> {
  const { file } = storePath();
  try {
    const raw = await readFile(file, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Formato local de links de checkout inválido.");
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, CheckoutLinkRecord] =>
          isCheckoutLinkRecord(entry[1]) && entry[1].code === entry[0],
      ),
    );
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

async function loadAll(): Promise<StoreShape> {
  const redis = getRedis();
  if (redis) {
    try {
      const records = await redis.hgetall<Record<string, CheckoutLinkRecord | string>>(
        REDIS_KEYS.checkoutLinks,
      );
      return parseRecords(records);
    } catch (error) {
      console.error("[sigilo-checkout-store] falha ao ler Redis", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      if (process.env.NODE_ENV === "production") {
        throw new Error("Não foi possível ler os links de pagamento no armazenamento.");
      }
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Configure Redis em produção para armazenar links de pagamento.");
  }
  return loadDisk();
}

async function persistCheckoutLink(record: CheckoutLinkRecord): Promise<void> {
  const redis = getRedis();
  if (redis) {
    try {
      await redis.hset(REDIS_KEYS.checkoutLinks, { [record.code]: JSON.stringify(record) });
      return;
    } catch (error) {
      console.error("[sigilo-checkout-store] falha ao gravar Redis", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      if (process.env.NODE_ENV === "production") {
        throw new Error("Não foi possível salvar o link no armazenamento permanente.");
      }
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Configure Redis em produção para armazenar links de pagamento.");
  }

  const { dir, file } = storePath();
  const records = await loadDisk();
  records[record.code] = record;
  await mkdir(dir, { recursive: true });
  await writeFile(file, JSON.stringify(records), "utf8");
}

export async function salvarCheckoutLink(record: CheckoutLinkRecord): Promise<void> {
  await persistCheckoutLink(record);
}

export async function marcarCheckoutLinkPago(
  code: string,
  transactionId: string,
  paidAt: string,
): Promise<CheckoutLinkRecord | null> {
  const current = await buscarCheckoutLink(code);
  if (!current) return null;
  if (current.paymentStatus === "paid") {
    if (current.sigiloTransactionId !== transactionId) {
      throw new Error("O link já foi pago por outra transação.");
    }
    return current;
  }

  const updated: CheckoutLinkRecord = {
    ...current,
    paymentStatus: "paid",
    sigiloTransactionId: transactionId,
    paidAt,
  };
  await persistCheckoutLink(updated);
  return updated;
}

export async function buscarCheckoutLink(code: string): Promise<CheckoutLinkRecord | null> {
  const records = await loadAll();
  return records[code] ?? null;
}

export async function listarCheckoutLinks(limit = 50): Promise<CheckoutLinkRecord[]> {
  const records = await loadAll();
  return Object.values(records)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}
