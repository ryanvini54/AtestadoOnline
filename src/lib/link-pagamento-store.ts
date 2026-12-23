import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getRedis, REDIS_KEYS } from "./redis.ts";

export type PixLinkRecord = {
  code: string;
  createdAt: string;
  name: string;
  cpf: string;
  whatsapp?: string;
  uf: string;
  days: number;
  amount: number;
  paymentStatus: "pending" | "paid";
  orderId?: string;
  transactionId?: string;
  emv?: string;
  qrImage?: string | null;
  pixGeneratedAt?: string;
  paidAt?: string;
  criadoPorId?: string;
  criadoPorNome?: string;
  criadoPorEmail?: string;
};

export type PublicPixLink = {
  code: string;
  name: string;
  days: number;
  amount: number;
  paymentStatus: "pending" | "paid";
  paidAt?: string;
  emv?: string;
  qrImage?: string | null;
  pixGeneratedAt?: string;
};

export const PIX_REUSE_WINDOW_MS = 25 * 60 * 1000;

export function hasActivePixCharge(
  record: Pick<PixLinkRecord, "paymentStatus" | "emv" | "pixGeneratedAt">,
  now = Date.now(),
): boolean {
  if (record.paymentStatus !== "pending" || !record.emv || !record.pixGeneratedAt) {
    return false;
  }
  const generatedMs = Date.parse(record.pixGeneratedAt);
  return Number.isFinite(generatedMs) && now - generatedMs < PIX_REUSE_WINDOW_MS;
}

export function toPublicPixLink(record: PixLinkRecord, now = Date.now()): PublicPixLink {
  const activePix = hasActivePixCharge(record, now);
  return {
    code: record.code,
    name: record.name,
    days: record.days,
    amount: record.amount,
    paymentStatus: record.paymentStatus,
    ...(record.paidAt ? { paidAt: record.paidAt } : {}),
    ...(activePix
      ? {
          emv: record.emv,
          qrImage: record.qrImage ?? null,
          pixGeneratedAt: record.pixGeneratedAt,
        }
      : {}),
  };
}

type StoreShape = Record<string, PixLinkRecord>;

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "pix-links");
  return { dir: base, file: join(base, "store.json") };
}

function isPixLinkRecord(value: unknown): value is PixLinkRecord {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<PixLinkRecord>;
  return (
    typeof r.code === "string" &&
    typeof r.createdAt === "string" &&
    typeof r.name === "string" &&
    typeof r.cpf === "string" &&
    typeof r.uf === "string" &&
    typeof r.days === "number" &&
    typeof r.amount === "number" &&
    (r.paymentStatus === "pending" || r.paymentStatus === "paid")
  );
}

function parseSingleRecord(
  code: string,
  value: PixLinkRecord | string | null,
): PixLinkRecord | null {
  if (!value) return null;
  try {
    const parsed = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
    return isPixLinkRecord(parsed) && parsed.code === code ? parsed : null;
  } catch (error) {
    console.error("[link-pagamento-store] registro inválido", {
      code,
      error: error instanceof Error ? error.name : "erro desconhecido",
    });
    return null;
  }
}

async function loadDisk(): Promise<StoreShape> {
  const { file } = storePath();
  try {
    const raw = await readFile(file, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Formato local de links Pix inválido.");
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, PixLinkRecord] =>
          isPixLinkRecord(entry[1]) && entry[1].code === entry[0],
      ),
    );
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

export async function buscarLinkPagamento(code: string): Promise<PixLinkRecord | null> {
  const redis = getRedis();
  if (redis) {
    try {
      const value = await redis.hget<PixLinkRecord | string>(REDIS_KEYS.pixLinks, code);
      return parseSingleRecord(code, value);
    } catch (error) {
      console.error("[link-pagamento-store] falha ao ler Redis", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      if (process.env.NODE_ENV === "production") {
        throw new Error("Não foi possível carregar o link de pagamento.");
      }
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Configure Redis em produção para armazenar links de pagamento.");
  }

  const disk = await loadDisk();
  return disk[code] ?? null;
}

export async function salvarLinkPagamento(record: PixLinkRecord): Promise<void> {
  const redis = getRedis();
  if (redis) {
    try {
      await redis.hset(REDIS_KEYS.pixLinks, { [record.code]: JSON.stringify(record) });
      return;
    } catch (error) {
      console.error("[link-pagamento-store] falha ao gravar Redis", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      if (process.env.NODE_ENV === "production") {
        throw new Error("Não foi possível salvar o link de pagamento.");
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

export async function atualizarLinkPagamento(
  code: string,
  patch: Partial<PixLinkRecord>,
): Promise<PixLinkRecord | null> {
  const current = await buscarLinkPagamento(code);
  if (!current) return null;
  const next: PixLinkRecord = { ...current, ...patch, code: current.code };
  await salvarLinkPagamento(next);
  return next;
}

export async function marcarLinkPagamentoPago(
  code: string,
  transactionId: string,
  paidAt: string,
): Promise<PixLinkRecord | null> {
  const current = await buscarLinkPagamento(code);
  if (!current) return null;
  if (current.paymentStatus === "paid") {
    return current;
  }

  const updated: PixLinkRecord = {
    ...current,
    paymentStatus: "paid",
    transactionId: transactionId || current.transactionId,
    paidAt,
  };
  await salvarLinkPagamento(updated);
  return updated;
}

export async function listarLinksPagamento(limit = 50): Promise<PixLinkRecord[]> {
  const redis = getRedis();
  if (redis) {
    try {
      const raw = await redis.hgetall<Record<string, PixLinkRecord | string>>(REDIS_KEYS.pixLinks);
      const records: PixLinkRecord[] = [];
      for (const [code, value] of Object.entries(raw ?? {})) {
        const parsed = parseSingleRecord(code, value);
        if (parsed) records.push(parsed);
      }
      return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
    } catch (error) {
      console.error("[link-pagamento-store] falha ao listar Redis", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      if (process.env.NODE_ENV === "production") {
        throw new Error("Não foi possível listar os links de pagamento.");
      }
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Configure Redis em produção para listar links de pagamento.");
  }

  const disk = await loadDisk();
  return Object.values(disk)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}
