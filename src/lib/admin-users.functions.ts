import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  criarSessaoSubAdmin,
  listarSolicitacoes,
  mascararCpfAdmin,
  registrarEventoOperacional,
  validarSessaoAdmin,
} from "./admin-store.ts";
import { calcularResumoGatewayEquipe, type GatewayMemberRow } from "./admin-gateway-calc.ts";
import {
  atualizarAdminUser,
  buscarAdminUserPorId,
  criarAdminUser,
  excluirAdminUser,
  listarAdminUsers,
  resolverAtorSessao,
  toSafeAdminSubUser,
} from "./admin-users-store.ts";
import { listarLinksPagamento } from "./link-pagamento-store.ts";
import { listarPagamentos } from "./pagamento-store.ts";
import { precoPorDias } from "./precos-atestado.ts";

export type { GatewayMemberRow };

function exigirOwner(session: string) {
  if (!validarSessaoAdmin(session)) {
    throw new Error("AUTH_REQUIRED: Apenas o administrador principal pode acessar esta função.");
  }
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
        periodo: z.enum(["all", "today", "yesterday", "7d", "30d"]).optional().default("all"),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const resumo = await calcularResumoGatewayEquipe(data.periodo);
    return { success: true as const, ...resumo };
  });

export const adminEntrarComoVendedor = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        userId: z.string().min(1),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const user = await buscarAdminUserPorId(data.userId);
    if (!user) {
      return { success: false as const, message: "Vendedor não encontrado." };
    }
    if (!user.ativo) {
      return {
        success: false as const,
        message: "Este vendedor está pausado. Ative o acesso antes de entrar no painel dele.",
      };
    }
    const sellerSession = criarSessaoSubAdmin(user);
    await registrarEventoOperacional({
      tipo: "team.impersonated",
      resumo: `Admin acessou o painel de ${user.nome}`,
      referenciaId: user.id,
    });
    return {
      success: true as const,
      session: sellerSession,
      user: toSafeAdminSubUser(user),
    };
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
        comissaoTipo: z
          .enum(["percentual_bruto", "percentual_liquido", "fixo_por_venda"])
          .optional()
          .default("percentual_bruto"),
        comissaoFixaPorVenda: z.number().min(0).max(10000).optional().default(0),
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
      comissaoTipo: data.comissaoTipo,
      comissaoFixaPorVenda: data.comissaoFixaPorVenda,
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
        comissaoTipo: z
          .enum(["percentual_bruto", "percentual_liquido", "fixo_por_venda"])
          .optional(),
        comissaoFixaPorVenda: z.number().min(0).max(10000).optional(),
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
      comissaoTipo: data.comissaoTipo,
      comissaoFixaPorVenda: data.comissaoFixaPorVenda,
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
        const refOwner =
          p.criadoPorId || (p.pixLinkCode ? linksByCode.get(p.pixLinkCode)?.criadoPorId : undefined);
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
      .filter((s) =>
        isOwner ? !s.criadoPorId || !userIds.has(s.criadoPorId) : s.criadoPorId === data.userId,
      )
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
