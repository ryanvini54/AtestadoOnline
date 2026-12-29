import { getHospitalById } from "./hospitais.ts";
import {
  mascaraCpf,
  mascaraDataNasc,
  mascaraTelefone,
  dataBrParaIso,
  isoParaDataBr,
} from "./funnel-utils.ts";
import type { FunnelFormData } from "./funnel-persist.ts";

/** Payload compacto no query `?i=` */
export type ConviteCliente = {
  hospitalId?: string;
  nome?: string;
  cpf?: string;
  dataNascimento?: string; // DD/MM/AAAA
  cidade?: string;
  uf?: string;
  telefone?: string;
  email?: string;
  /** Passo inicial sugerido (1–10) */
  step?: number;
  /** Slug do convite salvo para atribuição ao vendedor */
  conviteSlug?: string;
};

type PayloadCompacto = {
  h?: string;
  n?: string;
  c?: string;
  d?: string;
  ci?: string;
  uf?: string;
  t?: string;
  e?: string;
  s?: number;
  sl?: string;
};

function b64urlEncode(str: string) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(token: string) {
  const pad = token.length % 4 === 0 ? "" : "=".repeat(4 - (token.length % 4));
  const b64 = token.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Aceita 19/05/2006, 19-05-2006 ou 2006-05-19 → DD/MM/AAAA */
export function normalizarDataNascConvite(raw: string): string {
  const t = raw.trim();
  if (!t) return "";
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return isoParaDataBr(`${iso[1]}-${iso[2]}-${iso[3]}`);
  const br = t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (br) {
    const dd = br[1]!.padStart(2, "0");
    const mm = br[2]!.padStart(2, "0");
    return mascaraDataNasc(`${dd}${mm}${br[3]}`);
  }
  return mascaraDataNasc(t);
}

function ufPorCidade(cidade: string): string {
  const c = cidade
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  if (c === "sao paulo" || c === "sp") return "SP";
  if (c === "rio de janeiro" || c === "rj") return "RJ";
  if (c === "belo horizonte") return "MG";
  if (c === "brasilia" || c === "brasília") return "DF";
  if (c === "curitiba") return "PR";
  if (c === "porto alegre") return "RS";
  if (c === "salvador") return "BA";
  if (c === "fortaleza") return "CE";
  if (c === "recife") return "PE";
  if (c === "manaus") return "AM";
  return "";
}

export function limparConvite(input: ConviteCliente): ConviteCliente {
  const cpf = (input.cpf || "").replace(/\D/g, "").slice(0, 11);
  const cidade = (input.cidade || "").trim();
  const ufRaw = (input.uf || "").trim().toUpperCase().slice(0, 2);
  const uf = ufRaw || (cidade ? ufPorCidade(cidade) : "") || undefined;
  const dataNascimento = input.dataNascimento
    ? normalizarDataNascConvite(input.dataNascimento)
    : undefined;
  const hospitalId =
    input.hospitalId && getHospitalById(input.hospitalId) ? input.hospitalId : undefined;

  const step =
    typeof input.step === "number" && input.step >= 1 && input.step <= 10
      ? Math.floor(input.step)
      : undefined;

  const conviteSlug = (input.conviteSlug || "").trim().slice(0, 64) || undefined;

  return {
    hospitalId,
    nome: (input.nome || "").trim() || undefined,
    cpf: cpf.length === 11 ? cpf : undefined,
    dataNascimento: dataNascimento && dataBrParaIso(dataNascimento) ? dataNascimento : undefined,
    cidade: cidade || undefined,
    uf: uf || undefined,
    telefone: (input.telefone || "").replace(/\D/g, "").slice(0, 11) || undefined,
    email: (input.email || "").trim().toLowerCase() || undefined,
    step,
    conviteSlug,
  };
}

export function sugerirPassoConvite(c: ConviteCliente): number {
  if (c.step) return c.step;
  // Funil começa nos sintomas; hospital vem depois
  return 1;
}

export function codificarConvite(input: ConviteCliente): string {
  const c = limparConvite(input);
  const p: PayloadCompacto = {};
  if (c.hospitalId) p.h = c.hospitalId;
  if (c.nome) p.n = c.nome;
  if (c.cpf) p.c = c.cpf;
  if (c.dataNascimento) p.d = dataBrParaIso(c.dataNascimento) || c.dataNascimento;
  if (c.cidade) p.ci = c.cidade;
  if (c.uf) p.uf = c.uf;
  if (c.telefone) p.t = c.telefone;
  if (c.email) p.e = c.email;
  if (c.step) p.s = c.step;
  if (c.conviteSlug) p.sl = c.conviteSlug;
  return b64urlEncode(JSON.stringify(p));
}

export function decodificarConvite(token: string | undefined | null): ConviteCliente | null {
  if (!token || typeof token !== "string") return null;
  try {
    const raw = JSON.parse(b64urlDecode(token.trim())) as PayloadCompacto;
    if (!raw || typeof raw !== "object") return null;
    return limparConvite({
      hospitalId: typeof raw.h === "string" ? raw.h : undefined,
      nome: typeof raw.n === "string" ? raw.n : undefined,
      cpf: typeof raw.c === "string" ? raw.c : undefined,
      dataNascimento: typeof raw.d === "string" ? raw.d : undefined,
      cidade: typeof raw.ci === "string" ? raw.ci : undefined,
      uf: typeof raw.uf === "string" ? raw.uf : undefined,
      telefone: typeof raw.t === "string" ? raw.t : undefined,
      email: typeof raw.e === "string" ? raw.e : undefined,
      step: typeof raw.s === "number" ? raw.s : undefined,
      conviteSlug: typeof raw.sl === "string" ? raw.sl : undefined,
    });
  } catch {
    return null;
  }
}

export function aplicarConviteNoForm(
  form: FunnelFormData,
  convite: ConviteCliente,
): FunnelFormData {
  const c = limparConvite(convite);
  return {
    ...form,
    hospitalId: c.hospitalId || form.hospitalId,
    nome: c.nome || form.nome,
    cpf: c.cpf ? mascaraCpf(c.cpf) : form.cpf,
    dataNascimento: c.dataNascimento || form.dataNascimento,
    cidade: c.cidade || form.cidade,
    uf: c.uf || form.uf,
    telefone: c.telefone ? mascaraTelefone(c.telefone) : form.telefone,
    email: c.email || form.email,
  };
}

export function montarUrlConvite(
  baseUrl: string,
  input: ConviteCliente,
): { url: string; step: number; token: string } {
  const limpo = limparConvite(input);
  const step = sugerirPassoConvite(limpo);
  const token = codificarConvite({ ...limpo, step });
  const base = baseUrl.replace(/\/$/, "");
  const url = `${base}/solicitar-atestado/${step}?i=${encodeURIComponent(token)}`;
  return { url, step, token };
}

/** Link curto definido pelo admin: /c/gabriela-teste-upa */
export function montarUrlConviteAmigavel(baseUrl: string, slug: string) {
  const base = baseUrl.replace(/\/$/, "");
  const s = slug
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base}/c/${s}`;
}

export function sugerirSlugConvite(nome: string, hospitalNome?: string) {
  const primeiro = (nome || "").trim().split(/\s+/)[0] || "cliente";
  const hosp = (hospitalNome || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 12);
  const base = `${primeiro}-${hosp || "atestado"}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base.slice(0, 40) || "cliente";
}

export function mensagemWhatsAppConvite(nome: string | undefined, url: string) {
  const primeiro = (nome || "").trim().split(/\s+/)[0] || "olá";
  return [
    `Oi ${primeiro}! Segue o link personalizado para emitir seu atestado:`,
    "",
    url,
    "",
    "É só abrir, conferir os dados e concluir. Qualquer dúvida, me chama aqui.",
  ].join("\n");
}
