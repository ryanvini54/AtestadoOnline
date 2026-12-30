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
  listarEventosOperacionais,
  listarSolicitacoes,
  marcarPagoPorCpf,
  mascararCpfAdmin,
  registrarAcesso,
  registrarEventoOperacional,
  salvarSolicitacao,
  removerEventosAnalyticsSession,
  revogarConsentimentoRecuperacao,
  validarSessaoAdmin,
} from "./admin-store.ts";
import { loginAdmin } from "./admin-auth.ts";
import { resolverAtorSessao, listarAdminUsers, buscarAdminUserPorId } from "./admin-users-store.ts";
import { calcularResumoGatewayEquipe, sanitizarRankingVendedores } from "./admin-gateway-calc.ts";
import { dateKeyBrazil, isInAdminPeriod, isTodayBrazil, shiftDateKey } from "./admin-period.ts";
import {
  buscarLinkPagamento,
  listarLinksPagamento,
  marcarLinkPagamentoPago,
} from "./link-pagamento-store.ts";
import { listarConvites } from "./convite-store.ts";
import { getHospitalById } from "./hospitais.ts";
import { clientMeta } from "./request-meta.ts";
import { CID_REGEX, normalizarCid } from "./cid-opcoes.ts";
import { textoDoencaNoAtestado } from "./cid-categorias.ts";
import { medicoParaHospital, formatarCrmMedico } from "./medico-atestado.ts";
import { buscarValidacao, revogarDocumento, salvarValidacao } from "./validacao-store.ts";
import {
  enviarPushParaAdmin,
  getOrCreateVapidKeys,
  listarAdminPushSubscriptions,
  removerAdminPushSubscription,
  salvarAdminPushSubscription,
} from "./admin-push-store.ts";
import { addDiasIso } from "./funnel-utils.ts";
import { formatarPreco, precoPorDias } from "./precos-atestado.ts";
import { hasDurableRedis, redisEnvDebug } from "./redis.ts";
import {
  acquirePagamentoConfirmationLock,
  atualizarPagamento,
  listarPagamentos,
  releasePagamentoConfirmationLock,
} from "./pagamento-store.ts";
import { toUtmifyUtc } from "./utmify.ts";
import { isVerifiedPaidTransaction } from "./payment-webhook-security.ts";
import { registrarNotificacaoPixAprovado } from "./payment-notification.ts";
import { reconcileVerifiedPaymentToX1Sale } from "./x1-sales-store.ts";
import { ETAPAS_FUNIL, labelEtapaFunil, numeroEtapaDePath } from "./funnel-etapas.ts";
import { readEnv } from "./env.ts";
import { emitirEventoCore, obterSaudeOutboxCore, reprocessarEventosFalhos } from "./integration-events.ts";
import { validateCpfFormatAndDigits } from "./cpf-validation.ts";
import {
  buscarTransacao,
  getPaymentGatewayStatus,
  setActivePaymentGateway,
  testarConexaoGateway,
} from "./payment-gateway.ts";

function exigirSessao(session: string) {
  if (!validarSessaoAdmin(session)) {
    throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
  }
}

function leadPertenceAoVendedor(
  s: { criadoPorId?: string; criadoPorEmail?: string },
  actor: { userId: string; email?: string | null },
) {
  if (s.criadoPorId && s.criadoPorId === actor.userId) return true;
  const actorEmail = (actor.email || "").trim().toLowerCase();
  const leadEmail = (s.criadoPorEmail || "").trim().toLowerCase();
  return Boolean(actorEmail && leadEmail && actorEmail === leadEmail);
}

function bytesToDataUrl(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:application/pdf;base64,${btoa(bin)}`;
}

export const adminLogin = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        email: z.string().trim().max(160).optional().default(""),
        senha: z.string().min(1),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    return loginAdmin(data.senha, clientMeta().ip || "unknown", data.email || undefined);
  });

function normalizarNomeComparacao(v: string) {
  return v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Atribui retroativamente leads gerados via Link cliente (/c/:slug) ao vendedor dono do convite. */
async function reconciliarLeadsConvites(): Promise<void> {
  try {
    const [solicitacoes, convites] = await Promise.all([
      listarSolicitacoes(),
      listarConvites(300),
    ]);
    const sellerConvites = convites.filter(
      (c) => c.criadoPorId && c.criadoPorId !== "owner",
    );
    if (sellerConvites.length === 0) return;

    for (const s of solicitacoes) {
      if (s.criadoPorId) continue;
      const sCpf = (s.cpf || "").replace(/\D/g, "");
      const sNome = normalizarNomeComparacao(s.paciente || "");
      const sTime = Date.parse(s.criadoEm || "");

      const matched = sellerConvites.find((c) => {
        const cTime = Date.parse(c.criadoEm || "");
        if (Number.isFinite(sTime) && Number.isFinite(cTime) && sTime < cTime - 5 * 60_000) {
          return false;
        }
        const cCpf = (c.convite.cpf || "").replace(/\D/g, "");
        if (cCpf.length === 11 && sCpf.length === 11 && cCpf === sCpf) {
          return true;
        }
        const cNome = normalizarNomeComparacao(c.convite.nome || "");
        if (
          cNome &&
          sNome &&
          cNome === sNome &&
          Number.isFinite(sTime) &&
          Number.isFinite(cTime) &&
          sTime - cTime <= 48 * 3600_000
        ) {
          return true;
        }
        return false;
      });

      if (matched?.criadoPorId) {
        await atualizarSolicitacao(s.id, {
          criadoPorId: matched.criadoPorId,
          criadoPorNome: matched.criadoPorNome,
        });
      }
    }
  } catch (err) {
    console.error("[reconciliarLeadsConvites] falha", err);
  }
}

export const adminDashboard = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        periodo: z.enum(["all", "today", "yesterday", "7d", "30d"]).optional().default("all"),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      return {
        success: false as const,
        authError: true as const,
        message: "Sessão admin inválida ou expirada",
      };
    }

    const now = new Date();
    const todayKey = dateKeyBrazil(now);
    const inPeriod = (iso?: string | null) => isInAdminPeriod(iso, data.periodo, now);

    await Promise.all([reconciliarLeadsConvites(), autoSincronizarPixRecentes()]);

    if (actor.role === "vendedor") {
      const [todasSolicitacoes, resumoEquipe] = await Promise.all([
        listarSolicitacoes(),
        calcularResumoGatewayEquipe(data.periodo),
      ]);
      const meuResumo = resumoEquipe.membros.find((m) => m.id === actor.userId);
      const rankingVendedores = sanitizarRankingVendedores(resumoEquipe.membros, actor.userId);
      const todasMinhas = todasSolicitacoes.filter((s) => leadPertenceAoVendedor(s, actor));
      const minhasSolicitacoes = todasMinhas.filter((s) => inPeriod(s.criadoEm));

      const faturamentoBruto = meuResumo?.vendasPagasTotal ?? 0;
      const vendidoBrutoHoje = meuResumo?.vendidoBrutoHoje ?? 0;
      const vendasPagasHojeQtd = meuResumo?.vendasPagasHojeQtd ?? 0;
      const comissaoValor = meuResumo?.comissaoValor ?? 0;
      const comissaoHojeValor = meuResumo?.comissaoHojeValor ?? 0;
      const liquidoPlataforma = meuResumo?.liquidoPlataforma ?? 0;
      const liquidoHoje = meuResumo?.liquidoHoje ?? 0;
      const vendasPagasQtd = meuResumo?.vendasPagasQtd ?? 0;
      const pixPendentes = meuResumo?.pendentesQtd ?? 0;
      const pendentesManuais = minhasSolicitacoes.filter((s) => s.status === "preview").length;
      const concluidos = minhasSolicitacoes.filter((s) => s.status === "entregue").length;
      const cancelados = minhasSolicitacoes.filter((s) => s.status === "cancelado").length;
      const linksGerados = meuResumo?.linksGeradosQtd ?? 0;
      const linksPagos = meuResumo?.linksPagosQtd ?? 0;
      const ticketMedio = meuResumo?.ticketMedio ?? 0;
      const conversaoPct = meuResumo?.conversaoPct ?? 0;

      const resumoVendedor = minhasSolicitacoes.map((s) => {
        const tel = (s.telefone || "").replace(/\D/g, "");
        const wa = tel.length >= 10 ? (tel.startsWith("55") ? tel : `55${tel}`) : "";
        return {
          id: s.id,
          criadoEm: s.criadoEm,
          atualizadoEm: s.atualizadoEm,
          status: s.status,
          paciente: s.paciente,
          cpf: s.cpf,
          cpfMascarado: mascararCpfAdmin(s.cpf),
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
          tokenValidacao: s.tokenValidacao,
          entregueEm: s.entregueEm,
          pdfFinalGeradoEm: s.pdfFinalGeradoEm,
          temPdf: Boolean(s.tokenValidacao && s.input?.cid),
          ultimaEtapa: s.ultimaEtapa || null,
          ultimaEtapaLabel: labelEtapaFunil(s.ultimaEtapa),
          ultimaEtapaDescricao: "",
          ultimaEtapaEm: s.ultimaEtapaEm || null,
          recuperacaoConsentida: Boolean(s.recuperacaoConsentidaEm),
          recuperacaoConsentidaEm: s.recuperacaoConsentidaEm || null,
          criadoPorId: s.criadoPorId || actor.userId,
          criadoPorNome: s.criadoPorNome || actor.nome,
          modeloPdf: s.input?.modeloPdf || "hospital",
          dataNascimento: s.input?.dataNascimento || "",
          horaChegada: s.input?.horaChegada || "09:00",
          rua: s.input?.rua || "",
          numero: s.input?.numero || "",
          cep: s.input?.cepPaciente || "",
          cidade: s.input?.cidadePaciente || s.input?.unidadeSelecionada?.cidade || "",
          uf: s.input?.ufPaciente || s.input?.unidadeSelecionada?.uf || "SP",
          clinicaNome: s.input?.unidadeSelecionada?.nome || "",
          clinicaEndereco: s.input?.unidadeSelecionada?.endereco || "",
        };
      });

      return {
        success: true as const,
        role: "vendedor" as const,
        periodo: data.periodo,
        user: {
          id: actor.userId,
          nome: actor.nome,
          email: actor.email,
          comissaoPct: actor.comissaoPct,
          comissaoTipo: actor.comissaoTipo,
          comissaoFixaPorVenda: actor.comissaoFixaPorVenda,
        },
        durableStorage: hasDurableRedis(),
        redisDebug: redisEnvDebug(),
        stats: {
          totalPreviews: minhasSolicitacoes.length,
          previewsHoje: todasMinhas.filter((s) => isTodayBrazil(s.criadoEm, now)).length,
          pendentes: pendentesManuais,
          concluidos,
          cancelados,
          pagos: vendasPagasQtd,
          entregues: concluidos,
          pagamentosPendentes: pixPendentes,
          pagamentosFalhos: 0,
          totalAcessos: 0,
          sessoesRastreadas: 0,
          sessoesInativas: 0,
          comPrevia: minhasSolicitacoes.length,
          pedidosPixPagos: vendasPagasQtd,
          faturamentoBruto,
          faturamentoLiquido: liquidoPlataforma,
          liquidoHoje,
          comissaoValor,
          comissaoHojeValor,
          vendidoBrutoHoje,
          vendasPagasHojeQtd,
          linksGerados,
          linksPagos,
          faturamentoHoje: vendidoBrutoHoje,
          ticketMedio,
          conversaoPct,
        },
        rankingVendedores,
        eventosRecentes: [] as Array<{ id: string; tipo: string; resumo: string; referenciaId?: string; em: string }>,
        alertas: [] as Array<{ id: string; nivel: "info" | "warning" | "critical"; titulo: string; descricao: string }>,
        charts: null,
        solicitacoes: resumoVendedor,
        acessos: [] as Array<{
          id: string;
          em: string;
          path: string;
          step?: string;
          sessionHash: string;
          utmSource?: string;
          utmMedium?: string;
          utmCampaign?: string;
          origem: string;
          etapaLabel: string;
          etapaDescricao: string;
        }>,
      };
    }

    const [todasSolicitacoes, todosAcessos, todosPagamentos, eventosRecentes, resumoEquipe] =
      await Promise.all([
        listarSolicitacoes(),
        listarAcessos(20_000),
        listarPagamentos(),
        listarEventosOperacionais(25),
        calcularResumoGatewayEquipe(data.periodo),
      ]);

    const solicitacoes = todasSolicitacoes.filter((s) => inPeriod(s.criadoEm));
    const acessos = todosAcessos.filter((a) => inPeriod(a.em));
    const pagamentosPeriodo = todosPagamentos.filter((p) =>
      inPeriod(p.status === "paid" ? p.paidAt || p.createdAt : p.createdAt),
    );
    const rankingVendedores = sanitizarRankingVendedores(resumoEquipe.membros);

    const previewsHoje = todasSolicitacoes.filter((s) => isTodayBrazil(s.criadoEm, now)).length;
    const entregues = solicitacoes.filter((s) => s.status === "entregue").length;
    const cancelados = solicitacoes.filter((s) => s.status === "cancelado").length;
    const pendentes = solicitacoes.filter((s) => s.status === "preview").length;
    const concluidos = entregues;
    const comPrevia = solicitacoes.filter((s) => Boolean(s.tokenValidacao && s.cid)).length;

    // REGRA: Faturamento confirmado = APENAS Pix realmente confirmado (status === "paid").
    const pagosPixTodos = todosPagamentos.filter((p) => p.status === "paid");
    const pagamentosPendentes = pagamentosPeriodo.filter((p) => p.status === "pending").length;
    const pagamentosFalhos = pagamentosPeriodo.filter(
      (p) => p.status === "failed" || p.status === "expired",
    ).length;

    const faturamentoBruto = resumoEquipe.totais.totalGeralVendido;
    const vendidoBrutoHoje = resumoEquipe.totais.totalGeralVendidoHoje;
    const faturamentoHoje = vendidoBrutoHoje;
    const faturamentoLiquido = resumoEquipe.totais.totalGeralLiquido;
    const liquidoHoje = resumoEquipe.totais.totalGeralLiquidoHoje;
    const comissaoValor = resumoEquipe.totais.totalEquipeComissoes;
    const comissaoHojeValor = resumoEquipe.totais.totalEquipeComissoesHoje;
    const pagos = resumoEquipe.totais.totalGeralVendasQtd;
    const vendasPagasHojeQtd =
      resumoEquipe.membros.reduce((sum, m) => sum + m.vendasPagasHojeQtd, 0) +
      resumoEquipe.direto.vendasPagasHojeQtd;
    const ticketMedio = pagos > 0 ? Math.round((faturamentoBruto / pagos) * 100) / 100 : 0;
    const tentativas = pagos + pendentes + pagamentosPendentes;

    const dias = 14;
    const receitaPorDia: { dia: string; label: string; bruto: number; pedidos: number }[] = [];
    for (let i = dias - 1; i >= 0; i--) {
      const key = shiftDateKey(todayKey, -i);
      const [, mo, da] = key.split("-");
      const doDia = pagosPixTodos.filter((p) => dateKeyBrazil(p.paidAt || p.createdAt) === key);
      const brutoPix = doDia.reduce((sum, p) => sum + (p.amount || 0), 0);
      receitaPorDia.push({
        dia: key,
        label: `${da}/${mo}`,
        bruto: Math.round(brutoPix * 100) / 100,
        pedidos: doDia.length,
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
        cpfMascarado: mascararCpfAdmin(s.cpf),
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
        tokenValidacao: s.tokenValidacao,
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
        criadoPorId: s.criadoPorId || "owner",
        criadoPorNome: s.criadoPorNome || "Site / Admin",
        modeloPdf: s.input?.modeloPdf || "hospital",
        dataNascimento: s.input?.dataNascimento || "",
        horaChegada: s.input?.horaChegada || "09:00",
        rua: s.input?.rua || "",
        numero: s.input?.numero || "",
        cep: s.input?.cepPaciente || "",
        cidade: s.input?.cidadePaciente || s.input?.unidadeSelecionada?.cidade || "",
        uf: s.input?.ufPaciente || s.input?.unidadeSelecionada?.uf || "SP",
        clinicaNome: s.input?.unidadeSelecionada?.nome || "",
        clinicaEndereco: s.input?.unidadeSelecionada?.endereco || "",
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

    const alertas: Array<{
      id: string;
      nivel: "info" | "warning" | "critical";
      titulo: string;
      descricao: string;
    }> = [];
    if (!hasDurableRedis()) {
      alertas.push({
        id: "no-redis",
        nivel: "critical",
        titulo: "Armazenamento durável não detectado",
        descricao: "Configure UPSTASH_REDIS_REST_URL/KV_REST_API_URL para persistência compartilhada.",
      });
    }
    const limitePixAntigo = Date.now() - 30 * 60 * 1000;
    const pixAntigosPendentes = todosPagamentos.filter(
      (p) => p.status === "pending" && Date.parse(p.createdAt || "") <= limitePixAntigo,
    ).length;
    if (pixAntigosPendentes > 0) {
      alertas.push({
        id: "pix-stale",
        nivel: "warning",
        titulo: `${pixAntigosPendentes} pagamento(s) Pix pendente(s) há mais de 30 min`,
        descricao: "Verifique confirmações no gateway ou contatos elegíveis para acompanhamento.",
      });
    }
    if (sessoesInativas > 0) {
      alertas.push({
        id: "inactive-sessions",
        nivel: "info",
        titulo: `${sessoesInativas} sessão(ões) inativa(s) no funil`,
        descricao: "Sessões com mais de 30 minutos sem nova etapa registrada.",
      });
    }

    return {
      success: true as const,
      role: "owner" as const,
      periodo: data.periodo,
      user: {
        id: "owner",
        nome: "Administrador",
        email: "admin",
        comissaoPct: 0,
        comissaoTipo: "percentual_bruto" as const,
        comissaoFixaPorVenda: 0,
      },
      durableStorage: hasDurableRedis(),
      redisDebug: redisEnvDebug(),
      stats: {
        totalPreviews: solicitacoes.length,
        previewsHoje,
        pendentes,
        concluidos,
        cancelados,
        pagos,
        entregues,
        pagamentosPendentes,
        pagamentosFalhos,
        totalAcessos: acessos.length,
        sessoesRastreadas: ultimaEtapaPorSessao.size,
        sessoesInativas,
        comPrevia,
        pedidosPixPagos: pagos,
        faturamentoBruto,
        faturamentoLiquido,
        liquidoHoje,
        comissaoValor,
        comissaoHojeValor,
        vendidoBrutoHoje,
        vendasPagasHojeQtd,
        linksGerados: resumoEquipe.direto.linksGeradosQtd + resumoEquipe.membros.reduce((s, m) => s + m.linksGeradosQtd, 0),
        linksPagos: resumoEquipe.direto.linksPagosQtd + resumoEquipe.membros.reduce((s, m) => s + m.linksPagosQtd, 0),
        faturamentoHoje,
        ticketMedio,
        conversaoPct: tentativas > 0 ? Math.round((pagos / tentativas) * 1000) / 10 : 0,
      },
      rankingVendedores,
      eventosRecentes,
      alertas,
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
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    const registro = await buscarSolicitacao(data.id);
    if (!registro) return { success: false as const, message: "Solicitação não encontrada" };
    if (actor.role === "vendedor" && !leadPertenceAoVendedor(registro, actor)) {
      return { success: false as const, message: "Sem permissão para acessar este documento." };
    }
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
        status: registro.status,
        pdfFinalGeradoEm: new Date().toISOString(),
      });
    }

    void registrarEventoOperacional({
      tipo: data.somenteVisualizar ? "document.pdf_viewed" : "document.pdf_generated",
      resumo: `${data.somenteVisualizar ? "PDF visualizado" : "PDF final baixado"} (${registro.paciente}) por ${actor.nome}`,
      referenciaId: registro.id,
      actorId: actor.userId,
      actorNome: actor.nome,
      actorEmail: actor.email,
      actorRole: actor.role,
      status: "ok",
    }).catch(() => {});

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
        status: z.enum(["preview", "pago", "entregue", "cancelado"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    const registro = await buscarSolicitacao(data.id);
    if (!registro) return { success: false as const, message: "Solicitação não encontrada" };
    if (actor.role === "vendedor" && !leadPertenceAoVendedor(registro, actor)) {
      return { success: false as const, message: "Sem permissão para alterar este cliente." };
    }
    const patch =
      data.status === "entregue"
        ? { status: data.status, entregueEm: new Date().toISOString() }
        : { status: data.status };
    const updated = await atualizarSolicitacao(data.id, patch);
    if (!updated) return { success: false as const, message: "Solicitação não encontrada" };
    await registrarEventoOperacional({
      tipo: "request.status_updated",
      resumo: `Status de ${updated.paciente} atualizado para ${data.status} por ${actor.nome}`,
      referenciaId: data.id,
      actorId: actor.userId,
      actorNome: actor.nome,
      actorEmail: actor.email,
      actorRole: actor.role,
      status: "ok",
      detalhes: `Status anterior: ${registro.status} -> Novo: ${data.status}`,
    });
    try {
      const eventType =
        data.status === "pago"
          ? "payment.confirmed"
          : data.status === "entregue"
            ? "request.completed"
            : data.status === "cancelado"
              ? "lead.unsubscribed"
              : "form.step_completed";
      await emitirEventoCore({
        event_type: eventType,
        request_ref: updated.id,
        lead_ref: {
          name: updated.paciente,
          phone_e164: updated.telefone,
          email: updated.email,
        },
        metadata: {
          status: data.status,
          source: "admin_manual_status",
          days_requested: updated.diasAfastamento,
        },
      });
    } catch (err) {
      console.error("[adminMarcarStatus] emitirEventoCore falhou", err);
    }
    return { success: true as const };
  });

export const adminAtribuirVendedorLead = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        id: z.string().min(1),
        vendedorId: z.string().min(1), // "owner" ou id do vendedor
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    if (data.vendedorId === "owner") {
      const updated = await atualizarSolicitacao(data.id, {
        criadoPorId: "owner",
        criadoPorNome: "Site / Admin",
        criadoPorEmail: "admin",
      });
      if (!updated) return { success: false as const, message: "Cliente não encontrado." };
      await registrarEventoOperacional({
        tipo: "request.assigned_seller",
        resumo: `Cliente ${updated.paciente} movido para Site / Admin`,
        referenciaId: data.id,
        actorId: "owner",
        actorNome: "Administrador",
        actorEmail: "admin",
        actorRole: "owner",
        status: "ok",
      });
      return { success: true as const };
    }
    const user = await buscarAdminUserPorId(data.vendedorId);
    if (!user) return { success: false as const, message: "Vendedor não encontrado." };
    const updated = await atualizarSolicitacao(data.id, {
      criadoPorId: user.id,
      criadoPorNome: user.nome,
      criadoPorEmail: user.email,
    });
    if (!updated) return { success: false as const, message: "Cliente não encontrado." };
    await registrarEventoOperacional({
      tipo: "request.assigned_seller",
      resumo: `Cliente ${updated.paciente} atribuído a ${user.nome}`,
      referenciaId: data.id,
      actorId: "owner",
      actorNome: "Administrador",
      actorEmail: "admin",
      actorRole: "owner",
      status: "ok",
      detalhes: `Responsável: ${user.nome} (${user.email})`,
    });
    return { success: true as const };
  });

export const adminExcluirLead = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ session: z.string().min(1), id: z.string().min(1) }).parse(d),
  )
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    const registro = await buscarSolicitacao(data.id);
    if (!registro) return { success: false as const, message: "Lead não encontrado" };
    if (actor.role === "vendedor" && !leadPertenceAoVendedor(registro, actor)) {
      return { success: false as const, message: "Sem permissão para excluir este cliente." };
    }
    const ok = await excluirSolicitacao(data.id);
    if (!ok) return { success: false as const, message: "Lead não encontrado" };
    await registrarEventoOperacional({
      tipo: "request.deleted",
      resumo: `Cliente excluído (${registro.paciente}) por ${actor.nome}`,
      referenciaId: data.id,
      actorId: actor.userId,
      actorNome: actor.nome,
      actorEmail: actor.email,
      actorRole: actor.role,
      status: "aviso",
    });
    return { success: true as const };
  });

export const adminListarNotificacoesPix = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    const [pagamentos, links, users] = await Promise.all([
      listarPagamentos(),
      listarLinksPagamento(500),
      listarAdminUsers(),
    ]);
    const usersById = new Map(users.map((u) => [u.id, u.nome]));
    const linksByCode = new Map(links.map((l) => [l.code, l]));
    const seenOrderIds = new Set<string>();
    const seenTxnIds = new Set<string>();
    const seenLinkCodes = new Set<string>();

    const notificacoes: Array<{
      id: string;
      orderId: string;
      amount: number;
      amountFormatted: string;
      vendedorNome: string;
      clienteNome: string;
      paidAt: string;
      resumo: string;
    }> = [];

    for (const p of pagamentos) {
      if (p.status !== "paid") continue;
      seenOrderIds.add(p.orderId);
      if (p.transactionId) seenTxnIds.add(p.transactionId);
      if (p.pixLinkCode) seenLinkCodes.add(p.pixLinkCode);
      const link = p.pixLinkCode ? linksByCode.get(p.pixLinkCode) : undefined;
      const sellerId = p.criadoPorId || link?.criadoPorId;
      if (actor.role === "vendedor" && sellerId !== actor.userId) continue;
      const vendedorNome =
        p.criadoPorNome ||
        (sellerId ? usersById.get(sellerId) : undefined) ||
        link?.criadoPorNome ||
        "Direto / Site";
      const amountFmt = formatarPreco(p.amount || 0);
      const paidAt = p.paidAt || p.createdAt;
      notificacoes.push({
        id: p.orderId,
        orderId: p.orderId,
        amount: p.amount || 0,
        amountFormatted: amountFmt,
        vendedorNome,
        clienteNome: p.customer?.name || "Cliente",
        paidAt,
        resumo: `Venda aprovada (${amountFmt}) — ${vendedorNome}`,
      });
    }

    for (const l of links) {
      if (l.paymentStatus !== "paid") continue;
      if (
        seenLinkCodes.has(l.code) ||
        (l.orderId && seenOrderIds.has(l.orderId)) ||
        (l.transactionId && seenTxnIds.has(l.transactionId))
      ) {
        continue;
      }
      if (actor.role === "vendedor" && l.criadoPorId !== actor.userId) continue;
      const vendedorNome =
        l.criadoPorNome ||
        (l.criadoPorId ? usersById.get(l.criadoPorId) : undefined) ||
        "Direto / Site";
      const amountFmt = formatarPreco(l.amount || 0);
      const paidAt = l.paidAt || l.createdAt;
      notificacoes.push({
        id: `link_${l.code}`,
        orderId: l.orderId || l.code,
        amount: l.amount || 0,
        amountFormatted: amountFmt,
        vendedorNome,
        clienteNome: l.name || "Cliente",
        paidAt,
        resumo: `Venda aprovada (${amountFmt}) — ${vendedorNome}`,
      });
    }

    notificacoes.sort((a, b) => Date.parse(b.paidAt || "") - Date.parse(a.paidAt || ""));
    return {
      success: true as const,
      notificacoes: notificacoes.slice(0, 25),
    };
  });

export const adminObterPushConfig = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    const [vapid, subs] = await Promise.all([
      getOrCreateVapidKeys(),
      listarAdminPushSubscriptions(actor.userId),
    ]);
    return {
      success: true as const,
      publicKey: vapid.publicKey,
      subscriptionsCount: subs.length,
    };
  });

export const adminRegistrarPushSubscription = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        subscription: z.object({
          endpoint: z.string().url(),
          expirationTime: z.number().nullable().optional(),
          keys: z.object({
            p256dh: z.string().min(1),
            auth: z.string().min(1),
          }),
        }),
        userAgent: z.string().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    await salvarAdminPushSubscription({
      endpoint: data.subscription.endpoint,
      expirationTime: data.subscription.expirationTime ?? null,
      keys: data.subscription.keys,
      ownerId: actor.userId,
      userAgent: data.userAgent,
    });
    const mine = await listarAdminPushSubscriptions(actor.userId);
    return {
      success: true as const,
      subscriptionsCount: mine.length,
    };
  });

export const adminRemoverPushSubscription = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        endpoint: z.string().url(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    await removerAdminPushSubscription(data.endpoint);
    const mine = await listarAdminPushSubscriptions(actor.userId);
    return {
      success: true as const,
      subscriptionsCount: mine.length,
    };
  });

export const adminEnviarNotificacaoTeste = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    const result = await enviarPushParaAdmin({
      title: "Venda aprovada! (teste)",
      body: `Você recebeu R$ 29,90 — ${actor.nome}`,
      url: "/MfcgzQhVNZkBWLL",
      tag: `pix-test-${Date.now()}`,
      targetOwnerIds: [actor.userId],
    });
    return {
      success: true as const,
      ...result,
    };
  });

export const adminRevogarConsentimento = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ session: z.string().min(1), id: z.string().min(1) }).parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const prev = await buscarSolicitacao(data.id);
    const ok = await revogarConsentimentoRecuperacao(data.id);
    if (!ok) {
      return {
        success: false as const,
        message: "Lead não encontrado ou sem autorização de recuperação ativa.",
      };
    }
    try {
      await emitirEventoCore({
        event_type: "lead.unsubscribed",
        request_ref: data.id,
        lead_ref: {
          name: prev?.paciente,
          phone_e164: prev?.telefone,
          email: prev?.email,
        },
        metadata: { reason: "admin_revoked_recovery_consent" },
      });
    } catch (err) {
      console.error("[adminRevogarConsentimento] emitirEventoCore falhou", err);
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
    try {
      await emitirEventoCore({
        event_type: data.step <= 1 ? "form.started" : "form.step_completed",
        metadata: {
          step: data.step,
          step_label: labelEtapaFunil(String(data.step)),
          session_ref: sessionHash,
          utm_source: data.utmSource ?? null,
          utm_medium: data.utmMedium ?? null,
          utm_campaign: data.utmCampaign ?? null,
        },
      });
    } catch (err) {
      console.error("[adminRegistrarAcesso] emitirEventoCore falhou", err);
    }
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
      (process.env.NODE_ENV === "production"
        ? "https://www.meuatestado.co"
        : "http://localhost:8081")
    );
  }
}

const manualSchema = z.object({
  session: z.string().min(1),
  modeloPdf: z.enum(["hospital", "meuatestado"]).optional().default("hospital"),
  hospitalId: z.string().min(1),
  nome: z.string().min(2),
  cpf: z
    .string()
    .min(11)
    .refine((v) => validateCpfFormatAndDigits(v).valid, "CPF inválido"),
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
  incluirQrCode: z.boolean().optional().default(true),
  gerarComMarcaDagua: z.boolean().optional().default(false),
  baixarPdf: z.boolean().optional().default(true),
  editarLeadId: z.string().optional(),
});

export const adminCriarManual = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).passthrough().parse(d))
  .handler(async ({ data: rawData }) => {
    const actor = await resolverAtorSessao(rawData.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    const meta = clientMeta();

    const parsed = manualSchema.safeParse(rawData);
    if (!parsed.success) {
      const primeiroErro = parsed.error.issues[0];
      const campo = primeiroErro?.path?.join(".") || "formulário";
      const msg =
        primeiroErro?.message && primeiroErro.message !== "Required"
          ? `${primeiroErro.message} (${campo})`
          : `Campo obrigatório inválido ou vazio: ${campo}`;
      const nomeTentado = typeof rawData.nome === "string" ? rawData.nome.trim() : "";
      await registrarEventoOperacional({
        tipo: "request.manual_failed",
        resumo: `Falha ao gerar atestado manual por ${actor.nome}: ${msg}`,
        actorId: actor.userId,
        actorNome: actor.nome,
        actorEmail: actor.email,
        actorRole: actor.role,
        status: "erro",
        detalhes: `${nomeTentado ? `Paciente: ${nomeTentado} | ` : ""}Erro de validação: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
        ip: meta.ip,
      }).catch(() => {});
      return { success: false as const, message: msg };
    }

    const data = parsed.data;
    const hospital = getHospitalById(data.hospitalId);
    if (!hospital) {
      await registrarEventoOperacional({
        tipo: "request.manual_failed",
        resumo: `Falha ao gerar atestado manual por ${actor.nome}: Hospital inválido (${data.hospitalId})`,
        actorId: actor.userId,
        actorNome: actor.nome,
        actorEmail: actor.email,
        actorRole: actor.role,
        status: "erro",
        ip: meta.ip,
      }).catch(() => {});
      return { success: false as const, message: "Hospital inválido" };
    }

    try {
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

      const registroValidacao = data.incluirQrCode
        ? await salvarValidacao({
            paciente: input.nome,
            cpf,
            cidade: cidadeUf,
            hospital: clinicaNome,
            cid: data.cid,
            doenca: doencaTxt,
            dataAtendimento: formatarDataBr(data.dataInicio),
            periodoAfastamento: dias === 1 ? "1 dia(s)" : `${dias} dia(s)`,
            medico: medicoParaHospital(data.hospitalId).nome,
            crm: formatarCrmMedico(medicoParaHospital(data.hospitalId), uf),
            dataEmissao: `${formatarDataBr(data.dataInicio)} às ${input.horaChegada}`,
          })
        : null;

      const validacaoUrl = registroValidacao
        ? `${origemPublica()}/validar/${registroValidacao.token}`
        : "";

      let lead;
      if (data.editarLeadId) {
        const existente = await buscarSolicitacao(data.editarLeadId);
        if (!existente) {
          return { success: false as const, message: "Cliente não encontrado para edição." };
        }
        if (actor.role === "vendedor" && !leadPertenceAoVendedor(existente, actor)) {
          return { success: false as const, message: "Sem permissão para editar este documento." };
        }
        lead = await atualizarSolicitacao(data.editarLeadId, {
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
          tokenValidacao: registroValidacao?.token ?? existente.tokenValidacao ?? "",
          validacaoUrl: validacaoUrl || existente.validacaoUrl || "",
          input,
          pdfFinalGeradoEm: data.gerarComMarcaDagua
            ? existente.pdfFinalGeradoEm
            : new Date().toISOString(),
        });
        if (!lead) {
          return { success: false as const, message: "Falha ao atualizar documento." };
        }
        await registrarEventoOperacional({
          tipo: "request.manual_updated",
          resumo: `Documento editado (${input.nome}, ${dias} dia(s), CID ${data.cid}) por ${actor.nome}`,
          referenciaId: lead.id,
          actorId: actor.userId,
          actorNome: actor.nome,
          actorEmail: actor.email,
          actorRole: actor.role,
          status: "ok",
          detalhes: `Modelo: ${data.modeloPdf} | Prévia PNG: ${data.gerarComMarcaDagua ? "sim" : "não"} | CPF: ${mascararCpfAdmin(cpf)}`,
          ip: meta.ip,
        });
      } else {
        lead = await salvarSolicitacao({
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
          tokenValidacao: registroValidacao?.token ?? "",
          validacaoUrl,
          ip: meta.ip,
          userAgent: meta.userAgent,
          status: "preview",
          input,
          pdfFinalGeradoEm: data.gerarComMarcaDagua ? undefined : new Date().toISOString(),
          criadoPorId: actor.role === "vendedor" ? actor.userId : "owner",
          criadoPorNome: actor.nome,
          criadoPorEmail: actor.email,
        });

        await registrarEventoOperacional({
          tipo: "request.manual_created",
          resumo: `Atestado manual gerado (${input.nome}, ${dias} dia(s), CID ${data.cid}) por ${actor.nome}`,
          referenciaId: lead.id,
          actorId: actor.userId,
          actorNome: actor.nome,
          actorEmail: actor.email,
          actorRole: actor.role,
          status: "ok",
          detalhes: `Modelo: ${data.modeloPdf} | Prévia PNG: ${data.gerarComMarcaDagua ? "sim" : "não"} | QR: ${data.incluirQrCode ? "sim" : "não"} | CPF: ${mascararCpfAdmin(cpf)}`,
          ip: meta.ip,
        });
      }

      try {
        await emitirEventoCore({
          event_type: "form.step_completed",
          request_ref: lead.id,
          lead_ref: {
            name: input.nome,
            phone_e164: input.telefone,
            email: input.email,
          },
          metadata: {
            source: "admin_manual",
            days_requested: dias,
            is_preview: data.gerarComMarcaDagua,
            awaiting_pix_confirmation: true,
          },
        });
      } catch (err) {
        console.error("[adminCriarManual] emitirEventoCore falhou", err);
      }

      if (!data.baixarPdf) {
        return {
          success: true as const,
          id: lead.id,
          pdf: null as string | null,
          filename: null as string | null,
          formato: data.gerarComMarcaDagua ? ("png_previa" as const) : ("pdf" as const),
        };
      }

      const bytes = await buildAtestadoPdfBytes({
        ...input,
        validacaoUrl: validacaoUrl || undefined,
        omitirQrCode: !data.incluirQrCode,
        marcaDagua: data.gerarComMarcaDagua,
      });

      const slugNome = input.nome
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase()
        .slice(0, 40);
      const filename = data.gerarComMarcaDagua
        ? `previa-atestado-${slugNome || "documento"}.png`
        : `atestado-${slugNome || "documento"}.pdf`;

      return {
        success: true as const,
        id: lead.id,
        pdf: bytesToDataUrl(bytes),
        filename,
        formato: data.gerarComMarcaDagua ? ("png_previa" as const) : ("pdf" as const),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro interno ao gerar atestado manual";
      console.error("[adminCriarManual] erro inesperado", err);
      await registrarEventoOperacional({
        tipo: "request.manual_failed",
        resumo: `Erro ao gerar atestado manual por ${actor.nome}: ${msg}`,
        actorId: actor.userId,
        actorNome: actor.nome,
        actorEmail: actor.email,
        actorRole: actor.role,
        status: "erro",
        detalhes: `Paciente: ${data.nome} | ${msg}`,
        ip: meta.ip,
      }).catch(() => {});
      return { success: false as const, message: msg };
    }
  });

export const adminObterCodigoValidacao = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ session: z.string().min(1), id: z.string().min(1) }).parse(d),
  )
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    const lead = await buscarSolicitacao(data.id);
    if (!lead || !lead.tokenValidacao) return { success: false as const, documentCode: "" };
    if (actor.role === "vendedor" && !leadPertenceAoVendedor(lead, actor)) {
      return { success: false as const, documentCode: "" };
    }
    const rec = await buscarValidacao(lead.tokenValidacao);
    if (!rec) return { success: false as const, documentCode: "" };
    return {
      success: true as const,
      documentCode: rec.documentCode || "",
    };
  });

export const adminRevogarDocumento = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        tokenOrCode: z.string().min(4),
        motivo: z.string().trim().min(3).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const res = await revogarDocumento(data.tokenOrCode, data.motivo);
    if (!res.success) return res;
    await registrarEventoOperacional({
      tipo: "document.revoked",
      resumo: `Documento ${res.documentCode} revogado administrativamente`,
      referenciaId: res.documentCode,
      actorId: "owner",
      actorNome: "Administrador",
      actorEmail: "admin",
      actorRole: "owner",
      status: "aviso",
      detalhes: data.motivo,
    });
    return res;
  });

type CrmIntegrationHealthPayload = {
  checkedAt: string;
  coreSync: {
    status: string;
    lastSyncedAt: string | null;
    receivedEvents: number;
    failedEvents: number;
    pendingEvents: number;
  };
  whatsappCloud: {
    mode?: string;
    provider: string;
    status: string;
    apiVersion: string;
    phoneNumberIdMasked: string | null;
    businessNumberMasked?: string | null;
    accessTokenConfigured: boolean;
    webhookConfigured: boolean;
    lastActivityAt: string | null;
    conversationsCount: number;
    deliveryStats: {
      queued: number;
      sent: number;
      delivered: number;
      read: number;
      failed: number;
    };
    optOutCount: number;
  };
};

export const adminObterSaudeIntegracoes = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const outbox = await obterSaudeOutboxCore();
    const crmBaseUrl =
      readEnv("CRM_API_INTERNAL_URL") ||
      (process.env.NODE_ENV !== "production" ? "http://127.0.0.1:8083" : undefined);
    const internalToken =
      readEnv("INTERNAL_API_TOKEN") ||
      (process.env.NODE_ENV !== "production" ? "dev_internal_api_token_meuatestado_2026_ok" : undefined);

    let crmReachable = false;
    let crmHealth: CrmIntegrationHealthPayload | null = null;
    if (crmBaseUrl && internalToken) {
      try {
        const res = await fetch(`${crmBaseUrl.replace(/\/+$/, "")}/api/v1/crm/integrations/health`, {
          headers: { Authorization: `Bearer ${internalToken}` },
          signal: AbortSignal.timeout(2500),
        });
        if (res.ok) {
          crmReachable = true;
          crmHealth = (await res.json()) as CrmIntegrationHealthPayload;
        }
      } catch {
        crmReachable = false;
      }
    }

    return {
      success: true as const,
      outbox,
      crmReachable,
      crmHealth,
    };
  });

export const adminReprocessarOutboxCrm = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const result = await reprocessarEventosFalhos();
    return { success: true as const, ...result };
  });

export const adminListarLogs = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        limit: z.number().int().min(1).max(2000).optional().default(500),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const todos = await listarEventosOperacionais(data.limit);
    const now = new Date();
    const erros = todos.filter((e) => e.status === "erro" || e.tipo.endsWith("_failed")).length;
    const hoje = todos.filter((e) => isTodayBrazil(e.em, now)).length;
    return {
      success: true as const,
      logs: todos,
      resumo: {
        total: todos.length,
        erros,
        hoje,
      },
    };
  });

export const adminObterConfigGateway = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    const status = await getPaymentGatewayStatus();
    return { success: true as const, ...status };
  });

export const adminAlterarGatewayAtivo = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        provider: z.enum(["ryzehub", "cyberhub"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    await setActivePaymentGateway(data.provider);
    await registrarEventoOperacional({
      tipo: "payment_gateway.switched",
      resumo: `Gateway PIX alterado para ${data.provider === "ryzehub" ? "RyzeHub Payments" : "CyberHub"}`,
      actorId: "owner",
      actorNome: "Administrador",
      actorEmail: "admin",
      actorRole: "owner",
      status: "ok",
    }).catch(() => {});
    const status = await getPaymentGatewayStatus();
    return { success: true as const, ...status };
  });

export const adminTestarGateway = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        provider: z.enum(["ryzehub", "cyberhub"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const res = await testarConexaoGateway(data.provider);
    return { success: true as const, ...res };
  });

let lastAutoSyncMs = 0;

async function autoSincronizarPixRecentes(): Promise<void> {
  const now = Date.now();
  if (now - lastAutoSyncMs < 20_000) return;
  lastAutoSyncMs = now;
  try {
    await sincronizarPagamentosPendentesInterno(8, 3 * 60 * 60 * 1000, "auto");
  } catch (err) {
    console.error("[autoSincronizarPixRecentes] falha", err);
  }
}

async function sincronizarPagamentosPendentesInterno(
  maxToScan: number,
  maxAgeMs: number,
  origem: "auto" | "manual",
) {
  const todos = await listarPagamentos();
  const limite = Date.now() - maxAgeMs;
  const pendentes = todos.filter(
    (p) => p.status === "pending" && p.transactionId && Date.parse(p.createdAt || "") >= limite,
  );

  let verificados = 0;
  let confirmados = 0;
  let erros = 0;

  for (const p of pendentes.slice(0, maxToScan)) {
    verificados++;
    try {
      const remote = await buscarTransacao(p.transactionId);
      if (!isVerifiedPaidTransaction(p.transactionId, p.amountCents, remote)) continue;

      const lockToken = await acquirePagamentoConfirmationLock(p.orderId);
      if (!lockToken) continue;
      try {
        const paidAt = remote.paidAt || new Date().toISOString();
        const fee = remote.feeAmount ?? p.feeAmount;
        const net = remote.netAmount ?? Math.max(0, p.amount - fee);
        const updated = await atualizarPagamento(p.orderId, {
          status: "paid",
          paidAt,
          paidAtUtc: toUtmifyUtc(paidAt),
          feeAmount: fee,
          netAmount: net,
        });
        if (!updated) continue;

        confirmados++;
        let vendedorId = updated.criadoPorId || "";
        let vendedorNome = updated.criadoPorNome || "";
        if (updated.pixLinkCode) {
          if (!vendedorNome || !vendedorId) {
            const linkRec = await buscarLinkPagamento(updated.pixLinkCode);
            vendedorId = vendedorId || linkRec?.criadoPorId || "";
            vendedorNome = vendedorNome || linkRec?.criadoPorNome || "";
          }
          await marcarLinkPagamentoPago(updated.pixLinkCode, updated.transactionId, paidAt);
        }

        await registrarNotificacaoPixAprovado({
          orderId: updated.orderId,
          amount: updated.amount,
          vendedorId: vendedorId || null,
          vendedorNome,
          clienteNome: updated.customer.name,
        });

        const document = updated.customer.document.replace(/\D/g, "");
        if (updated.solicitacaoId) {
          await atualizarSolicitacao(updated.solicitacaoId, { status: "pago" });
        } else if (document.length === 11) {
          await marcarPagoPorCpf(document);
        }

        await reconcileVerifiedPaymentToX1Sale({
          orderId: updated.orderId,
          transactionId: updated.transactionId,
          amountCents: updated.amountCents,
          feeCents: Math.round((fee || 0) * 100),
          paidAt,
          customerPhone: updated.customer.phone,
          customerEmail: updated.customer.email,
        });

        await registrarEventoOperacional({
          tipo: origem === "auto" ? "payment.synced_auto" : "payment.synced_manual",
          resumo: `Pix pendente confirmado (${origem}): R$ ${updated.amount.toFixed(2)} (${updated.customer.name})`,
          referenciaId: updated.orderId,
          actorId: "owner",
          actorNome: origem === "auto" ? "Sistema (Auto-sync)" : "Administrador",
          actorRole: origem === "auto" ? "sistema" : "owner",
          status: "ok",
          detalhes: `txn=${updated.transactionId}`,
        });
      } finally {
        await releasePagamentoConfirmationLock(p.orderId, lockToken).catch(() => {});
      }
    } catch {
      erros++;
    }
  }

  return { verificados, confirmados, erros };
}

export const adminSincronizarPagamentosPendentes = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const res = await sincronizarPagamentosPendentesInterno(40, 7 * 24 * 60 * 60 * 1000, "manual");
    return {
      success: true as const,
      ...res,
    };
  });
