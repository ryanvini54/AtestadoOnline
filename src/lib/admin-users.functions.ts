import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  listarSolicitacoes,
  mascararCpfAdmin,
  registrarEventoOperacional,
  validarSessaoAdmin,
} from "./admin-store.ts";
import {
  atualizarAdminUser,
  criarAdminUser,
  excluirAdminUser,
  listarAdminUsers,
  resolverAtorSessao,
  toSafeAdminSubUser,
} from "./admin-users-store.ts";
import { listarConvites } from "./convite-store.ts";
import { listarLinksPagamento } from "./link-pagamento-store.ts";
import { listarPagamentos } from "./pagamento-store.ts";
import { precoPorDias } from "./precos-atestado.ts";

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function exigirOwner(session: string) {
  if (!validarSessaoAdmin(session)) {
    throw new Error("AUTH_REQUIRED: Apenas o administrador principal pode acessar esta função.");
  }
}

export type GatewayMemberRow = {
  id: string;
  nome: string;
  email: string;
  isDirectOwner: boolean;
  ativo: boolean;
  comissaoPct: number;
  criadoEm: string;
  ultimoLoginEm: string | null;
  vendasPagasQtd: number;
  vendasPagasTotal: number;
  receitaPix: number;
  receitaManual: number;
  pendentesQtd: number;
  pendentesTotal: number;
  linksGeradosQtd: number;
  linksPagosQtd: number;
  manuaisCriadosQtd: number;
  manuaisPagosQtd: number;
  convitesCriadosQtd: number;
  comissaoValor: number;
  liquidoPlataforma: number;
  ticketMedio: number;
  conversaoPct: number;
};

async function calcularResumoGatewayEquipe(periodoDias?: number) {
  const [users, solicitacoes, links, pagamentos, convites] = await Promise.all([
    listarAdminUsers(),
    listarSolicitacoes(),
    listarLinksPagamento(500),
    listarPagamentos(),
    listarConvites(500),
  ]);

  const cutoffMs =
    periodoDias && periodoDias > 0 ? Date.now() - periodoDias * 24 * 60 * 60 * 1000 : 0;
  const inPeriod = (iso?: string) => {
    if (!cutoffMs || !iso) return true;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms >= cutoffMs : true;
  };

  const linksByCode = new Map(links.map((l) => [l.code, l]));
  const userIds = new Set(users.map((u) => u.id));

  const ownerOfLink = (code?: string, explicitId?: string) => {
    const id = explicitId || (code ? linksByCode.get(code)?.criadoPorId : undefined);
    return id && userIds.has(id) ? id : "owner";
  };

  const resolveOwner = (explicitId?: string) =>
    explicitId && userIds.has(explicitId) ? explicitId : "owner";

  type Bucket = {
    vendasPagasQtd: number;
    receitaPix: number;
    receitaManual: number;
    pendentesQtd: number;
    pendentesTotal: number;
    linksGeradosQtd: number;
    linksPagosQtd: number;
    manuaisCriadosQtd: number;
    manuaisPagosQtd: number;
    convitesCriadosQtd: number;
  };

  const buckets = new Map<string, Bucket>();
  const getBucket = (key: string): Bucket => {
    let b = buckets.get(key);
    if (!b) {
      b = {
        vendasPagasQtd: 0,
        receitaPix: 0,
        receitaManual: 0,
        pendentesQtd: 0,
        pendentesTotal: 0,
        linksGeradosQtd: 0,
        linksPagosQtd: 0,
        manuaisCriadosQtd: 0,
        manuaisPagosQtd: 0,
        convitesCriadosQtd: 0,
      };
      buckets.set(key, b);
    }
    return b;
  };

  const seenPaidOrderIds = new Set<string>();
  const seenPaidTxnIds = new Set<string>();
  const seenPaidLinkCodes = new Set<string>();

  for (const pag of pagamentos) {
    if (!inPeriod(pag.paidAt || pag.createdAt)) continue;
    const ownerKey = ownerOfLink(pag.pixLinkCode, pag.criadoPorId);
    const b = getBucket(ownerKey);
    if (pag.status === "paid") {
      seenPaidOrderIds.add(pag.orderId);
      if (pag.transactionId) seenPaidTxnIds.add(pag.transactionId);
      if (pag.pixLinkCode) seenPaidLinkCodes.add(pag.pixLinkCode);
      b.vendasPagasQtd += 1;
      b.receitaPix += pag.amount || 0;
    } else if (pag.status === "pending") {
      b.pendentesQtd += 1;
      b.pendentesTotal += pag.amount || 0;
    }
  }

  for (const link of links) {
    if (!inPeriod(link.paidAt || link.createdAt)) continue;
    const ownerKey = resolveOwner(link.criadoPorId);
    const b = getBucket(ownerKey);
    b.linksGeradosQtd += 1;
    if (link.paymentStatus === "paid") {
      b.linksPagosQtd += 1;
      const alreadyCounted =
        seenPaidLinkCodes.has(link.code) ||
        (link.orderId && seenPaidOrderIds.has(link.orderId)) ||
        (link.transactionId && seenPaidTxnIds.has(link.transactionId));
      if (!alreadyCounted) {
        b.vendasPagasQtd += 1;
        b.receitaPix += link.amount || 0;
      }
    } else if (!link.orderId) {
      // Link ainda não teve pagamento criado no store de pagamentos
      b.pendentesQtd += 1;
      b.pendentesTotal += link.amount || 0;
    }
  }

  for (const s of solicitacoes) {
    if (!inPeriod(s.criadoEm)) continue;
    const ownerKey = resolveOwner(s.criadoPorId);
    const b = getBucket(ownerKey);
    if (s.criadoPorId) {
      b.manuaisCriadosQtd += 1;
      if (s.status === "pago" || s.status === "entregue") {
        b.manuaisPagosQtd += 1;
        b.vendasPagasQtd += 1;
        b.receitaManual += precoPorDias(s.diasAfastamento || 1);
      } else if (s.status === "preview") {
        b.pendentesQtd += 1;
        b.pendentesTotal += precoPorDias(s.diasAfastamento || 1);
      }
    }
  }

  for (const c of convites) {
    if (!inPeriod(c.criadoEm)) continue;
    const ownerKey = resolveOwner(c.criadoPorId);
    getBucket(ownerKey).convitesCriadosQtd += 1;
  }

  const buildRow = (
    id: string,
    nome: string,
    email: string,
    isDirectOwner: boolean,
    ativo: boolean,
    comissaoPct: number,
    criadoEm: string,
    ultimoLoginEm: string | null,
  ): GatewayMemberRow => {
    const b = getBucket(id);
    const receitaPix = round2(b.receitaPix);
    const receitaManual = round2(b.receitaManual);
    const vendasPagasTotal = round2(receitaPix + receitaManual);
    const comissaoValor = isDirectOwner ? 0 : round2(vendasPagasTotal * (comissaoPct / 100));
    const liquidoPlataforma = round2(vendasPagasTotal - comissaoValor);
    const totalTentativas = b.vendasPagasQtd + b.pendentesQtd;
    return {
      id,
      nome,
      email,
      isDirectOwner,
      ativo,
      comissaoPct,
      criadoEm,
      ultimoLoginEm,
      vendasPagasQtd: b.vendasPagasQtd,
      vendasPagasTotal,
      receitaPix,
      receitaManual,
      pendentesQtd: b.pendentesQtd,
      pendentesTotal: round2(b.pendentesTotal),
      linksGeradosQtd: b.linksGeradosQtd,
      linksPagosQtd: b.linksPagosQtd,
      manuaisCriadosQtd: b.manuaisCriadosQtd,
      manuaisPagosQtd: b.manuaisPagosQtd,
      convitesCriadosQtd: b.convitesCriadosQtd,
      comissaoValor,
      liquidoPlataforma,
      ticketMedio: b.vendasPagasQtd > 0 ? round2(vendasPagasTotal / b.vendasPagasQtd) : 0,
      conversaoPct:
        totalTentativas > 0 ? Math.round((b.vendasPagasQtd / totalTentativas) * 1000) / 10 : 0,
    };
  };

  const membros: GatewayMemberRow[] = users.map((u) =>
    buildRow(u.id, u.nome, u.email, false, u.ativo, u.comissaoPct, u.criadoEm, u.ultimoLoginEm ?? null),
  );
  membros.sort((a, b) => b.vendasPagasTotal - a.vendasPagasTotal);

  const direto = buildRow(
    "owner",
    "Site / Admin principal (Direto)",
    "admin",
    true,
    true,
    0,
    new Date().toISOString(),
    null,
  );

  const totalEquipeVendido = round2(membros.reduce((s, m) => s + m.vendasPagasTotal, 0));
  const totalEquipeComissoes = round2(membros.reduce((s, m) => s + m.comissaoValor, 0));
  const totalEquipeLiquido = round2(membros.reduce((s, m) => s + m.liquidoPlataforma, 0));
  const totalEquipeVendasQtd = membros.reduce((s, m) => s + m.vendasPagasQtd, 0);
  const totalEquipePendentesTotal = round2(membros.reduce((s, m) => s + m.pendentesTotal, 0));
  const totalGeralVendido = round2(totalEquipeVendido + direto.vendasPagasTotal);
  const totalGeralVendasQtd = totalEquipeVendasQtd + direto.vendasPagasQtd;

  return {
    membros,
    direto,
    totais: {
      vendedoresTotal: users.length,
      vendedoresAtivos: users.filter((u) => u.ativo).length,
      totalEquipeVendasQtd,
      totalEquipeVendido,
      totalEquipeComissoes,
      totalEquipeLiquido,
      totalEquipePendentesTotal,
      totalGeralVendasQtd,
      totalGeralVendido,
      totalGeralLiquido: round2(totalGeralVendido - totalEquipeComissoes),
      ticketMedioEquipe:
        totalEquipeVendasQtd > 0 ? round2(totalEquipeVendido / totalEquipeVendasQtd) : 0,
    },
  };
}

export const adminObterSessaoAtual = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) return { success: false as const };
    return { success: true as const, actor };
  });

export const adminListarEquipeGateway = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        periodoDias: z.number().int().min(0).max(3650).optional().default(0),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const resumo = await calcularResumoGatewayEquipe(data.periodoDias || undefined);
    return { success: true as const, ...resumo };
  });

export const adminCriarMembroEquipe = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        nome: z.string().trim().min(2).max(120),
        email: z.string().trim().email().max(160),
        senha: z.string().min(6).max(120),
        comissaoPct: z.number().min(0).max(100).optional().default(0),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const res = await criarAdminUser({
      nome: data.nome,
      email: data.email,
      senha: data.senha,
      comissaoPct: data.comissaoPct,
    });
    if (!res.success) return res;
    await registrarEventoOperacional({
      tipo: "team.member_created",
      resumo: `Acesso de vendedor criado: ${res.user.nome} (${res.user.email})`,
      referenciaId: res.user.id,
    });
    return res;
  });

export const adminAtualizarMembroEquipe = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        id: z.string().min(1),
        nome: z.string().trim().min(2).max(120).optional(),
        ativo: z.boolean().optional(),
        comissaoPct: z.number().min(0).max(100).optional(),
        novaSenha: z.string().max(120).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const res = await atualizarAdminUser(data.id, {
      nome: data.nome,
      ativo: data.ativo,
      comissaoPct: data.comissaoPct,
      novaSenha: data.novaSenha,
    });
    if (!res.success) return res;
    await registrarEventoOperacional({
      tipo: "team.member_updated",
      resumo: `Acesso atualizado: ${res.user.nome} (${res.user.ativo ? "ativo" : "pausado"})`,
      referenciaId: res.user.id,
    });
    return res;
  });

export const adminExcluirMembroEquipe = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ session: z.string().min(1), id: z.string().min(1) }).parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const ok = await excluirAdminUser(data.id);
    if (!ok) return { success: false as const, message: "Membro não encontrado." };
    await registrarEventoOperacional({
      tipo: "team.member_deleted",
      resumo: `Acesso de vendedor removido (${data.id})`,
      referenciaId: data.id,
    });
    return { success: true as const };
  });

export const adminDetalhesVendasMembro = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ session: z.string().min(1), userId: z.string().min(1) }).parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const [users, solicitacoes, links, pagamentos] = await Promise.all([
      listarAdminUsers(),
      listarSolicitacoes(),
      listarLinksPagamento(500),
      listarPagamentos(),
    ]);
    const isOwner = data.userId === "owner";
    const user = isOwner ? null : users.find((u) => u.id === data.userId) ?? null;
    if (!isOwner && !user) {
      return { success: false as const, message: "Vendedor não encontrado." };
    }

    const userIds = new Set(users.map((u) => u.id));
    const matchesOwner = (explicitId?: string) =>
      isOwner ? !explicitId || !userIds.has(explicitId) : explicitId === data.userId;

    const linksByCode = new Map(links.map((l) => [l.code, l]));

    const linksMembro = links
      .filter((l) => matchesOwner(l.criadoPorId))
      .map((l) => ({
        code: l.code,
        nome: l.name,
        cpfMascarado: mascararCpfAdmin(l.cpf),
        dias: l.days,
        valor: l.amount,
        status: l.paymentStatus,
        criadoEm: l.createdAt,
        paidAt: l.paidAt ?? null,
      }));

    const pixPagosMembro = pagamentos
      .filter((p) => {
        const refOwner = p.criadoPorId || (p.pixLinkCode ? linksByCode.get(p.pixLinkCode)?.criadoPorId : undefined);
        return matchesOwner(refOwner);
      })
      .map((p) => ({
        orderId: p.orderId,
        nome: p.customer.name,
        cpfMascarado: mascararCpfAdmin(p.customer.document),
        valor: p.amount,
        liquido: p.netAmount || p.amount,
        status: p.status,
        pixLinkCode: p.pixLinkCode ?? null,
        criadoEm: p.createdAt,
        paidAt: p.paidAt ?? null,
      }));

    const manuaisMembro = solicitacoes
      .filter((s) => (isOwner ? !s.criadoPorId || !userIds.has(s.criadoPorId) : s.criadoPorId === data.userId))
      .map((s) => ({
        id: s.id,
        paciente: s.paciente,
        cpfMascarado: mascararCpfAdmin(s.cpf),
        dias: s.diasAfastamento,
        valor: precoPorDias(s.diasAfastamento || 1),
        status: s.status,
        criadoEm: s.criadoEm,
      }));

    return {
      success: true as const,
      membro: user ? toSafeAdminSubUser(user) : null,
      links: linksMembro,
      pagamentos: pixPagosMembro,
      manuais: manuaisMembro,
    };
  });
