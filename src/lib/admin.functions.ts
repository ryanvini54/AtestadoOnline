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
  mascararCpfAdmin,
  registrarAcesso,
  registrarEventoOperacional,
  salvarSolicitacao,
  removerEventosAnalyticsSession,
  revogarConsentimentoRecuperacao,
  validarSessaoAdmin,
} from "./admin-store.ts";
import { loginAdmin } from "./admin-auth.ts";
import { resolverAtorSessao } from "./admin-users-store.ts";
import { listarLinksPagamento } from "./link-pagamento-store.ts";
import { getHospitalById } from "./hospitais.ts";
import { clientMeta } from "./request-meta.ts";
import { CID_REGEX, normalizarCid } from "./cid-opcoes.ts";
import { textoDoencaNoAtestado } from "./cid-categorias.ts";
import { medicoParaHospital, formatarCrmMedico } from "./medico-atestado.ts";
import { revogarDocumento, salvarValidacao } from "./validacao-store.ts";
import { addDiasIso } from "./funnel-utils.ts";
import { formatarPreco, precoPorDias } from "./precos-atestado.ts";
import { hasDurableRedis, redisEnvDebug } from "./redis.ts";
import { listarPagamentos } from "./pagamento-store.ts";
import { ETAPAS_FUNIL, labelEtapaFunil, numeroEtapaDePath } from "./funnel-etapas.ts";
import { readEnv } from "./env.ts";
import { emitirEventoCore, obterSaudeOutboxCore, reprocessarEventosFalhos } from "./integration-events.ts";
import { validateCpfFormatAndDigits } from "./cpf-validation.ts";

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

export const adminDashboard = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      return {
        success: false as const,
        authError: true as const,
        message: "Sessão admin inválida ou expirada",
      };
    }

    if (actor.role === "vendedor") {
      const [todasSolicitacoes, todosLinks, todosPagamentos] = await Promise.all([
        listarSolicitacoes(),
        listarLinksPagamento(500),
        listarPagamentos(),
      ]);
      const hoje = new Date().toISOString().slice(0, 10);
      const minhasSolicitacoes = todasSolicitacoes.filter((s) => s.criadoPorId === actor.userId);
      const meusLinks = todosLinks.filter((l) => l.criadoPorId === actor.userId);
      const meusLinkCodes = new Set(meusLinks.map((l) => l.code));
      const meusPagamentos = todosPagamentos.filter(
        (p) =>
          p.criadoPorId === actor.userId || (p.pixLinkCode && meusLinkCodes.has(p.pixLinkCode)),
      );

      const seenPaidLinkCodes = new Set<string>();
      let receitaPix = 0;
      let vendasPagasQtd = 0;
      let pixPendentes = 0;
      let faturamentoHoje = 0;

      for (const p of meusPagamentos) {
        if (p.status === "paid") {
          if (p.pixLinkCode) seenPaidLinkCodes.add(p.pixLinkCode);
          receitaPix += p.amount || 0;
          vendasPagasQtd += 1;
          if ((p.paidAt || p.paidAtUtc || "").startsWith(hoje)) {
            faturamentoHoje += p.amount || 0;
          }
        } else if (p.status === "pending") {
          pixPendentes += 1;
        }
      }

      for (const l of meusLinks) {
        if (l.paymentStatus === "paid" && !seenPaidLinkCodes.has(l.code)) {
          receitaPix += l.amount || 0;
          vendasPagasQtd += 1;
          if ((l.paidAt || l.createdAt).startsWith(hoje)) {
            faturamentoHoje += l.amount || 0;
          }
        } else if (l.paymentStatus === "pending" && !l.orderId) {
          pixPendentes += 1;
        }
      }

      const manuaisPagos = minhasSolicitacoes.filter(
        (s) => s.status === "pago" || s.status === "entregue",
      );
      const receitaManual = manuaisPagos.reduce(
        (sum, s) => sum + precoPorDias(s.diasAfastamento || 1),
        0,
      );
      const manuaisPagosHoje = manuaisPagos
        .filter((s) => (s.entregueEm || s.atualizadoEm || s.criadoEm).startsWith(hoje))
        .reduce((sum, s) => sum + precoPorDias(s.diasAfastamento || 1), 0);

      vendasPagasQtd += manuaisPagos.length;
      faturamentoHoje += manuaisPagosHoje;

      const faturamentoBruto = Math.round((receitaPix + receitaManual) * 100) / 100;
      const comissaoValor =
        Math.round(faturamentoBruto * (actor.comissaoPct / 100) * 100) / 100;
      const liquidoPlataforma = Math.round((faturamentoBruto - comissaoValor) * 100) / 100;
      const pendentes = minhasSolicitacoes.filter((s) => s.status === "preview").length;
      const concluidos = minhasSolicitacoes.filter((s) => s.status === "entregue").length;
      const cancelados = minhasSolicitacoes.filter((s) => s.status === "cancelado").length;
      const linksPagos = meusLinks.filter((l) => l.paymentStatus === "paid").length;
      const ticketMedio =
        vendasPagasQtd > 0 ? Math.round((faturamentoBruto / vendasPagasQtd) * 100) / 100 : 0;
      const tentativas = vendasPagasQtd + pixPendentes + pendentes;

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
        };
      });

      return {
        success: true as const,
        role: "vendedor" as const,
        user: {
          id: actor.userId,
          nome: actor.nome,
          email: actor.email,
          comissaoPct: actor.comissaoPct,
        },
        durableStorage: hasDurableRedis(),
        redisDebug: redisEnvDebug(),
        stats: {
          totalPreviews: minhasSolicitacoes.length,
          previewsHoje: minhasSolicitacoes.filter((s) => s.criadoEm.startsWith(hoje)).length,
          pendentes,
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
          pedidosPixPagos: linksPagos,
          faturamentoBruto,
          faturamentoLiquido: liquidoPlataforma,
          comissaoValor,
          linksGerados: meusLinks.length,
          linksPagos,
          faturamentoHoje: Math.round(faturamentoHoje * 100) / 100,
          ticketMedio,
          conversaoPct: tentativas > 0 ? Math.round((vendasPagasQtd / tentativas) * 1000) / 10 : 0,
        },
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

    const [solicitacoes, acessos, pagamentos, eventosRecentes] = await Promise.all([
      listarSolicitacoes(),
      listarAcessos(20_000),
      listarPagamentos(),
      listarEventosOperacionais(25),
    ]);
    const hoje = new Date().toISOString().slice(0, 10);
    const previewsHoje = solicitacoes.filter((s) => s.criadoEm.startsWith(hoje)).length;
    const entregues = solicitacoes.filter((s) => s.status === "entregue").length;
    const cancelados = solicitacoes.filter((s) => s.status === "cancelado").length;
    const pendentes = solicitacoes.filter((s) => s.status === "preview").length;
    const concluidos = entregues;
    const pagos = solicitacoes.filter((s) => s.status === "pago" || s.status === "entregue").length;
    const comPrevia = solicitacoes.filter((s) => Boolean(s.tokenValidacao && s.cid)).length;

    const pagosPix = pagamentos.filter((p) => p.status === "paid");
    const pagamentosPendentes = pagamentos.filter((p) => p.status === "pending").length;
    const pagamentosFalhos = pagamentos.filter(
      (p) => p.status === "failed" || p.status === "expired",
    ).length;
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
    const pixAntigosPendentes = pagamentos.filter(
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
      user: {
        id: "owner",
        nome: "Administrador",
        email: "admin",
        comissaoPct: 0,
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
        pedidosPixPagos: pagosPix.length,
        faturamentoBruto: Math.round((faturamentoBruto || receitaEstimadaLeads) * 100) / 100,
        faturamentoLiquido: Math.round((faturamentoLiquido || receitaEstimadaLeads) * 100) / 100,
        comissaoValor: 0,
        linksGerados: 0,
        linksPagos: 0,
        faturamentoHoje: Math.round(faturamentoHoje * 100) / 100,
        ticketMedio: Math.round(ticketMedio * 100) / 100,
        conversaoPct: comPrevia > 0 ? Math.round((pagos / comPrevia) * 1000) / 10 : 0,
      },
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
    if (actor.role === "vendedor" && registro.criadoPorId !== actor.userId) {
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
        status: z.enum(["preview", "pago", "entregue", "cancelado"]),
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
    await registrarEventoOperacional({
      tipo: "request.status_updated",
      resumo: `Status da solicitação atualizado para ${data.status}`,
      referenciaId: data.id,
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
});

export const adminCriarManual = createServerFn({ method: "POST" })
  .validator((d: unknown) => manualSchema.parse(d))
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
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
      tokenValidacao: registroValidacao?.token ?? "",
      validacaoUrl,
      ip: meta.ip,
      userAgent: meta.userAgent,
      status: data.gerarComMarcaDagua ? "preview" : "pago",
      input,
      pdfFinalGeradoEm: data.gerarComMarcaDagua ? undefined : new Date().toISOString(),
      criadoPorId: actor.role === "vendedor" ? actor.userId : "owner",
      criadoPorNome: actor.nome,
      criadoPorEmail: actor.email,
    });

    await registrarEventoOperacional({
      tipo: "request.manual_created",
      resumo: `Solicitação manual criada (${dias} dia(s)) por ${actor.nome}`,
      referenciaId: lead.id,
    });

    try {
      await emitirEventoCore({
        event_type: data.gerarComMarcaDagua ? "form.step_completed" : "payment.confirmed",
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
