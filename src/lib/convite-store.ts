import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getRedis, REDIS_KEYS } from "./redis.ts";
import { limparConvite, type ConviteCliente } from "./funnel-invite.ts";

export type ConviteGravado = {
  slug: string;
  criadoEm: string;
  atualizadoEm: string;
  convite: ConviteCliente;
};

type StoreShape = Record<string, ConviteGravado>;

const g = globalThis as typeof globalThis & {
  __meuatestadoConvites?: StoreShape;
};

function memory(): StoreShape {
  if (!g.__meuatestadoConvites) g.__meuatestadoConvites = {};
  return g.__meuatestadoConvites;
}

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "convites");
  return { dir: base, file: join(base, "store.json") };
}

async function loadDisk(): Promise<StoreShape | null> {
  try {
    const { file } = storePath();
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as StoreShape;
    return parsed && typeof parsed === "object" ? parsed : null;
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
    /* sem disco */
  }
}

async function hydrate(): Promise<StoreShape> {
  const redis = getRedis();
  if (redis) {
    try {
      const all = await redis.hgetall<Record<string, ConviteGravado | string>>(REDIS_KEYS.convites);
      if (all && typeof all === "object") {
        const out: StoreShape = {};
        for (const [slug, val] of Object.entries(all)) {
          const rec = typeof val === "string" ? (JSON.parse(val) as ConviteGravado) : val;
          if (rec?.slug && rec.convite) out[slug] = rec;
        }
        g.__meuatestadoConvites = out;
        return out;
      }
    } catch (err) {
      console.error("[convite-store] falha ao ler Redis", err);
    }
  }
  const disk = await loadDisk();
  if (disk) {
    g.__meuatestadoConvites = disk;
    return disk;
  }
  return memory();
}

async function persist(store: StoreShape) {
  g.__meuatestadoConvites = store;
  const redis = getRedis();
  if (redis) {
    try {
      if (Object.keys(store).length === 0) {
        await redis.del(REDIS_KEYS.convites);
        return;
      }
      const flat: Record<string, string> = {};
      for (const [slug, rec] of Object.entries(store)) {
        flat[slug] = JSON.stringify(rec);
      }
      await redis.del(REDIS_KEYS.convites);
      await redis.hset(REDIS_KEYS.convites, flat);
      return;
    } catch (err) {
      console.error("[convite-store] falha ao gravar Redis", err);
    }
  }
  await saveDisk(store);
}

export function normalizarSlug(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 48);
}

export function slugValido(slug: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length >= 3 && slug.length <= 48;
}

export async function salvarConviteSlug(
  slugRaw: string,
  conviteInput: ConviteCliente,
): Promise<{ success: true; record: ConviteGravado } | { success: false; message: string }> {
  const slug = normalizarSlug(slugRaw);
  if (!slugValido(slug)) {
    return {
      success: false,
      message: "Slug inválido. Use letras minúsculas, números e hífen (ex: gabriela-teste-upa).",
    };
  }
  const reserved = new Set([
    "admin",
    "api",
    "assets",
    "c",
    "validar",
    "solicitar-atestado",
    "favicon",
    "robots",
  ]);
  if (reserved.has(slug)) {
    return { success: false, message: "Esse nome de link é reservado. Escolha outro." };
  }

  const convite = limparConvite(conviteInput);
  if (!convite.hospitalId && !convite.nome && !convite.cpf) {
    return { success: false, message: "Informe hospital e pelo menos nome ou CPF." };
  }

  const store = await hydrate();
  const agora = new Date().toISOString();
  const prev = store[slug];
  const record: ConviteGravado = {
    slug,
    criadoEm: prev?.criadoEm ?? agora,
    atualizadoEm: agora,
    convite,
  };
  store[slug] = record;
  await persist(store);
  return { success: true, record };
}

export async function buscarConviteSlug(slugRaw: string): Promise<ConviteGravado | null> {
  const slug = normalizarSlug(slugRaw);
  if (!slugValido(slug)) return null;

  const redis = getRedis();
  if (redis) {
    try {
      const val = await redis.hget<ConviteGravado | string>(REDIS_KEYS.convites, slug);
      if (!val) return null;
      return typeof val === "string" ? (JSON.parse(val) as ConviteGravado) : val;
    } catch (err) {
      console.error("[convite-store] falha hget", err);
    }
  }

  const store = await hydrate();
  return store[slug] ?? null;
}

export async function listarConvites(limit = 50): Promise<ConviteGravado[]> {
  const store = await hydrate();
  return Object.values(store)
    .sort((a, b) => (a.atualizadoEm < b.atualizadoEm ? 1 : -1))
    .slice(0, limit);
}
