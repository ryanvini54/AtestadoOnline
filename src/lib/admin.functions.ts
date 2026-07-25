import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";
import { z } from "zod";
import { buildAtestadoPdfBytes } from "./atestado-pdf.ts";
import {
  atualizarSolicitacao,
  buscarSolicitacao,
  criarSessaoAdmin,
  listarAcessos,
  listarSolicitacoes,
  registrarAcesso,
  salvarLeadParcial,
  salvarSolicitacao,
  validarSessaoAdmin,
  verificarSenhaAdmin,
} from "./admin-store.ts";
import { getHospitalById } from "./hospitais.ts";
import { clientMeta } from "./request-meta.ts";
import { CID_REGEX, normalizarCid } from "./cid-opcoes.ts";
import { textoDoencaNoAtestado } from "./cid-categorias.ts";
import { medicoParaHospital, formatarCrmMedico } from "./medico-atestado.ts";
import { salvarValidacao } from "./validacao-store.ts";
import { addDiasIso } from "./funnel-utils.ts";
import { formatarPreco, precoPorDias } from "./precos-atestado.ts";
import { hasDurableRedis, redisEnvDebug } from "./redis.ts";

function exigirSessao(session: string) {
  if (!validarSessaoAdmin(session)) {
    throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
  }
}

function bytesToDataUrl(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:application/pdf;base64,${btoa(bin)}`;
}

export const adminLogin = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ senha: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    if (!verificarSenhaAdmin(data.senha)) {
      return { success: false as const, message: "Senha incorreta" };
    }
    return { success: true as const, session: criarSessaoAdmin() };
  });

export const adminDashboard = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    if (!validarSessaoAdmin(data.session)) {
      return {
        success: false as const,
        authError: true as const,
        message: "Sessão admin inválida ou expirada",
      };
    }
    const [solicitacoes, acessos] = await Promise.all([listarSolicitacoes(), listarAcessos(150)]);
    const hoje = new Date().toISOString().slice(0, 10);
    const previewsHoje = solicitacoes.filter((s) => s.criadoEm.startsWith(hoje)).length;
    const entregues = solicitacoes.filter((s) => s.status === "entregue").length;
    const pagos = solicitacoes.filter((s) => s.status === "pago" || s.status === "entregue").length;

    const resumo = solicitacoes.map((s) => {
      const tel = (s.telefone || "").replace(/\D/g, "");
      const wa =
        tel.length >= 10
          ? tel.startsWith("55")
            ? tel
            : `55${tel}`
          : "";
      return {
        id: s.id,
        criadoEm: s.criadoEm,
        atualizadoEm: s.atualizadoEm,
        status: s.status,
        paciente: s.paciente,
        cpf: s.cpf,
        telefone: s.telefone || "",
        email: s.email || "",
        whatsapp: wa,
        hospitalId: s.hospitalId,
        hospitalNome: getHospitalById(s.hospitalId)?.name ?? (s.hospitalId || "—"),
        cid: s.cid,
        doenca: s.doenca,
        dataInicio: s.dataInicio,
        dataFim: s.dataFim,
        diasAfastamento: s.diasAfastamento,
        valor: precoPorDias(s.diasAfastamento || 1),
        valorFormatado: formatarPreco(precoPorDias(s.diasAfastamento || 1)),
        validacaoUrl: s.validacaoUrl,
        ip: s.ip,
        entregueEm: s.entregueEm,
        pdfFinalGeradoEm: s.pdfFinalGeradoEm,
        temPdf: Boolean(s.tokenValidacao && s.input?.cid),
      };
    });

    return {
      success: true as const,
      durableStorage: hasDurableRedis(),
      redisDebug: redisEnvDebug(),
      stats: {
        totalPreviews: solicitacoes.length,
        previewsHoje,
        pagos,
        entregues,
        totalAcessos: acessos.length,
      },
      solicitacoes: resumo,
      acessos,
    };
  });

export const adminGerarPdfFinal = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ session: z.string().min(1), id: z.string().min(1) }).parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const registro = await buscarSolicitacao(data.id);
    if (!registro) return { success: false as const, message: "Solicitação não encontrada" };
    if (!registro.input?.cid || !registro.tokenValidacao) {
      return {
        success: false as const,
        message: "Este lead ainda não gerou a prévia completa. Aguarde a pessoa terminar o funil.",
      };
    }

    const bytes = await buildAtestadoPdfBytes({
      ...registro.input,
      validacaoUrl: registro.validacaoUrl,
      marcaDagua: false,
    });

    await atualizarSolicitacao(data.id, {
      status: registro.status === "entregue" ? "entregue" : "pago",
      pdfFinalGeradoEm: new Date().toISOString(),
    });

    const nomeArquivo = `atestado-${registro.paciente
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase()
      .slice(0, 40)}.pdf`;

    return {
      success: true as const,
      pdf: bytesToDataUrl(bytes),
      filename: nomeArquivo,
    };
  });

export const adminMarcarStatus = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        id: z.string().min(1),
        status: z.enum(["preview", "pago", "entregue"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const patch =
      data.status === "entregue"
        ? { status: data.status, entregueEm: new Date().toISOString() }
        : { status: data.status };
    const updated = await atualizarSolicitacao(data.id, patch);
    if (!updated) return { success: false as const, message: "Solicitação não encontrada" };
    return { success: true as const };
  });

export const adminRegistrarAcesso = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        path: z.string().min(1).max(200),
        step: z.string().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const meta = clientMeta();
    await registrarAcesso({
      path: data.path,
      step: data.step,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { success: true as const };
  });

export const adminCapturarLead = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        nome: z.string().min(1),
        cpf: z.string().min(11),
        telefone: z.string().min(10),
        email: z.string().optional().default(""),
        hospitalId: z.string().optional().default(""),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const meta = clientMeta();
    await salvarLeadParcial({
      paciente: data.nome,
      cpf: data.cpf,
      telefone: data.telefone,
      email: data.email,
      hospitalId: data.hospitalId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { success: true as const };
  });

function formatarDataBr(iso: string) {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function origemPublica() {
  try {
    return getRequestUrl({ xForwardedHost: true, xForwardedProto: true }).origin;
  } catch {
    return (
      process.env.VITE_APP_URL ||
      process.env.APP_URL ||
      (process.env.NODE_ENV === "production" ? "https://meuatestado.xyz" : "http://localhost:8081")
    );
  }
}

const manualSchema = z.object({
  session: z.string().min(1),
  hospitalId: z.string().min(1),
  nome: z.string().min(2),
  cpf: z.string().min(11),
  telefone: z.string().optional().default(""),
  email: z.string().optional().default(""),
  dataNascimento: z.string().optional().default(""),
  cid: z
    .string()
    .min(1)
    .transform(normalizarCid)
    .refine((v) => CID_REGEX.test(v), "CID inválido"),
  doenca: z.string().min(1),
  dataInicio: z.string().min(1),
  diasAfastamento: z.number().int().min(1).max(365),
  horaChegada: z.string().optional().default("09:00"),
  rua: z.string().optional().default(""),
  numero: z.string().optional().default(""),
  cep: z.string().optional().default(""),
  cidade: z.string().min(1),
  uf: z.string().min(2).max(2),
  clinicaNome: z.string().optional().default(""),
  clinicaEndereco: z.string().optional().default(""),
  tipoAtestado: z.string().optional().default("Atestado para Trabalho"),
  baixarPdf: z.boolean().optional().default(true),
});

export const adminCriarManual = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => manualSchema.parse(d))
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const hospital = getHospitalById(data.hospitalId);
    if (!hospital) return { success: false as const, message: "Hospital inválido" };

    const dias = data.diasAfastamento;
    const dataFim = dias <= 1 ? data.dataInicio : addDiasIso(data.dataInicio, dias - 1);
    const cpf = data.cpf.replace(/\D/g, "");
    const uf = data.uf.toUpperCase();
    const cidadeUf = `${data.cidade.trim()} - ${uf}`;
    const doencaTxt = textoDoencaNoAtestado(data.doenca, data.cid);

    const clinicaNome =
      data.clinicaNome.trim() ||
      (hospital.layout === "unimed" ? `Unimed ${data.cidade.trim()}` : hospital.name);
    const clinicaEndereco =
      data.clinicaEndereco.trim() || `Centro, ${data.cidade.trim()} - ${uf}`;

    const input = {
      hospitalId: data.hospitalId,
      tipoAtestado: data.tipoAtestado,
      cid: data.cid,
      doenca: data.doenca,
      dataInicio: data.dataInicio,
      dataFim,
      horaChegada: data.horaChegada || "09:00",
      horaSaida: "",
      diasAfastamento: dias,
      nome: data.nome.trim(),
      dataNascimento: data.dataNascimento,
      cpf,
      email: data.email.trim(),
      telefone: data.telefone.replace(/\D/g, ""),
      rua: data.rua,
      numero: data.numero,
      cepPaciente: data.cep.replace(/\D/g, ""),
      cidadePaciente: data.cidade.trim(),
      ufPaciente: uf,
      unidadeSelecionada: {
        nome: clinicaNome,
        endereco: clinicaEndereco,
        bairro: "Centro",
        cidade: data.cidade.trim(),
        uf,
        cep: data.cep.replace(/\D/g, "") || "00000000",
        telefone: "",
      },
    };

    const registroValidacao = await salvarValidacao({
      paciente: input.nome,
      cpf,
      cidade: cidadeUf,
      cid: data.cid,
      doenca: doencaTxt,
      dataAtendimento: formatarDataBr(data.dataInicio),
      periodoAfastamento: dias === 1 ? "1 dia(s)" : `${dias} dia(s)`,
      medico: medicoParaHospital(data.hospitalId).nome,
      crm: formatarCrmMedico(medicoParaHospital(data.hospitalId), uf),
      dataEmissao: `${formatarDataBr(data.dataInicio)} às ${input.horaChegada}`,
    });

    const validacaoUrl = `${origemPublica()}/validar/${registroValidacao.token}`;
    const meta = clientMeta();

    const lead = await salvarSolicitacao({
      paciente: input.nome,
      cpf,
      telefone: input.telefone,
      email: input.email,
      hospitalId: data.hospitalId,
      cid: data.cid,
      doenca: doencaTxt,
      dataInicio: data.dataInicio,
      dataFim,
      diasAfastamento: dias,
      tokenValidacao: registroValidacao.token,
      validacaoUrl,
      ip: meta.ip,
      userAgent: meta.userAgent,
      status: "pago",
      input,
      pdfFinalGeradoEm: new Date().toISOString(),
    });

    if (!data.baixarPdf) {
      return {
        success: true as const,
        id: lead.id,
        pdf: null as string | null,
        filename: null as string | null,
      };
    }

    const bytes = await buildAtestadoPdfBytes({
      ...input,
      validacaoUrl,
      marcaDagua: false,
    });

    const filename = `atestado-${input.nome
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase()
      .slice(0, 40)}.pdf`;

    return {
      success: true as const,
      id: lead.id,
      pdf: bytesToDataUrl(bytes),
      filename,
    };
  });
