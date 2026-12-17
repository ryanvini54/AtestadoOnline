import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listarSolicitacoes } from "./admin-store.ts";
import { medicoParaHospital, formatarCrmMedico } from "./medico-atestado.ts";
import { getRedis, REDIS_KEYS } from "./redis.ts";
import { consumeVerificationAttempt } from "./verification-rate-limit.ts";

export type VerificationState =
  | "valid"
  | "revoked"
  | "expired"
  | "not_found"
  | "invalid"
  | "verification_unavailable";

export type DigitalSignatureStatus = "platform_integrity_only" | "icp_brasil_verified" | "none";

export type VerificationAssertions = {
  documentExists: boolean;
  issuerVerified: boolean;
  integrityValid: boolean;
  digitalSignatureStatus: DigitalSignatureStatus;
  documentActive: boolean;
};

export type ValidacaoAtestado = {
  token: string;
  documentCode?: string;
  tokenHash?: string;
  integrityHash?: string;
  status?: "valid" | "revoked" | "expired";
  revokedAt?: string;
  revocationReason?: string;
  expiresAt?: string;
  hospital?: string;
  digitalSignatureStatus?: DigitalSignatureStatus;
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

export type PublicVerifiedDocument = {
  documentCode: string;
  paciente: string;
  cpfMascarado: string;
  cidade: string;
  hospital?: string;
  dataAtendimento: string;
  periodoAfastamento: string;
  medico: string;
  crm: string;
  dataEmissao: string;
  integrityHash: string;
  digitalSignatureLabel: string;
  revokedAt?: string;
  revocationReason?: string;
  expiresAt?: string;
};

export type PublicVerificationResult = {
  state: VerificationState;
  verifiedAt: string;
  retryAfterSeconds?: number;
  assertions: VerificationAssertions;
  document?: PublicVerifiedDocument;
};

export type VerificationAuditEntry = {
  id: string;
  documentCode?: string;
  lookupType: "qr" | "code";
  resultStatus: VerificationState;
  ipHash: string;
  verifiedAt: string;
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

type V2StoreShape = {
  byTokenHash: Record<string, ValidacaoAtestado>;
  codeToHash: Record<string, string>;
};

const g = globalThis as typeof globalThis & {
  __meuatestadoValidacoes?: StoreShape;
  __meuatestadoValidacoesV2?: V2StoreShape;
  __meuatestadoValidacaoAudit?: VerificationAuditEntry[];
};

const MAX_VALIDACOES = 2000;
const MAX_AUDIT_ENTRIES = 1000;
const TOKEN_REGEX = /^[A-Za-z0-9_-]{6,64}$/;
const DOC_CODE_REGEX = /^MA-\d{4}-[A-F0-9]{6,12}$/i;

function memory(): StoreShape {
  if (!g.__meuatestadoValidacoes) {
    g.__meuatestadoValidacoes = { byToken: {} };
  }
  return g.__meuatestadoValidacoes;
}

function memoryV2(): V2StoreShape {
  if (!g.__meuatestadoValidacoesV2) {
    g.__meuatestadoValidacoesV2 = { byTokenHash: {}, codeToHash: {} };
  }
  return g.__meuatestadoValidacoesV2;
}

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "admin");
  return {
    dir: base,
    file: join(base, "validacoes.json"),
    fileV2: join(base, "validacoes-v2.json"),
  };
}

export function hashVerificationToken(token: string): string {
  return createHash("sha256").update(token.trim()).digest("hex");
}

export function mascararCpfPublico(cpf: string): string {
  const d = cpf.replace(/\D/g, "");
  if (d.length !== 11) return "***.***.***-**";
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

export function computeDocumentIntegrityHash(
  doc: Pick<
    ValidacaoAtestado,
    | "documentCode"
    | "paciente"
    | "cpf"
    | "cidade"
    | "dataAtendimento"
    | "periodoAfastamento"
    | "medico"
    | "crm"
    | "dataEmissao"
    | "criadoEm"
  >,
): string {
  const canonical = JSON.stringify({
    documentCode: doc.documentCode || "",
    paciente: doc.paciente.trim(),
    cpfHash: createHash("sha256").update(doc.cpf.replace(/\D/g, "")).digest("hex"),
    cidade: doc.cidade.trim(),
    dataAtendimento: doc.dataAtendimento,
    periodoAfastamento: doc.periodoAfastamento,
    medico: doc.medico.trim(),
    crm: doc.crm.trim(),
    dataEmissao: doc.dataEmissao,
    criadoEm: doc.criadoEm,
  });
  return createHash("sha256").update(canonical).digest("hex");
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

async function loadDiskV2(): Promise<V2StoreShape | null> {
  try {
    const { fileV2 } = storePath();
    const raw = await readFile(fileV2, "utf8");
    const parsed = JSON.parse(raw) as V2StoreShape;
    if (!parsed?.byTokenHash || !parsed?.codeToHash) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function saveDiskV2(store: V2StoreShape) {
  try {
    const { dir, fileV2 } = storePath();
    await mkdir(dir, { recursive: true });
    await writeFile(fileV2, JSON.stringify(store), "utf8");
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

async function persistirLegacy(registro: ValidacaoAtestado) {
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

async function persistirV2(registro: ValidacaoAtestado) {
  const tokenHash = registro.tokenHash || hashVerificationToken(registro.token);
  const documentCode = (registro.documentCode || "").toUpperCase();
  const v2 = memoryV2();
  v2.byTokenHash[tokenHash] = registro;
  if (documentCode) v2.codeToHash[documentCode] = tokenHash;

  const redis = getRedis();
  if (redis) {
    try {
      const entries: Record<string, string> = {
        [`tok:${tokenHash}`]: JSON.stringify(registro),
      };
      if (documentCode) {
        entries[`code:${documentCode}`] = tokenHash;
      }
      await redis.hset(REDIS_KEYS.validacoesV2, entries);
      return;
    } catch (err) {
      console.error("[validacao-store] falha ao gravar Redis v2", err);
    }
  }

  const disk = await loadDiskV2();
  if (disk) {
    disk.byTokenHash[tokenHash] = registro;
    if (documentCode) disk.codeToHash[documentCode] = tokenHash;
    g.__meuatestadoValidacoesV2 = disk;
    await saveDiskV2(disk);
    return;
  }
  await saveDiskV2(v2);
}

async function buscarNoV2PorToken(token: string): Promise<ValidacaoAtestado | null> {
  const tokenHash = hashVerificationToken(token);
  const redis = getRedis();
  if (redis) {
    try {
      const raw = await redis.hget<ValidacaoAtestado | string>(
        REDIS_KEYS.validacoesV2,
        `tok:${tokenHash}`,
      );
      if (raw) {
        return typeof raw === "string" ? (JSON.parse(raw) as ValidacaoAtestado) : raw;
      }
    } catch (err) {
      console.error("[validacao-store] falha ao ler Redis v2 por token", err);
    }
  }

  const v2 = memoryV2();
  if (v2.byTokenHash[tokenHash]) return v2.byTokenHash[tokenHash];
  const disk = await loadDiskV2();
  if (disk?.byTokenHash[tokenHash]) {
    g.__meuatestadoValidacoesV2 = disk;
    return disk.byTokenHash[tokenHash];
  }
  return null;
}

async function buscarNoV2PorCodigo(documentCodeRaw: string): Promise<ValidacaoAtestado | null> {
  const code = documentCodeRaw.trim().toUpperCase();
  const redis = getRedis();
  if (redis) {
    try {
      const tokenHash = await redis.hget<string>(REDIS_KEYS.validacoesV2, `code:${code}`);
      if (tokenHash) {
        const raw = await redis.hget<ValidacaoAtestado | string>(
          REDIS_KEYS.validacoesV2,
          `tok:${tokenHash}`,
        );
        if (raw) {
          return typeof raw === "string" ? (JSON.parse(raw) as ValidacaoAtestado) : raw;
        }
      }
    } catch (err) {
      console.error("[validacao-store] falha ao ler Redis v2 por código", err);
    }
  }

  const v2 = memoryV2();
  const memHash = v2.codeToHash[code];
  if (memHash && v2.byTokenHash[memHash]) return v2.byTokenHash[memHash];

  const disk = await loadDiskV2();
  if (disk) {
    g.__meuatestadoValidacoesV2 = disk;
    const diskHash = disk.codeToHash[code];
    if (diskHash && disk.byTokenHash[diskHash]) return disk.byTokenHash[diskHash];
  }
  return null;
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

function novoTokenSeguro() {
  // 192 bits de entropia (32 chars base64url) — seguro contra enumeração e limpo no QR Code
  return randomBytes(24).toString("base64url");
}

function novoDocumentCode() {
  const year = new Date().getUTCFullYear();
  return `MA-${year}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

function formatarDataBr(iso: string) {
  if (/^\d{2}\/\d{2}\/\d{4}/.test(iso)) return iso;
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export async function salvarValidacao(
  dados: Omit<ValidacaoAtestado, "token" | "criadoEm"> & {
    expiresAt?: string;
    hospital?: string;
  },
): Promise<ValidacaoAtestado> {
  const criadoEm = new Date().toISOString();
  let token = novoTokenSeguro();
  const store = await hydrate();
  while (store.byToken[token] || (await buscarNoV2PorToken(token))) {
    token = novoTokenSeguro();
  }

  const documentCode = dados.documentCode || novoDocumentCode();
  const tokenHash = hashVerificationToken(token);
  const baseRegistro: ValidacaoAtestado = {
    ...dados,
    token,
    documentCode,
    tokenHash,
    status: "valid",
    digitalSignatureStatus: dados.digitalSignatureStatus || "platform_integrity_only",
    criadoEm,
  };
  baseRegistro.integrityHash = computeDocumentIntegrityHash(baseRegistro);

  await persistirV2(baseRegistro);
  await persistirLegacy(baseRegistro);
  return baseRegistro;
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

    // Preserva integrityHash original caso já exista (evita falso tampering em registros v2)
    const atualizado: ValidacaoAtestado = {
      ...registro,
      medico: medico.nome,
      crm,
    };
    if (!registro.token.includes(".") && !registro.integrityHash) {
      await persistirLegacy(atualizado);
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

  if (!TOKEN_REGEX.test(token)) return null;

  const v2 = await buscarNoV2PorToken(token);
  if (v2) return v2;

  const store = await hydrate();
  const direto = store.byToken[token];
  if (direto) return sincronizarMedicoComLead(direto);

  // Fallback: lead no painel admin (mesmo token)
  try {
    const leads = await listarSolicitacoes();
    const lead = leads.find((s) => s.tokenValidacao === token);
    if (!lead) return null;
    const registro = registroFromLead(token, lead);
    await persistirLegacy(registro);
    return registro;
  } catch {
    return null;
  }
}

async function registrarAuditoriaValidacao(entry: Omit<VerificationAuditEntry, "id">) {
  const full: VerificationAuditEntry = {
    id: randomBytes(8).toString("hex"),
    ...entry,
  };
  const mem = (g.__meuatestadoValidacaoAudit ??= []);
  const redis = getRedis();
  if (redis) {
    try {
      const prev = (await redis.get<VerificationAuditEntry[]>(REDIS_KEYS.validacaoAudit)) ?? [];
      const next = Array.isArray(prev) ? [full, ...prev] : [full];
      if (next.length > MAX_AUDIT_ENTRIES) next.length = MAX_AUDIT_ENTRIES;
      g.__meuatestadoValidacaoAudit = next;
      await redis.set(REDIS_KEYS.validacaoAudit, next);
      return;
    } catch (err) {
      console.error("[validacao-store] falha ao gravar auditoria Redis", err);
    }
  }
  mem.unshift(full);
  if (mem.length > MAX_AUDIT_ENTRIES) mem.length = MAX_AUDIT_ENTRIES;
}

export async function listarAuditoriaValidacoes(limit = 50): Promise<VerificationAuditEntry[]> {
  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<VerificationAuditEntry[]>(REDIS_KEYS.validacaoAudit);
      if (Array.isArray(remote)) return remote.slice(0, limit);
    } catch {
      /* fallback memória */
    }
  }
  return (g.__meuatestadoValidacaoAudit ?? []).slice(0, limit);
}

function digitalSignatureLabel(status: DigitalSignatureStatus): string {
  if (status === "icp_brasil_verified") {
    return "Assinatura digital ICP-Brasil verificada";
  }
  if (status === "platform_integrity_only") {
    return "Verificação de integridade da plataforma Meu Atestado (não equivale a assinatura ICP-Brasil)";
  }
  return "Sem assinatura criptográfica verificável";
}

function isLegacyTokenFormat(raw: string): boolean {
  const i = raw.lastIndexOf(".");
  if (i <= 0) return false;
  const body = raw.slice(0, i);
  const sig = raw.slice(i + 1);
  return Boolean(body && sig && /^[A-Za-z0-9_-]+$/.test(body) && /^[A-Za-z0-9_-]+$/.test(sig));
}

export async function verificarDocumentoPublico(input: {
  token?: string;
  code?: string;
  ip?: string;
  lookupType?: "qr" | "code";
}): Promise<PublicVerificationResult> {
  const verifiedAt = new Date().toISOString();
  const lookupType = input.lookupType ?? (input.code ? "code" : "qr");
  const rawQuery = (input.token || input.code || "").trim();
  const ipHash = createHash("sha256")
    .update((input.ip || "unknown").trim())
    .digest("hex");

  try {
    const attempt = await consumeVerificationAttempt(input.ip || "unknown");
    if (!attempt.allowed) {
      await registrarAuditoriaValidacao({
        lookupType,
        resultStatus: "verification_unavailable",
        ipHash,
        verifiedAt,
      });
      return {
        state: "verification_unavailable",
        verifiedAt,
        retryAfterSeconds: attempt.retryAfterSeconds,
        assertions: {
          documentExists: false,
          issuerVerified: false,
          integrityValid: false,
          digitalSignatureStatus: "none",
          documentActive: false,
        },
      };
    }
  } catch (err) {
    console.error("[verificarDocumentoPublico] erro no rate limiter", err);
    return {
      state: "verification_unavailable",
      verifiedAt,
      assertions: {
        documentExists: false,
        issuerVerified: false,
        integrityValid: false,
        digitalSignatureStatus: "none",
        documentActive: false,
      },
    };
  }

  const validSyntax =
    TOKEN_REGEX.test(rawQuery) || DOC_CODE_REGEX.test(rawQuery) || isLegacyTokenFormat(rawQuery);
  if (!rawQuery || !validSyntax) {
    await registrarAuditoriaValidacao({
      lookupType,
      resultStatus: "invalid",
      ipHash,
      verifiedAt,
    });
    return {
      state: "invalid",
      verifiedAt,
      assertions: {
        documentExists: false,
        issuerVerified: false,
        integrityValid: false,
        digitalSignatureStatus: "none",
        documentActive: false,
      },
    };
  }

  let registro: ValidacaoAtestado | null = null;
  if (DOC_CODE_REGEX.test(rawQuery)) {
    registro = await buscarNoV2PorCodigo(rawQuery);
  } else {
    registro = await buscarValidacao(rawQuery);
  }

  if (!registro) {
    await registrarAuditoriaValidacao({
      lookupType,
      resultStatus: "not_found",
      ipHash,
      verifiedAt,
    });
    return {
      state: "not_found",
      verifiedAt,
      assertions: {
        documentExists: false,
        issuerVerified: false,
        integrityValid: false,
        digitalSignatureStatus: "none",
        documentActive: false,
      },
    };
  }

  const expectedHash = computeDocumentIntegrityHash(registro);
  const integrityValid = registro.integrityHash
    ? registro.integrityHash === expectedHash
    : true;
  const issuerVerified = Boolean(registro.medico?.trim() && registro.crm?.trim());
  const sigStatus: DigitalSignatureStatus =
    registro.digitalSignatureStatus || "platform_integrity_only";

  const isExpired =
    registro.status === "expired" ||
    (Boolean(registro.expiresAt) && Date.parse(registro.expiresAt!) <= Date.now());
  const isRevoked = registro.status === "revoked" || Boolean(registro.revokedAt);

  let state: VerificationState = "valid";
  if (!integrityValid) state = "invalid";
  else if (isRevoked) state = "revoked";
  else if (isExpired) state = "expired";

  const documentCode =
    registro.documentCode || `MA-LEG-${hashVerificationToken(registro.token).slice(0, 8).toUpperCase()}`;

  await registrarAuditoriaValidacao({
    documentCode,
    lookupType,
    resultStatus: state,
    ipHash,
    verifiedAt,
  });

  return {
    state,
    verifiedAt,
    assertions: {
      documentExists: true,
      issuerVerified,
      integrityValid,
      digitalSignatureStatus: integrityValid ? sigStatus : "none",
      documentActive: state === "valid",
    },
    document: {
      documentCode,
      paciente: registro.paciente,
      cpfMascarado: mascararCpfPublico(registro.cpf),
      cidade: registro.cidade,
      ...(registro.hospital ? { hospital: registro.hospital } : {}),
      dataAtendimento: registro.dataAtendimento,
      periodoAfastamento: registro.periodoAfastamento,
      medico: registro.medico,
      crm: registro.crm,
      dataEmissao: registro.dataEmissao,
      integrityHash: registro.integrityHash || expectedHash,
      digitalSignatureLabel: digitalSignatureLabel(integrityValid ? sigStatus : "none"),
      ...(registro.revokedAt ? { revokedAt: registro.revokedAt } : {}),
      ...(registro.revocationReason ? { revocationReason: registro.revocationReason } : {}),
      ...(registro.expiresAt ? { expiresAt: registro.expiresAt } : {}),
    },
  };
}

export async function revogarDocumento(
  identifier: string,
  reason: string,
): Promise<{ success: true; documentCode: string } | { success: false; message: string }> {
  const clean = identifier.trim();
  if (!clean) return { success: false, message: "Identificador do documento é obrigatório." };
  const cleanReason = reason.trim() || "Revogado administrativamente";

  let registro = DOC_CODE_REGEX.test(clean)
    ? await buscarNoV2PorCodigo(clean)
    : await buscarValidacao(clean);

  if (!registro) {
    return { success: false, message: "Documento não encontrado para revogação." };
  }

  const revokedAt = new Date().toISOString();
  const updated: ValidacaoAtestado = {
    ...registro,
    documentCode:
      registro.documentCode ||
      `MA-LEG-${hashVerificationToken(registro.token).slice(0, 8).toUpperCase()}`,
    tokenHash: registro.tokenHash || hashVerificationToken(registro.token),
    status: "revoked",
    revokedAt,
    revocationReason: cleanReason,
  };
  if (!updated.integrityHash) {
    updated.integrityHash = computeDocumentIntegrityHash(updated);
  }

  await persistirV2(updated);
  if (!updated.token.includes(".")) {
    await persistirLegacy(updated);
  }
  return { success: true, documentCode: updated.documentCode! };
}
