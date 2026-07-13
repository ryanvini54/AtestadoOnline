import { createHmac, timingSafeEqual } from "node:crypto";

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

/** Payload compacto no token (sem storage no disco — funciona no Vercel). */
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

function secret() {
  return (
    process.env.VALIDACAO_SECRET ||
    process.env.APP_URL ||
    process.env.VITE_APP_URL ||
    "dev-only-change-me"
  );
}

function b64url(buf: Buffer | string) {
  const b = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return b.toString("base64url");
}

function sign(body: string) {
  return createHmac("sha256", secret()).update(body).digest("base64url");
}

function verify(body: string, sig: string) {
  const expected = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length) return false;
  return timingSafeEqual(expected, got);
}

function pack(dados: Omit<ValidacaoAtestado, "token">): PayloadCompacto {
  return {
    v: 1,
    p: dados.paciente,
    c: dados.cpf,
    ci: dados.cidade,
    cid: dados.cid,
    d: dados.doenca,
    da: dados.dataAtendimento,
    pe: dados.periodoAfastamento,
    m: dados.medico,
    crm: dados.crm,
    de: dados.dataEmissao,
    ce: dados.criadoEm,
  };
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

export async function salvarValidacao(
  dados: Omit<ValidacaoAtestado, "token" | "criadoEm">,
): Promise<ValidacaoAtestado> {
  const criadoEm = new Date().toISOString();
  const body = b64url(JSON.stringify(pack({ ...dados, criadoEm })));
  const token = `${body}.${sign(body)}`;
  return unpack(JSON.parse(Buffer.from(body, "base64url").toString("utf8")), token);
}

export async function buscarValidacao(token: string): Promise<ValidacaoAtestado | null> {
  // Token assinado: payload.base64url + "." + hmac.base64url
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
