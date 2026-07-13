import { createServerFn } from "@tanstack/react-start";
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
  validarSessaoAdmin,
  verificarSenhaAdmin,
} from "./admin-store.ts";
import { getHospitalById } from "./hospitais.ts";
import { clientMeta } from "./request-meta.ts";

function exigirSessao(session: string) {
  if (!validarSessaoAdmin(session)) {
    throw new Error("Sessão admin inválida ou expirada");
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
    exigirSessao(data.session);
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
        validacaoUrl: s.validacaoUrl,
        ip: s.ip,
        entregueEm: s.entregueEm,
        pdfFinalGeradoEm: s.pdfFinalGeradoEm,
        temPdf: Boolean(s.tokenValidacao && s.input?.cid),
      };
    });

    return {
      success: true as const,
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
