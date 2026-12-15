import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { buildAtestadoPdfBytes } from "./atestado-pdf.ts";
import {
  atualizarSolicitacao,
  buscarSolicitacao,
  excluirSolicitacao,
  listarAcessos,
  listarSolicitacoes,
  registrarAcesso,
  salvarSolicitacao,
  removerEventosAnalyticsSession,
  revogarConsentimentoRecuperacao,
  validarSessaoAdmin,
} from "./admin-store.ts";
import { loginAdmin } from "./admin-auth.ts";
import { getHospitalById } from "./hospitais.ts";
import { clientMeta } from "./request-meta.ts";
import { CID_REGEX, normalizarCid } from "./cid-opcoes.ts";
import { textoDoencaNoAtestado } from "./cid-categorias.ts";
import { medicoParaHospital, formatarCrmMedico } from "./medico-atestado.ts";
import { salvarValidacao } from "./validacao-store.ts";
import { addDiasIso } from "./funnel-utils.ts";
import { formatarPreco, precoPorDias } from "./precos-atestado.ts";
import { hasDurableRedis, redisEnvDebug } from "./redis.ts";
import { listarPagamentos } from "./pagamento-store.ts";
import { ETAPAS_FUNIL, labelEtapaFunil, numeroEtapaDePath } from "./funnel-etapas.ts";
import { readEnv } from "./env.ts";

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
  .validator((d: unknown) => z.object({ senha: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    return loginAdmin(data.senha, clientMeta().ip || "unknown");
  });

export const adminDashboard = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    if (!validarSessaoAdmin(data.session)) {
      return {
        success: false as const,
        authError: true as const,
        message: "Sessão admin inválida ou expirada",
      };
    }
    const [solicitacoes, acessos, pagamentos] = await Promise.all([
      listarSolicitacoes(),
      listarAcessos(20_000),
      listarPagamentos(),
    ]);
    const hoje = new Date().toISOString().slice(0, 10);
    const previewsHoje = solicitacoes.filter((s) => s.criadoEm.startsWith(hoje)).length;
    const entregues = solicitacoes.filter((s) => s.status === "entregue").length;
    const pagos = solicitacoes.filter((s) => s.status === "pago" || s.status === "entregue").length;
    const comPrevia = solicitacoes.filter((s) => Boolean(s.tokenValidacao && s.cid)).length;

    const pagosPix = pagamentos.filter((p) => p.status === "paid");
    const faturamentoBruto = pagosPix.reduce((sum, p) => sum + (p.amount || 0), 0);
    const faturamentoLiquido = pagosPix.reduce((sum, p) => sum + (p.netAmount || p.amount || 0), 0);
    const faturamentoHoje = pagosPix
      .filter((p) => (p.paidAt || p.paidAtUtc || "").startsWith(hoje))
      .reduce((sum, p) => sum + (p.amount || 0), 0);
    const ticketMedio = pagosPix.length ? faturamentoBruto / pagosPix.length : 0;

    // Fallback: estima receita pelos leads pagos se ainda não houver Pix no store
    const receitaEstimadaLeads = solicitacoes
      .filter((s) => s.status === "pago" || s.status === "entregue")
      .reduce((sum, s) => sum + precoPorDias(s.diasAfastamento || 1), 0);

    const dias = 14;
    const receitaPorDia: { dia: string; label: string; bruto: number; pedidos: number }[] = [];
    for (let i = dias - 1; i >= 0; i--) {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const doDia = pagosPix.filter((p) => (p.paidAt || p.createdAt || "").startsWith(key));
      const brutoLeads = solicitacoes
        .filter(
          (s) =>
            (s.status === "pago" || s.status === "entregue") &&
            (s.entregueEm || s.atualizadoEm || s.criadoEm).startsWith(key),
        )
        .reduce((sum, s) => sum + precoPorDias(s.diasAfastamento || 1), 0);
      const brutoPix = doDia.reduce((sum, p) => sum + (p.amount || 0), 0);
      receitaPorDia.push({
        dia: key,
        label: d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }),
        bruto: Math.round((brutoPix > 0 ? brutoPix : brutoLeads) * 100) / 100,
        pedidos: doDia.length || (brutoLeads > 0 ? 1 : 0),
      });
    }

    const funilSessions = new Map<number, Set<string>>();
    for (let n = 1; n <= 10; n++) funilSessions.set(n, new Set());
    const ultimaEtapaPorSessao = new Map<string, (typeof acessos)[number]>();
    const origensPorSessao = new Map<string, string>();
    for (const a of acessos) {
      const n = Number(a.step) || numeroEtapaDePath(a.path);
      if (n && n >= 1 && n <= 10) funilSessions.get(n)?.add(a.sessionHash);
      if (!ultimaEtapaPorSessao.has(a.sessionHash)) ultimaEtapaPorSessao.set(a.sessionHash, a);
      const source =
        [a.utmSource, a.utmMedium, a.utmCampaign].filter(Boolean).join(" / ") || "Direto";
      if (!origensPorSessao.has(a.sessionHash)) origensPorSessao.set(a.sessionHash, source);
    }
    const funil = Array.from({ length: 10 }, (_, i) => {
      const etapa = i + 1;
      return {
        etapa,
        label: ETAPAS_FUNIL[etapa]?.titulo ?? `Etapa ${etapa}`,
        descricao: ETAPAS_FUNIL[etapa]?.descricao ?? "",
        acessos: funilSessions.get(etapa)?.size || 0,
      };
    });

    const inativasPorEtapa = new Map<number, number>();
    const limiteInatividade = Date.now() - 30 * 60 * 1000;
    for (const acesso of ultimaEtapaPorSessao.values()) {
      const etapa = Number(acesso.step) || numeroEtapaDePath(acesso.path);
      if (
        etapa !== null &&
        etapa >= 1 &&
        etapa < 10 &&
        Date.parse(acesso.em) <= limiteInatividade
      ) {
        inativasPorEtapa.set(etapa, (inativasPorEtapa.get(etapa) || 0) + 1);
      }
    }

    const origens = new Map<string, number>();
    for (const source of origensPorSessao.values()) {
      origens.set(source, (origens.get(source) || 0) + 1);
    }
    const sessoesInativas = Array.from(inativasPorEtapa.values()).reduce(
      (total, count) => total + count,
      0,
    );

    const resumo = solicitacoes.map((s) => {
      const tel = (s.telefone || "").replace(/\D/g, "");
      const wa = tel.length >= 10 ? (tel.startsWith("55") ? tel : `55${tel}`) : "";
      const etapaNum = Number(s.ultimaEtapa) || null;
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
        entregueEm: s.entregueEm,
        pdfFinalGeradoEm: s.pdfFinalGeradoEm,
        temPdf: Boolean(s.tokenValidacao && s.input?.cid),
        ultimaEtapa: s.ultimaEtapa || null,
        ultimaEtapaLabel: labelEtapaFunil(s.ultimaEtapa),
        ultimaEtapaDescricao:
          etapaNum && ETAPAS_FUNIL[etapaNum] ? ETAPAS_FUNIL[etapaNum].descricao : "",
        ultimaEtapaEm: s.ultimaEtapaEm || null,
        recuperacaoConsentida: Boolean(s.recuperacaoConsentidaEm),
        recuperacaoConsentidaEm: s.recuperacaoConsentidaEm || null,
      };
    });

    const acessosResumo = acessos.map((a) => ({
      ...a,
      origem: [a.utmSource, a.utmMedium, a.utmCampaign].filter(Boolean).join(" / ") || "Direto",
      etapaLabel: labelEtapaFunil(a.step, a.path),
      etapaDescricao:
        (Number(a.step) && ETAPAS_FUNIL[Number(a.step)]?.descricao) ||
        (numeroEtapaDePath(a.path) && ETAPAS_FUNIL[numeroEtapaDePath(a.path)!]?.descricao) ||
        "",
    }));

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
        sessoesRastreadas: ultimaEtapaPorSessao.size,
        sessoesInativas,
        comPrevia,
        pedidosPixPagos: pagosPix.length,
        faturamentoBruto: Math.round((faturamentoBruto || receitaEstimadaLeads) * 100) / 100,
        faturamentoLiquido: Math.round((faturamentoLiquido || receitaEstimadaLeads) * 100) / 100,
        faturamentoHoje: Math.round(faturamentoHoje * 100) / 100,
        ticketMedio: Math.round(ticketMedio * 100) / 100,
        conversaoPct: comPrevia > 0 ? Math.round((pagos / comPrevia) * 1000) / 10 : 0,
      },
      charts: {
        receitaPorDia,
        funil,
        sessoesInativasPorEtapa: Array.from(inativasPorEtapa, ([etapa, qtd]) => ({
          etapa,
          label: ETAPAS_FUNIL[etapa]?.titulo ?? `Etapa ${etapa}`,
          qtd,
        })),
        origens: Array.from(origens, ([origem, sessoes]) => ({ origem, sessoes }))
          .sort((a, b) => b.sessoes - a.sessoes)
          .slice(0, 10),
      },
      solicitacoes: resumo,
      acessos: acessosResumo.slice(0, 400),
    };
  });

export const adminGerarPdfFinal = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        id: z.string().min(1),
        /** Só gera pra visualizar — não altera status do lead. */
        somenteVisualizar: z.boolean().optional().default(false),
      })
      .parse(d),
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

    if (!data.somenteVisualizar) {
      await atualizarSolicitacao(data.id, {
        status: registro.status === "entregue" ? "entregue" : "pago",
        pdfFinalGeradoEm: new Date().toISOString(),
      });
    }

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
      paciente: registro.paciente,
    };
  });

export const adminMarcarStatus = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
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

export const adminExcluirLead = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ session: z.string().min(1), id: z.string().min(1) }).parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const ok = await excluirSolicitacao(data.id);
    if (!ok) return { success: false as const, message: "Lead não encontrado" };
    return { success: true as const };
  });

export const adminRevogarConsentimento = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ session: z.string().min(1), id: z.string().min(1) }).parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const ok = await revogarConsentimentoRecuperacao(data.id);
    if (!ok) {
      return {
        success: false as const,
        message: "Lead não encontrado ou sem autorização de recuperação ativa.",
      };
    }
    return { success: true as const };
  });

export const adminRegistrarAcesso = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        step: z.number().int().min(1).max(10),
        sessionId: z.string().uuid(),
        utmSource: z
          .string()
          .max(80)
          .regex(/^[a-zA-Z0-9._ -]*$/)
          .optional(),
        utmMedium: z
          .string()
          .max(80)
          .regex(/^[a-zA-Z0-9._ -]*$/)
          .optional(),
        utmCampaign: z
          .string()
          .max(80)
          .regex(/^[a-zA-Z0-9._ -]*$/)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const sessionHash = createHash("sha256").update(data.sessionId).digest("hex");
    await registrarAcesso({
      path: "/solicitar-atestado",
      step: String(data.step),
      sessionHash,
      utmSource: data.utmSource,
      utmMedium: data.utmMedium,
      utmCampaign: data.utmCampaign,
    });
    return { success: true as const };
  });

export const adminRemoverSessaoAnalytics = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ sessionId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const sessionHash = createHash("sha256").update(data.sessionId).digest("hex");
    await removerEventosAnalyticsSession(sessionHash);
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
      readEnv("VITE_APP_URL") ||
      readEnv("APP_URL") ||
      (process.env.NODE_ENV === "production" ? "https://meuatestado.xyz" : "http://localhost:8081")
    );
  }
}

const manualSchema = z.object({
  session: z.string().min(1),
  modeloPdf: z.enum(["hospital", "meuatestado"]).optional().default("hospital"),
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
  .validator((d: unknown) => manualSchema.parse(d))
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
    const clinicaEndereco = data.clinicaEndereco.trim() || `Centro, ${data.cidade.trim()} - ${uf}`;

    const input = {
      hospitalId: data.hospitalId,
      modeloPdf: data.modeloPdf,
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
