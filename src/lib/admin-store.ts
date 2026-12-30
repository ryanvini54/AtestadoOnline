import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getRedis, REDIS_KEYS } from "./redis.ts";

/** Espelho do payload de geração do PDF (evita ciclo com atestado.functions). */
export type SolicitacaoInput = {
  hospitalId?: string;
  modeloPdf?: "hospital" | "meuatestado";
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

export type SolicitacaoStatus = "preview" | "pago" | "entregue" | "cancelado";

export type EventoOperacional = {
  id: string;
  tipo: string;
  resumo: string;
  referenciaId?: string;
  actorId?: string;
  actorNome?: string;
  actorEmail?: string;
  actorRole?: "owner" | "vendedor" | "sistema";
  status?: "ok" | "erro" | "aviso";
  detalhes?: string;
  ip?: string;
  em: string;
};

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
  recuperacaoConsentidaEm?: string;
  analyticsSessionHash?: string;
  /** Identificação do vendedor/sub-admin que gerou este registro (ausente = site/admin principal). */
  criadoPorId?: string;
  criadoPorNome?: string;
  criadoPorEmail?: string;
};

export type AcessoAdmin = {
  id: string;
  em: string;
  path: string;
  step?: string;
  sessionHash: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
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
      const [remote, analytics] = await Promise.all([
        redis.get<StoreShape>(REDIS_KEYS.admin),
        redis.get<AcessoAdmin[]>(REDIS_KEYS.analytics),
      ]);
      const store =
        remote && Array.isArray(remote.solicitacoes) && Array.isArray(remote.acessos)
          ? remote
          : emptyStore();
      const tinhaAcessosAntigos = store.acessos.length > 0;
      store.acessos = Array.isArray(analytics) ? analytics : [];
      g.__meuatestadoAdmin = store;
      if (tinhaAcessosAntigos) await persist(store);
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
      await redis.set(REDIS_KEYS.admin, { ...store, acessos: [] });
      const latestEvent = store.acessos.reduce(
        (latest, event) => Math.max(latest, Date.parse(event.em) || 0),
        0,
      );
      const expiresInSeconds = Math.ceil(
        (latestEvent + ANALYTICS_RETENTION_MS - Date.now()) / 1000,
      );
      if (expiresInSeconds > 0 && store.acessos.length) {
        await redis.set(REDIS_KEYS.analytics, store.acessos, { ex: expiresInSeconds });
      } else {
        await redis.del(REDIS_KEYS.analytics);
      }
      return;
    } catch (err) {
      console.error("[admin-store] falha ao gravar Redis", err);
    }
  }
  await saveDisk(store);
}

const MAX_SOLICITACOES = 2000;
const MAX_ACESSOS = 20_000;
const ANALYTICS_RETENTION_MS = 60 * 24 * 60 * 60 * 1000;

function cpfDigits(cpf: string) {
  return cpf.replace(/\D/g, "");
}

export function isRetainedAnalyticsEvent(event: AcessoAdmin, now = Date.now()) {
  const timestamp = Date.parse(event.em);
  return (
    typeof event.sessionHash === "string" &&
    /^[a-f0-9]{64}$/i.test(event.sessionHash) &&
    Number.isFinite(timestamp) &&
    timestamp >= now - ANALYTICS_RETENTION_MS
  );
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
  store.acessos = store.acessos.filter((event) => isRetainedAnalyticsEvent(event));
  store.acessos = store.acessos.filter(
    (event) => event.sessionHash !== dados.sessionHash || event.step !== dados.step,
  );
  store.acessos.unshift({
    id: randomBytes(8).toString("hex"),
    em: agora,
    ...dados,
  });
  if (store.acessos.length > MAX_ACESSOS) store.acessos.length = MAX_ACESSOS;

  // Only link a pseudonymous session to a lead when recovery contact was separately authorized.
  const step = dados.step || undefined;
  if (step || dados.path) {
    const alvo = store.solicitacoes.find(
      (s) => Boolean(s.recuperacaoConsentidaEm) && s.analyticsSessionHash === dados.sessionHash,
    );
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
        recuperacaoConsentidaEm: dados.recuperacaoConsentidaEm ?? prev.recuperacaoConsentidaEm,
        analyticsSessionHash: dados.analyticsSessionHash ?? prev.analyticsSessionHash,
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
        criadoPorId: dados.criadoPorId ?? prev.criadoPorId,
        criadoPorNome: dados.criadoPorNome ?? prev.criadoPorNome,
        criadoPorEmail: dados.criadoPorEmail ?? prev.criadoPorEmail,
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
    recuperacaoConsentidaEm: dados.recuperacaoConsentidaEm,
    analyticsSessionHash: dados.analyticsSessionHash,
    input: dados.input,
    pdfFinalGeradoEm: dados.pdfFinalGeradoEm,
    entregueEm: dados.entregueEm,
    ultimaEtapa: dados.ultimaEtapa ?? (completo ? "8" : "3"),
    ultimaEtapaEm: agora,
    criadoPorId: dados.criadoPorId,
    criadoPorNome: dados.criadoPorNome,
    criadoPorEmail: dados.criadoPorEmail,
  };
  store.solicitacoes.unshift(registro);
  if (store.solicitacoes.length > MAX_SOLICITACOES) store.solicitacoes.length = MAX_SOLICITACOES;
  await persist(store);
  return registro;
}

export async function listarSolicitacoes(): Promise<SolicitacaoAdmin[]> {
  const store = await hydrate();
  return store.solicitacoes;
}

export async function listarAcessos(limit = 200): Promise<AcessoAdmin[]> {
  const store = await hydrate();
  const retained = store.acessos.filter((event) => isRetainedAnalyticsEvent(event));
  if (retained.length !== store.acessos.length) {
    store.acessos = retained;
    await persist(store);
  }
  return store.acessos.slice(0, limit);
}

export async function buscarSolicitacao(id: string): Promise<SolicitacaoAdmin | null> {
  const store = await hydrate();
  return store.solicitacoes.find((s) => s.id === id) ?? null;
}

export async function atualizarSolicitacao(
  id: string,
  patch: Partial<
    Pick<
      SolicitacaoAdmin,
      | "status"
      | "entregueEm"
      | "pdfFinalGeradoEm"
      | "atualizadoEm"
      | "criadoPorId"
      | "criadoPorNome"
      | "criadoPorEmail"
      | "paciente"
      | "cpf"
      | "telefone"
      | "email"
      | "hospitalId"
      | "cid"
      | "doenca"
      | "dataInicio"
      | "dataFim"
      | "diasAfastamento"
      | "tokenValidacao"
      | "validacaoUrl"
      | "input"
    >
  >,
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

export async function revogarConsentimentoRecuperacao(id: string): Promise<boolean> {
  const store = await hydrate();
  const lead = store.solicitacoes.find((solicitacao) => solicitacao.id === id);
  if (!lead || !lead.recuperacaoConsentidaEm) return false;

  const sessionHash = lead.analyticsSessionHash;
  delete lead.recuperacaoConsentidaEm;
  delete lead.analyticsSessionHash;
  if (sessionHash) {
    store.acessos = store.acessos.filter((event) => event.sessionHash !== sessionHash);
  }
  await persist(store);
  return true;
}

export async function removerEventosAnalyticsSession(sessionHash: string) {
  const store = await hydrate();
  const hasAccessEvents = store.acessos.some((event) => event.sessionHash === sessionHash);
  const linkedLeads = store.solicitacoes.filter(
    (lead) => lead.analyticsSessionHash === sessionHash,
  );
  if (!hasAccessEvents && linkedLeads.length === 0) return;

  store.acessos = store.acessos.filter((event) => event.sessionHash !== sessionHash);
  for (const lead of linkedLeads) delete lead.analyticsSessionHash;
  await persist(store);
}

export function mascararCpfAdmin(cpf: string): string {
  const d = cpf.replace(/\D/g, "");
  if (d.length !== 11) return "—";
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

const MAX_EVENTOS_ADMIN = 2000;
const globalEventosStore = globalThis as typeof globalThis & {
  __meuatestadoEventosAdmin?: EventoOperacional[];
};

export async function registrarEventoOperacional(dados: Omit<EventoOperacional, "id" | "em">) {
  const evento: EventoOperacional = {
    id: randomBytes(8).toString("hex"),
    em: new Date().toISOString(),
    tipo: dados.tipo,
    resumo: dados.resumo,
    ...(dados.referenciaId ? { referenciaId: dados.referenciaId } : {}),
    ...(dados.actorId ? { actorId: dados.actorId } : {}),
    ...(dados.actorNome ? { actorNome: dados.actorNome } : {}),
    ...(dados.actorEmail ? { actorEmail: dados.actorEmail } : {}),
    ...(dados.actorRole ? { actorRole: dados.actorRole } : {}),
    ...(dados.status ? { status: dados.status } : {}),
    ...(dados.detalhes ? { detalhes: dados.detalhes } : {}),
    ...(dados.ip ? { ip: dados.ip } : {}),
  };

  const mem = (globalEventosStore.__meuatestadoEventosAdmin ??= []);
  const redis = getRedis();
  if (redis) {
    try {
      const atual = (await redis.get<EventoOperacional[]>(REDIS_KEYS.eventosAdmin)) ?? [];
      const lista = Array.isArray(atual) ? [evento, ...atual] : [evento];
      if (lista.length > MAX_EVENTOS_ADMIN) lista.length = MAX_EVENTOS_ADMIN;
      globalEventosStore.__meuatestadoEventosAdmin = lista;
      await redis.set(REDIS_KEYS.eventosAdmin, lista);
      return evento;
    } catch (err) {
      console.error("[admin-store] falha ao gravar eventos operacionais no Redis", err);
    }
  }

  mem.unshift(evento);
  if (mem.length > MAX_EVENTOS_ADMIN) mem.length = MAX_EVENTOS_ADMIN;
  return evento;
}

export async function listarEventosOperacionais(limit = 30): Promise<EventoOperacional[]> {
  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<EventoOperacional[]>(REDIS_KEYS.eventosAdmin);
      if (Array.isArray(remote)) {
        globalEventosStore.__meuatestadoEventosAdmin = remote;
        return remote.slice(0, limit);
      }
    } catch (err) {
      console.error("[admin-store] falha ao ler eventos operacionais no Redis", err);
    }
  }
  return (globalEventosStore.__meuatestadoEventosAdmin ?? []).slice(0, limit);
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

function adminPassword() {
  const password = readEnv("ADMIN_PASSWORD");
  const minimumLength = process.env.NODE_ENV === "development" ? 1 : 12;
  return password && password.length >= minimumLength ? password : undefined;
}

function sessionSecret() {
  const secret = readEnv("ADMIN_SESSION_SECRET");
  return secret && Buffer.byteLength(secret, "utf8") >= 32 ? secret : undefined;
}

export function adminAuthConfigured() {
  const password = adminPassword();
  const secret = sessionSecret();
  return Boolean(password && secret && password !== secret);
}

function b64url(buf: Buffer | string) {
  const b = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return b.toString("base64url");
}

function sign(body: string) {
  const secret = sessionSecret();
  if (!secret) throw new Error("Autenticação administrativa não configurada.");
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export type AdminSessionRole = "owner" | "vendedor";

export type DecodedAdminSession = {
  role: AdminSessionRole;
  uid: string;
  tv?: number;
  exp: number;
};

export function criarSessaoAdmin(): string {
  if (!adminAuthConfigured()) {
    throw new Error("Autenticação administrativa não configurada.");
  }
  const body = b64url(
    JSON.stringify({
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      role: "owner" as const,
      uid: "owner",
    }),
  );
  return `${body}.${sign(body)}`;
}

export function criarSessaoSubAdmin(user: { id: string; tokenVersion: number }): string {
  const secret = sessionSecret();
  if (!secret) {
    throw new Error("Autenticação administrativa não configurada.");
  }
  const body = b64url(
    JSON.stringify({
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      role: "vendedor" as const,
      uid: user.id,
      tv: user.tokenVersion,
    }),
  );
  return `${body}.${sign(body)}`;
}

export function decodificarSessaoAdmin(token: string | undefined | null): DecodedAdminSession | null {
  if (!token || !sessionSecret()) return null;
  const i = token.lastIndexOf(".");
  if (i <= 0) return null;
  const body = token.slice(0, i);
  const sig = token.slice(i + 1);
  const expected = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      exp?: number;
      role?: string;
      uid?: string;
      tv?: number;
    };
    if (typeof payload.exp !== "number" || payload.exp <= Date.now()) return null;
    if (payload.role === "vendedor") {
      if (typeof payload.uid !== "string" || !payload.uid) return null;
      return {
        role: "vendedor",
        uid: payload.uid,
        tv: typeof payload.tv === "number" ? payload.tv : 0,
        exp: payload.exp,
      };
    }
    return { role: "owner", uid: "owner", exp: payload.exp };
  } catch {
    return null;
  }
}

export function validarSessaoAdmin(token: string | undefined | null): boolean {
  if (!adminAuthConfigured()) return false;
  const decoded = decodificarSessaoAdmin(token);
  return decoded !== null && decoded.role === "owner";
}

export function verificarSenhaAdmin(senha: string): boolean {
  const password = adminPassword();
  if (!password || !adminAuthConfigured()) return false;
  const expected = createHash("sha256").update(password).digest();
  const got = createHash("sha256").update(senha.trim()).digest();
  return timingSafeEqual(expected, got);
}
