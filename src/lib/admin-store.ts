import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getRedis, REDIS_KEYS } from "./redis.ts";

/** Espelho do payload de geração do PDF (evita ciclo com atestado.functions). */
export type SolicitacaoInput = {
  hospitalId?: string;
  tipoAtestado: string;
  cid: string;
  doenca: string;
  dataInicio: string;
  dataFim: string;
  horaChegada?: string;
  horaSaida?: string;
  diasAfastamento: number;
  nome: string;
  dataNascimento?: string;
  cpf: string;
  rua?: string;
  numero?: string;
  cepPaciente?: string;
  cidadePaciente?: string;
  ufPaciente?: string;
  unidadeSelecionada: {
    nome: string;
    endereco: string;
    bairro: string;
    cidade: string;
    uf: string;
    cep: string;
    telefone: string;
  };
};

export type SolicitacaoStatus = "preview" | "pago" | "entregue";

export type SolicitacaoAdmin = {
  id: string;
  criadoEm: string;
  atualizadoEm: string;
  status: SolicitacaoStatus;
  paciente: string;
  cpf: string;
  telefone: string;
  email: string;
  hospitalId: string;
  cid: string;
  doenca: string;
  dataInicio: string;
  dataFim: string;
  diasAfastamento: number;
  tokenValidacao: string;
  validacaoUrl: string;
  ip?: string;
  userAgent?: string;
  input: SolicitacaoInput;
  entregueEm?: string;
  pdfFinalGeradoEm?: string;
  /** Última etapa do funil vista por este lead (1–10). */
  ultimaEtapa?: string;
  ultimaEtapaEm?: string;
};

export type AcessoAdmin = {
  id: string;
  em: string;
  path: string;
  step?: string;
  ip?: string;
  userAgent?: string;
  cpf?: string;
};

type StoreShape = {
  solicitacoes: SolicitacaoAdmin[];
  acessos: AcessoAdmin[];
};

function emptyStore(): StoreShape {
  return { solicitacoes: [], acessos: [] };
}

const g = globalThis as typeof globalThis & {
  __meuatestadoAdmin?: StoreShape;
};

function memory(): StoreShape {
  if (!g.__meuatestadoAdmin) {
    g.__meuatestadoAdmin = emptyStore();
  }
  return g.__meuatestadoAdmin;
}

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "admin");
  return { dir: base, file: join(base, "store.json") };
}

async function loadDisk(): Promise<StoreShape | null> {
  try {
    const { file } = storePath();
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as StoreShape;
    if (!Array.isArray(parsed.solicitacoes) || !Array.isArray(parsed.acessos)) return null;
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

/** Sempre lê da fonte de verdade (Redis em produção). */
async function hydrate(): Promise<StoreShape> {
  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<StoreShape>(REDIS_KEYS.admin);
      const store =
        remote && Array.isArray(remote.solicitacoes) && Array.isArray(remote.acessos)
          ? remote
          : emptyStore();
      g.__meuatestadoAdmin = store;
      return store;
    } catch (err) {
      console.error("[admin-store] falha ao ler Redis", err);
    }
  }

  const mem = memory();
  if (mem.solicitacoes.length === 0 && mem.acessos.length === 0) {
    const disk = await loadDisk();
    if (disk) {
      mem.solicitacoes = disk.solicitacoes;
      mem.acessos = disk.acessos;
    }
  }
  return mem;
}

async function persist(store: StoreShape) {
  g.__meuatestadoAdmin = store;
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.admin, store);
      return;
    } catch (err) {
      console.error("[admin-store] falha ao gravar Redis", err);
    }
  }
  await saveDisk(store);
}

const MAX_SOLICITACOES = 2000;
const MAX_ACESSOS = 3000;

function cpfDigits(cpf: string) {
  return cpf.replace(/\D/g, "");
}

/** Lead ainda sem prévia/token — candidato a merge no mesmo funil. */
function isLeadIncompleto(s: SolicitacaoAdmin) {
  return !s.tokenValidacao && s.status === "preview";
}

function isPayloadCompleto(
  dados: Pick<SolicitacaoAdmin, "tokenValidacao" | "cid"> & { pdfFinalGeradoEm?: string },
) {
  return Boolean(dados.tokenValidacao && dados.cid) || Boolean(dados.pdfFinalGeradoEm);
}

export async function registrarAcesso(dados: Omit<AcessoAdmin, "id" | "em">) {
  const store = await hydrate();
  const agora = new Date().toISOString();
  const cpf = dados.cpf ? cpfDigits(dados.cpf) : "";
  store.acessos.unshift({
    id: randomBytes(8).toString("hex"),
    em: agora,
    ...dados,
    cpf: cpf || undefined,
  });
  if (store.acessos.length > MAX_ACESSOS) store.acessos.length = MAX_ACESSOS;

  // Atualiza última etapa do lead mais recente (mesmo CPF ou mesmo IP incompleto)
  const step = dados.step || undefined;
  if (step || dados.path) {
    let alvo: SolicitacaoAdmin | undefined;
    if (cpf.length === 11) {
      alvo = store.solicitacoes.find((s) => cpfDigits(s.cpf) === cpf);
    }
    if (!alvo && dados.ip) {
      alvo = store.solicitacoes.find(
        (s) => s.ip === dados.ip && (isLeadIncompleto(s) || !s.ultimaEtapa),
      );
    }
    if (alvo) {
      alvo.ultimaEtapa = step || alvo.ultimaEtapa;
      alvo.ultimaEtapaEm = agora;
      alvo.atualizadoEm = agora;
    }
  }

  await persist(store);
}

export async function salvarSolicitacao(
  dados: Omit<SolicitacaoAdmin, "id" | "criadoEm" | "atualizadoEm" | "status"> & {
    status?: SolicitacaoStatus;
  },
): Promise<SolicitacaoAdmin> {
  const store = await hydrate();
  const agora = new Date().toISOString();
  const cpf = cpfDigits(dados.cpf);
  const completo = isPayloadCompleto(dados);

  // Lead parcial: atualiza só o incompleto mais recente do CPF (não apaga atestados já gerados)
  if (!completo) {
    const idxIncompleto = store.solicitacoes.findIndex(
      (s) => cpfDigits(s.cpf) === cpf && isLeadIncompleto(s),
    );
    if (idxIncompleto >= 0) {
      const prev = store.solicitacoes[idxIncompleto];
      const registro: SolicitacaoAdmin = {
        ...prev,
        atualizadoEm: agora,
        paciente: dados.paciente || prev.paciente,
        cpf,
        telefone: dados.telefone || prev.telefone || "",
        email: dados.email || prev.email || "",
        hospitalId: dados.hospitalId || prev.hospitalId,
        ip: dados.ip || prev.ip,
        userAgent: dados.userAgent || prev.userAgent,
        input: dados.input?.cid ? dados.input : prev.input,
      };
      store.solicitacoes.splice(idxIncompleto, 1);
      store.solicitacoes.unshift(registro);
      await persist(store);
      return registro;
    }
  } else {
    // Prévia/manual completo: promove lead incompleto do mesmo funil; senão CRIA novo registro
    // (não substitui atestados anteriores do mesmo CPF)
    const idxIncompleto = store.solicitacoes.findIndex(
      (s) => cpfDigits(s.cpf) === cpf && isLeadIncompleto(s),
    );
    if (idxIncompleto >= 0) {
      const prev = store.solicitacoes[idxIncompleto];
      const registro: SolicitacaoAdmin = {
        ...prev,
        atualizadoEm: agora,
        status: dados.status ?? "preview",
        paciente: dados.paciente || prev.paciente,
        cpf,
        telefone: dados.telefone || prev.telefone || "",
        email: dados.email || prev.email || "",
        hospitalId: dados.hospitalId || prev.hospitalId,
        cid: dados.cid || prev.cid,
        doenca: dados.doenca || prev.doenca,
        dataInicio: dados.dataInicio || prev.dataInicio,
        dataFim: dados.dataFim || prev.dataFim,
        diasAfastamento: dados.diasAfastamento || prev.diasAfastamento,
        tokenValidacao: dados.tokenValidacao,
        validacaoUrl: dados.validacaoUrl,
        ip: dados.ip || prev.ip,
        userAgent: dados.userAgent || prev.userAgent,
        input: dados.input?.cid ? dados.input : prev.input,
        pdfFinalGeradoEm: dados.pdfFinalGeradoEm ?? prev.pdfFinalGeradoEm,
        entregueEm: dados.entregueEm ?? prev.entregueEm,
        ultimaEtapa: dados.ultimaEtapa ?? prev.ultimaEtapa ?? "8",
        ultimaEtapaEm: agora,
      };
      store.solicitacoes.splice(idxIncompleto, 1);
      store.solicitacoes.unshift(registro);
      await persist(store);
      return registro;
    }
  }

  const registro: SolicitacaoAdmin = {
    id: randomBytes(10).toString("hex"),
    criadoEm: agora,
    atualizadoEm: agora,
    status: dados.status ?? "preview",
    paciente: dados.paciente,
    cpf,
    telefone: dados.telefone || "",
    email: dados.email || "",
    hospitalId: dados.hospitalId,
    cid: dados.cid,
    doenca: dados.doenca,
    dataInicio: dados.dataInicio,
    dataFim: dados.dataFim,
    diasAfastamento: dados.diasAfastamento,
    tokenValidacao: dados.tokenValidacao,
    validacaoUrl: dados.validacaoUrl,
    ip: dados.ip,
    userAgent: dados.userAgent,
    input: dados.input,
    pdfFinalGeradoEm: dados.pdfFinalGeradoEm,
    entregueEm: dados.entregueEm,
    ultimaEtapa: dados.ultimaEtapa ?? (completo ? "8" : "3"),
    ultimaEtapaEm: agora,
  };
  store.solicitacoes.unshift(registro);
  if (store.solicitacoes.length > MAX_SOLICITACOES) store.solicitacoes.length = MAX_SOLICITACOES;
  await persist(store);
  return registro;
}

/** Lead parcial (formulário de dados pessoais, antes da prévia). */
export async function salvarLeadParcial(dados: {
  paciente: string;
  cpf: string;
  telefone: string;
  email: string;
  hospitalId?: string;
  ip?: string;
  userAgent?: string;
}): Promise<SolicitacaoAdmin> {
  const cpf = dados.cpf.replace(/\D/g, "");
  return salvarSolicitacao({
    paciente: dados.paciente.trim(),
    cpf,
    telefone: dados.telefone.replace(/\D/g, ""),
    email: dados.email.trim(),
    hospitalId: dados.hospitalId || "",
    cid: "",
    doenca: "",
    dataInicio: "",
    dataFim: "",
    diasAfastamento: 0,
    tokenValidacao: "",
    validacaoUrl: "",
    ip: dados.ip,
    userAgent: dados.userAgent,
    // status omitido → preserva pago/entregue no upsert
    input: {
      tipoAtestado: "Atestado para Trabalho",
      cid: "A09",
      doenca: "",
      dataInicio: new Date().toISOString().slice(0, 10),
      dataFim: new Date().toISOString().slice(0, 10),
      diasAfastamento: 1,
      nome: dados.paciente.trim(),
      cpf,
      hospitalId: dados.hospitalId || "",
      unidadeSelecionada: {
        nome: "",
        endereco: "",
        bairro: "",
        cidade: "",
        uf: "",
        cep: "",
        telefone: "",
      },
    },
  });
}

export async function listarSolicitacoes(): Promise<SolicitacaoAdmin[]> {
  const store = await hydrate();
  return store.solicitacoes;
}

export async function listarAcessos(limit = 200): Promise<AcessoAdmin[]> {
  const store = await hydrate();
  return store.acessos.slice(0, limit);
}

export async function buscarSolicitacao(id: string): Promise<SolicitacaoAdmin | null> {
  const store = await hydrate();
  return store.solicitacoes.find((s) => s.id === id) ?? null;
}

export async function atualizarSolicitacao(
  id: string,
  patch: Partial<Pick<SolicitacaoAdmin, "status" | "entregueEm" | "pdfFinalGeradoEm" | "atualizadoEm">>,
): Promise<SolicitacaoAdmin | null> {
  const store = await hydrate();
  const idx = store.solicitacoes.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  store.solicitacoes[idx] = {
    ...store.solicitacoes[idx],
    ...patch,
    atualizadoEm: new Date().toISOString(),
  };
  await persist(store);
  return store.solicitacoes[idx];
}

export async function excluirSolicitacao(id: string): Promise<boolean> {
  const store = await hydrate();
  const idx = store.solicitacoes.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  store.solicitacoes.splice(idx, 1);
  await persist(store);
  return true;
}

/** Marca como pago a solicitação mais recente (preview) com o CPF informado. */
export async function marcarPagoPorCpf(cpfRaw: string): Promise<SolicitacaoAdmin | null> {
  const cpf = cpfRaw.replace(/\D/g, "");
  if (cpf.length !== 11) return null;
  const store = await hydrate();
  const candidatas = store.solicitacoes
    .filter((s) => s.cpf.replace(/\D/g, "") === cpf)
    .sort((a, b) => (a.criadoEm < b.criadoEm ? 1 : -1));
  const alvo =
    candidatas.find((s) => s.status === "preview") ||
    candidatas.find((s) => s.status !== "entregue") ||
    candidatas[0];
  if (!alvo) return null;
  if (alvo.status === "pago" || alvo.status === "entregue") return alvo;
  return atualizarSolicitacao(alvo.id, { status: "pago" });
}

/**
 * Acesso dinâmico evita que o bundler substitua process.env.FOO por
 * `undefined` no build — o que fazia a sessão ser assinada com um
 * segredo e validada com outro (login ok → painel joga fora).
 */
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

export function adminPassword() {
  return readEnv("ADMIN_PASSWORD") || "Jaogay123";
}

/** Segredo fixo de app + env: nunca depende de inlining no build. */
function sessionSecret() {
  const fromEnv =
    readEnv("ADMIN_SESSION_SECRET") ||
    readEnv("VALIDACAO_SECRET") ||
    readEnv("ADMIN_PASSWORD");
  // Sufixo evita colisão com assinatura de validação de PDF
  return `${fromEnv || "Jaogay123"}:meuatestado-admin-v1`;
}

function b64url(buf: Buffer | string) {
  const b = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return b.toString("base64url");
}

function sign(body: string) {
  return createHmac("sha256", sessionSecret()).update(body).digest("base64url");
}

export function criarSessaoAdmin(): string {
  const body = b64url(JSON.stringify({ exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }));
  return `${body}.${sign(body)}`;
}

export function validarSessaoAdmin(token: string | undefined | null): boolean {
  if (!token) return false;
  const i = token.lastIndexOf(".");
  if (i <= 0) return false;
  const body = token.slice(0, i);
  const sig = token.slice(i + 1);
  const expected = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return false;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { exp: number };
    return typeof payload.exp === "number" && payload.exp > Date.now();
  } catch {
    return false;
  }
}

export function verificarSenhaAdmin(senha: string): boolean {
  const expected = Buffer.from(adminPassword());
  const got = Buffer.from(senha.trim());
  if (expected.length !== got.length) return false;
  return timingSafeEqual(expected, got);
}
