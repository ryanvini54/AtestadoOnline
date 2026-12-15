import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listarSolicitacoes } from "./admin-store.ts";
import { medicoParaHospital, formatarCrmMedico } from "./medico-atestado.ts";
import { getRedis, REDIS_KEYS } from "./redis.ts";

export type ValidacaoAtestado = {
  token: string;
  paciente: string;
  cpf: string;
  cidade: string;
  cid: string;
  doenca: string;
  dataAtendimento: string;
  periodoAfastamento: string;
  medico: string;
  crm: string;
  dataEmissao: string;
  criadoEm: string;
};

/** Payload compacto — só para tokens longos antigos (compat). */
type PayloadCompacto = {
  v: 1;
  p: string;
  c: string;
  ci: string;
  cid: string;
  d: string;
  da: string;
  pe: string;
  m: string;
  crm: string;
  de: string;
  ce: string;
};

type StoreShape = {
  byToken: Record<string, ValidacaoAtestado>;
};

const g = globalThis as typeof globalThis & {
  __meuatestadoValidacoes?: StoreShape;
};

const MAX_VALIDACOES = 2000;

function memory(): StoreShape {
  if (!g.__meuatestadoValidacoes) {
    g.__meuatestadoValidacoes = { byToken: {} };
  }
  return g.__meuatestadoValidacoes;
}

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "admin");
  return { dir: base, file: join(base, "validacoes.json") };
}

async function loadDisk(): Promise<StoreShape | null> {
  try {
    const { file } = storePath();
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as StoreShape;
    if (!parsed?.byToken || typeof parsed.byToken !== "object") return null;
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
    /* sem disco */
  }
}

async function hydrate(): Promise<StoreShape> {
  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<StoreShape>(REDIS_KEYS.validacoes);
      const store =
        remote && remote.byToken && typeof remote.byToken === "object" ? remote : { byToken: {} };
      g.__meuatestadoValidacoes = store;
      return store;
    } catch (err) {
      console.error("[validacao-store] falha ao ler Redis", err);
    }
  }

  const mem = memory();
  if (Object.keys(mem.byToken).length === 0) {
    const disk = await loadDisk();
    if (disk) mem.byToken = disk.byToken;
  }
  return mem;
}

async function persistir(registro: ValidacaoAtestado) {
  const store = await hydrate();
  store.byToken[registro.token] = registro;
  const keys = Object.keys(store.byToken);
  if (keys.length > MAX_VALIDACOES) {
    const ordenadas = keys
      .map((k) => ({ k, em: store.byToken[k]?.criadoEm || "" }))
      .sort((a, b) => a.em.localeCompare(b.em));
    for (const { k } of ordenadas.slice(0, keys.length - MAX_VALIDACOES)) {
      delete store.byToken[k];
    }
  }
  g.__meuatestadoValidacoes = store;
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.validacoes, store);
      return;
    } catch (err) {
      console.error("[validacao-store] falha ao gravar Redis", err);
    }
  }
  await saveDisk(store);
}

function readEnv(key: string): string | undefined {
  try {
    const v = process.env[key];
    if (typeof v !== "string") return undefined;
    const t = v.trim().replace(/^["']|["']$/g, "");
    return t || undefined;
  } catch {
    return undefined;
  }
}

function secret() {
  const configured = readEnv("VALIDACAO_SECRET");
  if (process.env.NODE_ENV === "production") {
    return configured && Buffer.byteLength(configured, "utf8") >= 32 ? configured : null;
  }

  return configured || readEnv("APP_URL") || readEnv("VITE_APP_URL") || "dev-only-change-me";
}

function b64url(buf: Buffer | string) {
  const b = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return b.toString("base64url");
}

function sign(body: string) {
  const key = secret();
  if (!key) return null;
  return createHmac("sha256", key).update(body).digest("base64url");
}

function verify(body: string, sig: string) {
  const signature = sign(body);
  if (!signature) return false;
  const expected = Buffer.from(signature);
  const got = Buffer.from(sig);
  if (expected.length !== got.length) return false;
  return timingSafeEqual(expected, got);
}

function unpack(p: PayloadCompacto, token: string): ValidacaoAtestado {
  return {
    token,
    paciente: p.p,
    cpf: p.c,
    cidade: p.ci,
    cid: p.cid,
    doenca: p.d,
    dataAtendimento: p.da,
    periodoAfastamento: p.pe,
    medico: p.m,
    crm: p.crm,
    dataEmissao: p.de,
    criadoEm: p.ce,
  };
}

function novoTokenCurto() {
  // ~10 chars — URL curta e QR mais limpo
  return randomBytes(7).toString("base64url");
}

function formatarDataBr(iso: string) {
  if (/^\d{2}\/\d{2}\/\d{4}/.test(iso)) return iso;
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export async function salvarValidacao(
  dados: Omit<ValidacaoAtestado, "token" | "criadoEm">,
): Promise<ValidacaoAtestado> {
  const criadoEm = new Date().toISOString();
  let token = novoTokenCurto();
  const store = await hydrate();
  // evita colisão rara
  while (store.byToken[token]) token = novoTokenCurto();

  const registro: ValidacaoAtestado = {
    ...dados,
    token,
    criadoEm,
  };
  await persistir(registro);
  return registro;
}

function buscarLegacyAssinado(token: string): ValidacaoAtestado | null {
  const i = token.lastIndexOf(".");
  if (i <= 0) return null;
  const body = token.slice(0, i);
  const sig = token.slice(i + 1);
  if (!body || !sig || !/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(sig)) {
    return null;
  }
  if (!verify(body, sig)) return null;
  try {
    const raw = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as PayloadCompacto;
    if (raw?.v !== 1 || typeof raw.p !== "string") return null;
    return unpack(raw, token);
  } catch {
    return null;
  }
}

/** Corrige médico/CRM de registros antigos conforme o hospital do lead. */
async function sincronizarMedicoComLead(registro: ValidacaoAtestado): Promise<ValidacaoAtestado> {
  try {
    const leads = await listarSolicitacoes();
    const lead =
      leads.find((s) => s.tokenValidacao === registro.token) ||
      leads.find(
        (s) =>
          s.cpf === registro.cpf &&
          s.paciente.trim().toLowerCase() === registro.paciente.trim().toLowerCase(),
      );
    if (!lead) return registro;

    const hospitalId = lead.hospitalId || lead.input?.hospitalId;
    const medico = medicoParaHospital(hospitalId);
    const uf = (lead.input?.ufPaciente || "").toUpperCase();
    const crm = formatarCrmMedico(medico, uf);
    if (registro.medico === medico.nome && registro.crm === crm) return registro;

    const atualizado: ValidacaoAtestado = {
      ...registro,
      medico: medico.nome,
      crm,
    };
    // Só persiste tokens curtos (não JWT legado no QR)
    if (!registro.token.includes(".")) {
      await persistir(atualizado);
    }
    return atualizado;
  } catch {
    return registro;
  }
}

function registroFromLead(
  token: string,
  lead: Awaited<ReturnType<typeof listarSolicitacoes>>[number],
): ValidacaoAtestado {
  const uf = (lead.input?.ufPaciente || "").toUpperCase();
  const cidade = [lead.input?.cidadePaciente, uf].filter(Boolean).join(" - ") || "-";
  const medico = medicoParaHospital(lead.hospitalId || lead.input?.hospitalId);
  return {
    token,
    paciente: lead.paciente,
    cpf: lead.cpf,
    cidade,
    cid: lead.cid,
    doenca: lead.doenca,
    dataAtendimento: formatarDataBr(lead.dataInicio),
    periodoAfastamento: lead.diasAfastamento === 1 ? "1 dia(s)" : `${lead.diasAfastamento} dia(s)`,
    medico: medico.nome,
    crm: formatarCrmMedico(medico, uf),
    dataEmissao: `${formatarDataBr(lead.dataInicio)} às ${lead.input?.horaChegada || "00:00"}`,
    criadoEm: lead.criadoEm,
  };
}

export async function buscarValidacao(token: string): Promise<ValidacaoAtestado | null> {
  if (!token || token.length < 6) return null;

  // Links antigos (JWT no QR) continuam válidos — e médico é corrigido se houver lead
  if (token.includes(".")) {
    const legacy = buscarLegacyAssinado(token);
    if (!legacy) return null;
    return sincronizarMedicoComLead(legacy);
  }

  if (!/^[A-Za-z0-9_-]{6,24}$/.test(token)) return null;

  const store = await hydrate();
  const direto = store.byToken[token];
  if (direto) return sincronizarMedicoComLead(direto);

  // Fallback: lead no painel admin (mesmo token)
  try {
    const leads = await listarSolicitacoes();
    const lead = leads.find((s) => s.tokenValidacao === token);
    if (!lead) return null;
    const registro = registroFromLead(token, lead);
    await persistir(registro);
    return registro;
  } catch {
    return null;
  }
}
