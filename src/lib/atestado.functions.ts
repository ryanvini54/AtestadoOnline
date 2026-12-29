import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";
import { z } from "zod";
import { buildAtestadoPdfBytes } from "./atestado-pdf.ts";
import { CID_REGEX, normalizarCid } from "./cid-opcoes.ts";
import { textoDoencaNoAtestado } from "./cid-categorias.ts";
import { medicoParaHospital, formatarCrmMedico } from "./medico-atestado.ts";
import {
  buscarValidacao,
  salvarValidacao,
  verificarDocumentoPublico,
} from "./validacao-store.ts";
import { getHospitalById } from "./hospitais.ts";
import { emitirEventoCore } from "./integration-events.ts";
import { clientMeta } from "./request-meta.ts";
import { salvarSolicitacao } from "./admin-store.ts";
import { buscarConviteSlug, listarConvites } from "./convite-store.ts";
import { readEnv } from "./env.ts";
import { validateCpfFormatAndDigits } from "./cpf-validation.ts";

const clinicaSchema = z.object({
  nome: z.string(),
  endereco: z.string(),
  bairro: z.string(),
  cidade: z.string(),
  uf: z.string(),
  cep: z.string(),
  telefone: z.string(),
});

const schema = z.object({
  hospitalId: z.string().optional().default(""),
  tipoAtestado: z.string().min(1),
  cid: z
    .string()
    .min(1)
    .transform(normalizarCid)
    .refine((v) => CID_REGEX.test(v), "Código CID inválido"),
  doenca: z.string().min(1),
  dataInicio: z.string().min(1),
  dataFim: z.string().min(1),
  horaChegada: z.string().optional().default(""),
  horaSaida: z.string().optional().default(""),
  diasAfastamento: z.number().int().min(0).max(365),
  nome: z.string().min(1),
  dataNascimento: z.string().optional().default(""),
  cpf: z
    .string()
    .min(1)
    .refine((v) => validateCpfFormatAndDigits(v).valid, "CPF inválido"),
  email: z.string().optional().default(""),
  telefone: z.string().optional().default(""),
  rua: z.string().optional().default(""),
  numero: z.string().optional().default(""),
  cepPaciente: z.string().optional().default(""),
  cidadePaciente: z.string().optional().default(""),
  ufPaciente: z.string().optional().default(""),
  conviteSlug: z.string().optional(),
  unidadeSelecionada: clinicaSchema,
});

export type PreviewInput = z.infer<typeof schema>;

function formatarDataBr(iso: string) {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function formatarEmissaoValidacao(dataIso: string, hora?: string) {
  const data = formatarDataBr(dataIso);
  if (!hora) return `${data} às 00:00`;
  const [h, m] = hora.split(":");
  return `${data} às ${h ?? "00"}:${m ?? "00"}`;
}

function origemPublica() {
  try {
    return getRequestUrl({ xForwardedHost: true, xForwardedProto: true }).origin;
  } catch {
    return (
      readEnv("VITE_APP_URL") ||
      readEnv("APP_URL") ||
      (process.env.NODE_ENV === "production"
        ? "https://www.meuatestado.co"
        : "http://localhost:8081")
    );
  }
}

export const gerarPreview = createServerFn({ method: "POST" })
  .validator((d: unknown) => schema.parse(d))
  .handler(async ({ data }) => {
    const dias = data.diasAfastamento || 1;
    const uf = (data.ufPaciente || "").toUpperCase();
    const cidade = [data.cidadePaciente, uf].filter(Boolean).join(" - ");
    const medico = medicoParaHospital(data.hospitalId);

    const hospital = getHospitalById(data.hospitalId);
    const registro = await salvarValidacao({
      paciente: data.nome.trim(),
      cpf: data.cpf.replace(/\D/g, ""),
      cidade: cidade || "-",
      hospital: hospital?.name || data.unidadeSelecionada.nome || undefined,
      cid: data.cid,
      doenca: textoDoencaNoAtestado(data.doenca, data.cid),
      dataAtendimento: formatarDataBr(data.dataInicio),
      periodoAfastamento: dias === 1 ? "1 dia(s)" : `${dias} dia(s)`,
      medico: medico.nome,
      crm: formatarCrmMedico(medico, uf),
      dataEmissao: formatarEmissaoValidacao(data.dataInicio, data.horaChegada),
    });

    const validacaoUrl = `${origemPublica()}/validar/${registro.token}`;
    const bytes = await buildAtestadoPdfBytes({ ...data, validacaoUrl, marcaDagua: true });
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const b64 = btoa(bin);

    const meta = clientMeta();
    const cpfLimpo = data.cpf.replace(/\D/g, "");
    let criadoPorId: string | undefined;
    let criadoPorNome: string | undefined;
    try {
      const conviteRec = data.conviteSlug ? await buscarConviteSlug(data.conviteSlug) : null;
      if (conviteRec?.criadoPorId && conviteRec.criadoPorId !== "owner") {
        criadoPorId = conviteRec.criadoPorId;
        criadoPorNome = conviteRec.criadoPorNome;
      } else {
        const recentConvites = await listarConvites(200);
        const byCpf = recentConvites.find(
          (c) =>
            c.criadoPorId &&
            c.criadoPorId !== "owner" &&
            c.convite.cpf &&
            c.convite.cpf.replace(/\D/g, "") === cpfLimpo,
        );
        if (byCpf) {
          criadoPorId = byCpf.criadoPorId;
          criadoPorNome = byCpf.criadoPorNome;
        }
      }
    } catch {
      /* atribuição opcional */
    }

    const solicitacao = await salvarSolicitacao({
      paciente: data.nome.trim(),
      cpf: cpfLimpo,
      telefone: data.telefone.replace(/\D/g, ""),
      email: data.email.trim(),
      hospitalId: data.hospitalId || "",
      cid: data.cid,
      doenca: textoDoencaNoAtestado(data.doenca, data.cid),
      dataInicio: data.dataInicio,
      dataFim: data.dataFim,
      diasAfastamento: data.diasAfastamento || 1,
      tokenValidacao: registro.token,
      validacaoUrl,
      ip: meta.ip,
      userAgent: meta.userAgent,
      input: data,
      ...(criadoPorId ? { criadoPorId, criadoPorNome } : {}),
    });

    try {
      await emitirEventoCore({
        event_type: "form.step_completed",
        request_ref: solicitacao.id,
        lead_ref: {
          name: data.nome.trim(),
          phone_e164: data.telefone,
          email: data.email,
        },
        metadata: {
          step: 8,
          days_requested: data.diasAfastamento || 1,
        },
      });
    } catch (err) {
      console.error("[gerarPreview] emitirEventoCore falhou", err);
    }

    return {
      success: true as const,
      pdf: `data:application/pdf;base64,${b64}`,
      validacaoUrl,
      token: registro.token,
      solicitacaoId: solicitacao.id,
    };
  });

export const obterValidacao = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ token: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const registro = await buscarValidacao(data.token);
    if (!registro) return { success: false as const, message: "Atestado não encontrado" };
    return { success: true as const, dados: registro };
  });

export const consultarVerificacaoPublica = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        token: z.string().optional(),
        code: z.string().optional(),
        lookupType: z.enum(["qr", "code"]).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const meta = clientMeta();
    return verificarDocumentoPublico({
      token: data.token,
      code: data.code,
      lookupType: data.lookupType,
      ip: meta.ip,
    });
  });
