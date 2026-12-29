import { listarSolicitacoes } from "./admin-store.ts";
import { dateKeyBrazil, isInAdminPeriod, isTodayBrazil, type AdminPeriodKey } from "./admin-period.ts";
import { listarAdminUsers, type ComissaoTipo } from "./admin-users-store.ts";
import { listarConvites } from "./convite-store.ts";
import { listarLinksPagamento } from "./link-pagamento-store.ts";
import { listarPagamentos } from "./pagamento-store.ts";
import { precoPorDias } from "./precos-atestado.ts";

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

export type GatewayMemberRow = {
  posicao: number;
  id: string;
  nome: string;
  email: string;
  isDirectOwner: boolean;
  ativo: boolean;
  comissaoPct: number;
  comissaoTipo: ComissaoTipo;
  comissaoFixaPorVenda: number;
  criadoEm: string;
  ultimoLoginEm: string | null;
  vendasPagasQtd: number;
  vendasPagasTotal: number;
  vendidoBrutoHoje: number;
  vendasPagasHojeQtd: number;
  receitaPix: number;
  receitaLiquidaPix: number;
  liquidoPixHoje: number;
  receitaManual: number;
  pendentesQtd: number;
  pendentesTotal: number;
  linksGeradosQtd: number;
  linksPagosQtd: number;
  manuaisCriadosQtd: number;
  manuaisPagosQtd: number;
  convitesCriadosQtd: number;
  comissaoValor: number;
  comissaoHojeValor: number;
  liquidoPlataforma: number;
  liquidoHoje: number;
  ticketMedio: number;
  conversaoPct: number;
};

export type SellerRankingRow = {
  posicao: number;
  id: string;
  nome: string;
  vendasPagasQtd: number;
  vendasPagasTotal: number;
  vendidoBrutoHoje: number;
  isCurrentUser: boolean;
};

export async function calcularResumoGatewayEquipe(
  periodo: AdminPeriodKey = "all",
  customDateKey?: string,
) {
  const [users, solicitacoes, links, pagamentos, convites] = await Promise.all([
    listarAdminUsers(),
    listarSolicitacoes(),
    listarLinksPagamento(500),
    listarPagamentos(),
    listarConvites(500),
  ]);

  const now = new Date();
  const normalizedDate =
    customDateKey && /^\d{4}-\d{2}-\d{2}$/.test(customDateKey) ? customDateKey : undefined;
  const inPeriod = (iso?: string) => {
    if (normalizedDate) {
      if (!iso) return false;
      return dateKeyBrazil(iso) === normalizedDate;
    }
    return isInAdminPeriod(iso, periodo, now);
  };
  const isToday = (iso?: string) => isTodayBrazil(iso, now);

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
    receitaLiquidaPix: number;
    vendidoBrutoHoje: number;
    liquidoPixHoje: number;
    vendasPagasHojeQtd: number;
    pendentesQtd: number;
    pendentesTotal: number;
    linksGeradosQtd: number;
    linksPagosQtd: number;
    manuaisCriadosQtd: number;
    convitesCriadosQtd: number;
  };

  const buckets = new Map<string, Bucket>();
  const getBucket = (key: string): Bucket => {
    let b = buckets.get(key);
    if (!b) {
      b = {
        vendasPagasQtd: 0,
        receitaPix: 0,
        receitaLiquidaPix: 0,
        vendidoBrutoHoje: 0,
        liquidoPixHoje: 0,
        vendasPagasHojeQtd: 0,
        pendentesQtd: 0,
        pendentesTotal: 0,
        linksGeradosQtd: 0,
        linksPagosQtd: 0,
        manuaisCriadosQtd: 0,
        convitesCriadosQtd: 0,
      };
      buckets.set(key, b);
    }
    return b;
  };

  const seenPaidOrderIds = new Set<string>();
  const seenPaidTxnIds = new Set<string>();
  const seenPaidLinkCodes = new Set<string>();

  // REGRA: Faturamento confirmado = APENAS Pix realmente confirmado (status === "paid").
  for (const pag of pagamentos) {
    const paidRefDate = pag.paidAt || pag.createdAt;
    const ownerKey = ownerOfLink(pag.pixLinkCode, pag.criadoPorId);
    const b = getBucket(ownerKey);

    if (pag.status === "paid") {
      seenPaidOrderIds.add(pag.orderId);
      if (pag.transactionId) seenPaidTxnIds.add(pag.transactionId);
      if (pag.pixLinkCode) seenPaidLinkCodes.add(pag.pixLinkCode);

      const pagNet = pag.netAmount && pag.netAmount > 0 ? pag.netAmount : pag.amount || 0;
      if (isToday(paidRefDate)) {
        b.vendasPagasHojeQtd += 1;
        b.vendidoBrutoHoje += pag.amount || 0;
        b.liquidoPixHoje += pagNet;
      }
      if (inPeriod(paidRefDate)) {
        b.vendasPagasQtd += 1;
        b.receitaPix += pag.amount || 0;
        b.receitaLiquidaPix += pagNet;
      }
    } else if (pag.status === "pending" && inPeriod(pag.createdAt)) {
      b.pendentesQtd += 1;
      b.pendentesTotal += pag.amount || 0;
    }
  }

  for (const link of links) {
    const ownerKey = resolveOwner(link.criadoPorId);
    const b = getBucket(ownerKey);
    const refDate = link.paidAt || link.createdAt;

    if (inPeriod(link.createdAt)) {
      b.linksGeradosQtd += 1;
    }

    if (link.paymentStatus === "paid") {
      const alreadyCounted =
        seenPaidLinkCodes.has(link.code) ||
        (link.orderId && seenPaidOrderIds.has(link.orderId)) ||
        (link.transactionId && seenPaidTxnIds.has(link.transactionId));

      if (inPeriod(refDate)) {
        b.linksPagosQtd += 1;
      }
      if (!alreadyCounted) {
        if (isToday(refDate)) {
          b.vendasPagasHojeQtd += 1;
          b.vendidoBrutoHoje += link.amount || 0;
          b.liquidoPixHoje += link.amount || 0;
        }
        if (inPeriod(refDate)) {
          b.vendasPagasQtd += 1;
          b.receitaPix += link.amount || 0;
          b.receitaLiquidaPix += link.amount || 0;
        }
      }
    } else if (!link.orderId && inPeriod(link.createdAt)) {
      b.pendentesQtd += 1;
      b.pendentesTotal += link.amount || 0;
    }
  }

  // Documentos manuais NUNCA inflam faturamento confirmado: ficam pendentes até confirmação real do Pix.
  for (const s of solicitacoes) {
    if (!inPeriod(s.criadoEm)) continue;
    const ownerKey = resolveOwner(s.criadoPorId);
    const b = getBucket(ownerKey);
    if (s.criadoPorId) {
      b.manuaisCriadosQtd += 1;
      if (s.status === "preview") {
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

  const calcComissao = (
    tipo: ComissaoTipo,
    pct: number,
    fixo: number,
    bruto: number,
    liquido: number,
    qtd: number,
  ) => {
    if (tipo === "fixo_por_venda") return round2(qtd * fixo);
    if (tipo === "percentual_liquido") return round2(liquido * (pct / 100));
    return round2(bruto * (pct / 100));
  };

  const buildRow = (
    id: string,
    nome: string,
    email: string,
    isDirectOwner: boolean,
    ativo: boolean,
    comissaoPct: number,
    comissaoTipo: ComissaoTipo,
    comissaoFixaPorVenda: number,
    criadoEm: string,
    ultimoLoginEm: string | null,
  ): GatewayMemberRow => {
    const b = getBucket(id);
    const receitaPix = round2(b.receitaPix);
    const receitaLiquidaPix = round2(b.receitaLiquidaPix);
    const vendasPagasTotal = receitaPix;
    const vendidoBrutoHoje = round2(b.vendidoBrutoHoje);
    const liquidoPixHoje = round2(b.liquidoPixHoje);
    const comissaoValor = isDirectOwner
      ? 0
      : calcComissao(
          comissaoTipo,
          comissaoPct,
          comissaoFixaPorVenda,
          vendasPagasTotal,
          receitaLiquidaPix,
          b.vendasPagasQtd,
        );
    const comissaoHojeValor = isDirectOwner
      ? 0
      : calcComissao(
          comissaoTipo,
          comissaoPct,
          comissaoFixaPorVenda,
          vendidoBrutoHoje,
          liquidoPixHoje,
          b.vendasPagasHojeQtd,
        );
    const liquidoPlataforma = round2(vendasPagasTotal - comissaoValor);
    const liquidoHoje = round2(vendidoBrutoHoje - comissaoHojeValor);
    const totalTentativas = b.vendasPagasQtd + b.pendentesQtd;
    return {
      posicao: 0,
      id,
      nome,
      email,
      isDirectOwner,
      ativo,
      comissaoPct,
      comissaoTipo,
      comissaoFixaPorVenda,
      criadoEm,
      ultimoLoginEm,
      vendasPagasQtd: b.vendasPagasQtd,
      vendasPagasTotal,
      vendidoBrutoHoje,
      vendasPagasHojeQtd: b.vendasPagasHojeQtd,
      receitaPix,
      receitaLiquidaPix,
      liquidoPixHoje,
      receitaManual: 0,
      pendentesQtd: b.pendentesQtd,
      pendentesTotal: round2(b.pendentesTotal),
      linksGeradosQtd: b.linksGeradosQtd,
      linksPagosQtd: b.linksPagosQtd,
      manuaisCriadosQtd: b.manuaisCriadosQtd,
      manuaisPagosQtd: 0,
      convitesCriadosQtd: b.convitesCriadosQtd,
      comissaoValor,
      comissaoHojeValor,
      liquidoPlataforma,
      liquidoHoje,
      ticketMedio: b.vendasPagasQtd > 0 ? round2(vendasPagasTotal / b.vendasPagasQtd) : 0,
      conversaoPct:
        totalTentativas > 0 ? Math.round((b.vendasPagasQtd / totalTentativas) * 1000) / 10 : 0,
    };
  };

  const membros: GatewayMemberRow[] = users
    .map((u) =>
      buildRow(
        u.id,
        u.nome,
        u.email,
        false,
        u.ativo,
        u.comissaoPct,
        u.comissaoTipo ?? "percentual_bruto",
        u.comissaoFixaPorVenda ?? 0,
        u.criadoEm,
        u.ultimoLoginEm ?? null,
      ),
    )
    .sort((a, b) => {
      if (b.vendasPagasTotal !== a.vendasPagasTotal) return b.vendasPagasTotal - a.vendasPagasTotal;
      if (b.vendidoBrutoHoje !== a.vendidoBrutoHoje) return b.vendidoBrutoHoje - a.vendidoBrutoHoje;
      return b.vendasPagasQtd - a.vendasPagasQtd;
    })
    .map((row, idx) => ({ ...row, posicao: idx + 1 }));

  const direto = buildRow(
    "owner",
    "Site / Admin principal (Direto)",
    "admin",
    true,
    true,
    0,
    "percentual_bruto",
    0,
    new Date().toISOString(),
    null,
  );

  const totalEquipeVendido = round2(membros.reduce((s, m) => s + m.vendasPagasTotal, 0));
  const totalEquipeVendidoHoje = round2(membros.reduce((s, m) => s + m.vendidoBrutoHoje, 0));
  const totalEquipeComissoes = round2(membros.reduce((s, m) => s + m.comissaoValor, 0));
  const totalEquipeComissoesHoje = round2(membros.reduce((s, m) => s + m.comissaoHojeValor, 0));
  const totalEquipeLiquido = round2(membros.reduce((s, m) => s + m.liquidoPlataforma, 0));
  const totalEquipeVendasQtd = membros.reduce((s, m) => s + m.vendasPagasQtd, 0);
  const totalEquipePendentesTotal = round2(membros.reduce((s, m) => s + m.pendentesTotal, 0));
  const totalGeralVendido = round2(totalEquipeVendido + direto.vendasPagasTotal);
  const totalGeralVendidoHoje = round2(totalEquipeVendidoHoje + direto.vendidoBrutoHoje);
  const totalGeralVendasQtd = totalEquipeVendasQtd + direto.vendasPagasQtd;

  return {
    periodo,
    membros,
    direto,
    totais: {
      vendedoresTotal: users.length,
      vendedoresAtivos: users.filter((u) => u.ativo).length,
      totalEquipeVendasQtd,
      totalEquipeVendido,
      totalEquipeVendidoHoje,
      totalEquipeComissoes,
      totalEquipeComissoesHoje,
      totalEquipeLiquido,
      totalEquipePendentesTotal,
      totalGeralVendasQtd,
      totalGeralVendido,
      totalGeralVendidoHoje,
      totalGeralLiquido: round2(totalGeralVendido - totalEquipeComissoes),
      totalGeralLiquidoHoje: round2(totalGeralVendidoHoje - totalEquipeComissoesHoje),
      ticketMedioEquipe:
        totalEquipeVendasQtd > 0 ? round2(totalEquipeVendido / totalEquipeVendasQtd) : 0,
    },
  };
}

export function sanitizarRankingVendedores(
  membros: GatewayMemberRow[],
  currentUserId?: string,
): SellerRankingRow[] {
  return membros.map((m) => ({
    posicao: m.posicao,
    id: m.id,
    nome: m.nome,
    vendasPagasQtd: m.vendasPagasQtd,
    vendasPagasTotal: m.vendasPagasTotal,
    vendidoBrutoHoje: m.vendidoBrutoHoje,
    isCurrentUser: Boolean(currentUserId && m.id === currentUserId),
  }));
}
