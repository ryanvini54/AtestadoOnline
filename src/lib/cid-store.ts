import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CID_CATALOGO_BASE,
  CID_DATASET_META,
  CID_GRUPOS_ADMIN,
} from "./cid-catalog-official.ts";
import { CID_REGEX, normalizarCid } from "./cid-categorias.ts";
import { getRedis, REDIS_KEYS } from "./redis.ts";

export type CidRegistro = {
  codigo: string;
  grupoAdmin?: string;
  nomeCurto?: string;
  categoria: string;
  subcategoria: string;
  descricaoOficial: string;
  ativo: boolean;
  fonte: string;
  versaoFonte: string;
  atualizadoFonteEm: string;
  criadoEm: string;
  atualizadoEm: string;
};

export type CidAuditLog = {
  id: string;
  codigo: string;
  acao: "criacao" | "edicao" | "ativacao" | "desativacao";
  antes?: Partial<CidRegistro>;
  depois?: Partial<CidRegistro>;
  em: string;
  ator: string;
};

type CidStoreShape = {
  registros: CidRegistro[];
  historico: CidAuditLog[];
};

const g = globalThis as typeof globalThis & {
  __meuatestadoCidStore?: CidStoreShape;
};

const MAX_AUDIT_LOGS = 500;

function seedStore(): CidStoreShape {
  const agora = new Date().toISOString();
  return {
    registros: CID_CATALOGO_BASE.map((item) => ({
      ...item,
      fonte: CID_DATASET_META.source,
      versaoFonte: CID_DATASET_META.version,
      atualizadoFonteEm: CID_DATASET_META.updatedAt,
      criadoEm: agora,
      atualizadoEm: agora,
    })),
    historico: [],
  };
}

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "cid");
  return { dir: base, file: join(base, "store.json") };
}

async function loadDisk(): Promise<CidStoreShape | null> {
  try {
    const { file } = storePath();
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as CidStoreShape;
    if (!Array.isArray(parsed?.registros) || !Array.isArray(parsed?.historico)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function saveDisk(store: CidStoreShape) {
  try {
    const { dir, file } = storePath();
    await mkdir(dir, { recursive: true });
    await writeFile(file, JSON.stringify(store), "utf8");
  } catch {
    /* ignore disk write failure */
  }
}

function sincronizarCatalogoBase(store: CidStoreShape): boolean {
  let dirty = false;
  const agora = new Date().toISOString();
  const baseByCode = new Map(CID_CATALOGO_BASE.map((item) => [item.codigo, item]));

  for (const reg of store.registros) {
    const base = baseByCode.get(reg.codigo);
    if (base) {
      if (reg.grupoAdmin !== base.grupoAdmin) {
        reg.grupoAdmin = base.grupoAdmin;
        dirty = true;
      }
      if (reg.nomeCurto !== base.nomeCurto) {
        reg.nomeCurto = base.nomeCurto;
        dirty = true;
      }
    } else if (!reg.grupoAdmin) {
      reg.grupoAdmin = "Outros / Clínico geral";
      dirty = true;
    }
  }

  for (const base of CID_CATALOGO_BASE) {
    if (!store.registros.some((r) => r.codigo === base.codigo)) {
      store.registros.push({
        ...base,
        fonte: CID_DATASET_META.source,
        versaoFonte: CID_DATASET_META.version,
        atualizadoFonteEm: CID_DATASET_META.updatedAt,
        criadoEm: agora,
        atualizadoEm: agora,
      });
      dirty = true;
    }
  }

  return dirty;
}

async function hydrate(): Promise<CidStoreShape> {
  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<CidStoreShape>(REDIS_KEYS.cidCatalog);
      if (remote && Array.isArray(remote.registros) && remote.registros.length > 0) {
        if (sincronizarCatalogoBase(remote)) {
          await persist(remote);
        } else {
          g.__meuatestadoCidStore = remote;
        }
        return remote;
      }
    } catch (err) {
      console.error("[cid-store] falha ao ler Redis", err);
    }
  }

  if (g.__meuatestadoCidStore && g.__meuatestadoCidStore.registros.length > 0) {
    if (sincronizarCatalogoBase(g.__meuatestadoCidStore)) {
      await persist(g.__meuatestadoCidStore);
    }
    return g.__meuatestadoCidStore;
  }

  const disk = await loadDisk();
  if (disk && disk.registros.length > 0) {
    if (sincronizarCatalogoBase(disk)) {
      await persist(disk);
    } else {
      g.__meuatestadoCidStore = disk;
    }
    return disk;
  }

  const seeded = seedStore();
  await persist(seeded);
  return seeded;
}

async function persist(store: CidStoreShape) {
  if (store.historico.length > MAX_AUDIT_LOGS) {
    store.historico.length = MAX_AUDIT_LOGS;
  }
  g.__meuatestadoCidStore = store;
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.cidCatalog, store);
      return;
    } catch (err) {
      console.error("[cid-store] falha ao gravar Redis", err);
    }
  }
  await saveDisk(store);
}

function normText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function obterMetadadosDatasetCid() {
  return { ...CID_DATASET_META };
}

const GRUPO_ORDER = new Map<string, number>(
  CID_GRUPOS_ADMIN.map((g, i) => [g, i]),
);
const BASE_CODE_ORDER = new Map<string, number>(
  CID_CATALOGO_BASE.map((item, i) => [item.codigo, i]),
);

export async function listarCids(filtro?: {
  busca?: string;
  categoria?: string;
  status?: "todos" | "ativos" | "inativos";
}): Promise<CidRegistro[]> {
  const store = await hydrate();
  const busca = normText(filtro?.busca || "");
  const categoria = (filtro?.categoria || "").trim();
  const status = filtro?.status ?? "todos";

  return store.registros
    .filter((item) => {
      if (status === "ativos" && !item.ativo) return false;
      if (status === "inativos" && item.ativo) return false;
      if (categoria && categoria !== "todas" && item.categoria !== categoria) return false;
      if (!busca) return true;
      return (
        normText(item.codigo).includes(busca) ||
        normText(item.nomeCurto || "").includes(busca) ||
        normText(item.descricaoOficial).includes(busca) ||
        normText(item.subcategoria).includes(busca) ||
        normText(item.grupoAdmin || "").includes(busca)
      );
    })
    .sort((a, b) => {
      const ga = GRUPO_ORDER.get(a.grupoAdmin || "Outros / Clínico geral") ?? 99;
      const gb = GRUPO_ORDER.get(b.grupoAdmin || "Outros / Clínico geral") ?? 99;
      if (ga !== gb) return ga - gb;
      const ba = BASE_CODE_ORDER.get(a.codigo);
      const bb = BASE_CODE_ORDER.get(b.codigo);
      if (ba !== undefined && bb !== undefined) return ba - bb;
      if (ba !== undefined) return -1;
      if (bb !== undefined) return 1;
      return a.codigo.localeCompare(b.codigo, "pt-BR");
    });
}

export async function listarHistoricoCid(limit = 50): Promise<CidAuditLog[]> {
  const store = await hydrate();
  return store.historico.slice(0, limit);
}

export async function criarCid(
  input: {
    codigo: string;
    categoria: string;
    subcategoria: string;
    descricaoOficial: string;
    ativo?: boolean;
  },
  ator = "admin",
): Promise<{ success: true; record: CidRegistro } | { success: false; message: string }> {
  const codigo = normalizarCid(input.codigo);
  if (!CID_REGEX.test(codigo)) {
    return { success: false, message: "Código CID-10 inválido (ex.: J00 ou M54.5)." };
  }
  const store = await hydrate();
  if (store.registros.some((r) => r.codigo === codigo)) {
    return { success: false, message: `O código ${codigo} já está cadastrado.` };
  }

  const agora = new Date().toISOString();
  const record: CidRegistro = {
    codigo,
    categoria: input.categoria.trim(),
    subcategoria: input.subcategoria.trim(),
    descricaoOficial: input.descricaoOficial.trim(),
    ativo: input.ativo ?? true,
    fonte: CID_DATASET_META.source,
    versaoFonte: CID_DATASET_META.version,
    atualizadoFonteEm: CID_DATASET_META.updatedAt,
    criadoEm: agora,
    atualizadoEm: agora,
  };

  store.registros.push(record);
  store.historico.unshift({
    id: randomBytes(8).toString("hex"),
    codigo,
    acao: "criacao",
    depois: {
      categoria: record.categoria,
      subcategoria: record.subcategoria,
      descricaoOficial: record.descricaoOficial,
      ativo: record.ativo,
    },
    em: agora,
    ator,
  });

  await persist(store);
  return { success: true, record };
}

export async function atualizarCid(
  codigoRaw: string,
  patch: {
    categoria?: string;
    subcategoria?: string;
    descricaoOficial?: string;
    ativo?: boolean;
  },
  ator = "admin",
): Promise<{ success: true; record: CidRegistro } | { success: false; message: string }> {
  const codigo = normalizarCid(codigoRaw);
  const store = await hydrate();
  const idx = store.registros.findIndex((r) => r.codigo === codigo);
  if (idx < 0) {
    return { success: false, message: `CID ${codigo} não encontrado.` };
  }

  const prev = store.registros[idx]!;
  const agora = new Date().toISOString();
  const updated: CidRegistro = {
    ...prev,
    ...(patch.categoria !== undefined ? { categoria: patch.categoria.trim() } : {}),
    ...(patch.subcategoria !== undefined ? { subcategoria: patch.subcategoria.trim() } : {}),
    ...(patch.descricaoOficial !== undefined
      ? { descricaoOficial: patch.descricaoOficial.trim() }
      : {}),
    ...(patch.ativo !== undefined ? { ativo: patch.ativo } : {}),
    atualizadoEm: agora,
  };

  store.registros[idx] = updated;
  store.historico.unshift({
    id: randomBytes(8).toString("hex"),
    codigo,
    acao: "edicao",
    antes: {
      categoria: prev.categoria,
      subcategoria: prev.subcategoria,
      descricaoOficial: prev.descricaoOficial,
      ativo: prev.ativo,
    },
    depois: {
      categoria: updated.categoria,
      subcategoria: updated.subcategoria,
      descricaoOficial: updated.descricaoOficial,
      ativo: updated.ativo,
    },
    em: agora,
    ator,
  });

  await persist(store);
  return { success: true, record: updated };
}

export async function alternarStatusCid(
  codigoRaw: string,
  ativo: boolean,
  ator = "admin",
): Promise<{ success: true; record: CidRegistro } | { success: false; message: string }> {
  const codigo = normalizarCid(codigoRaw);
  const store = await hydrate();
  const idx = store.registros.findIndex((r) => r.codigo === codigo);
  if (idx < 0) {
    return { success: false, message: `CID ${codigo} não encontrado.` };
  }

  const prev = store.registros[idx]!;
  const agora = new Date().toISOString();
  const updated: CidRegistro = { ...prev, ativo, atualizadoEm: agora };
  store.registros[idx] = updated;
  store.historico.unshift({
    id: randomBytes(8).toString("hex"),
    codigo,
    acao: ativo ? "ativacao" : "desativacao",
    antes: { ativo: prev.ativo },
    depois: { ativo },
    em: agora,
    ator,
  });

  await persist(store);
  return { success: true, record: updated };
}
