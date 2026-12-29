import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { registrarEventoOperacional, validarSessaoAdmin } from "./admin-store.ts";
import { buscarAdminUserPorId } from "./admin-users-store.ts";
import {
  adicionarGastoCaixa,
  calcularFechamentoCaixa,
  excluirFechamentoCaixa,
  excluirGastoCaixa,
  salvarFechamentoCaixa,
} from "./cash-closing-store.ts";

function exigirOwner(session: string) {
  if (!validarSessaoAdmin(session)) {
    throw new Error("AUTH_REQUIRED: Apenas o administrador principal pode acessar o fechamento de caixa.");
  }
}

export const adminObterFechamentoCaixa = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        periodo: z.enum(["all", "today", "yesterday", "7d", "30d"]).optional().default("today"),
        dataEspecifica: z.string().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const resumo = await calcularFechamentoCaixa({
      periodo: data.periodo,
      dataEspecifica: data.dataEspecifica,
    });
    return { success: true as const, ...resumo };
  });

export const adminAdicionarGastoCaixa = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        dataCaixa: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        categoria: z.enum([
          "trafego",
          "gateway_taxa",
          "sistema",
          "comissao_extra",
          "operacional",
          "outros",
        ]),
        descricao: z.string().trim().min(2).max(180),
        valor: z.number().positive().max(1_000_000),
        escopo: z.enum(["geral", "direto", "vendedor"]).default("geral"),
        vendedorId: z.string().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    let vendedorNome: string | undefined;
    if (data.escopo === "vendedor" && data.vendedorId) {
      const user = await buscarAdminUserPorId(data.vendedorId);
      vendedorNome = user?.nome ?? data.vendedorId;
    }
    const gasto = await adicionarGastoCaixa({
      dataCaixa: data.dataCaixa,
      categoria: data.categoria,
      descricao: data.descricao,
      valor: data.valor,
      escopo: data.escopo,
      vendedorId: data.vendedorId,
      vendedorNome,
    });
    await registrarEventoOperacional({
      tipo: "cash.expense_added",
      resumo: `Gasto lançado no caixa (${gasto.descricao} · R$ ${gasto.valor.toFixed(2)})`,
      referenciaId: gasto.id,
    });
    return { success: true as const, gasto };
  });

export const adminExcluirGastoCaixa = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ session: z.string().min(1), id: z.string().min(1) }).parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const ok = await excluirGastoCaixa(data.id);
    if (!ok) return { success: false as const, message: "Gasto não encontrado." };
    return { success: true as const };
  });

export const adminSalvarFechamentoCaixa = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        dataCaixa: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        escopo: z.enum(["geral", "direto", "vendedor"]).default("geral"),
        vendedorId: z.string().optional(),
        observacao: z.string().max(240).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const fechamento = await salvarFechamentoCaixa({
      dataCaixa: data.dataCaixa,
      escopo: data.escopo,
      vendedorId: data.vendedorId,
      observacao: data.observacao,
    });
    await registrarEventoOperacional({
      tipo: "cash.closed",
      resumo: `Caixa fechado (${fechamento.dataCaixa}${fechamento.vendedorNome ? ` · ${fechamento.vendedorNome}` : ""}) — Lucro R$ ${fechamento.lucroLiquido.toFixed(2)}`,
      referenciaId: fechamento.id,
    });
    return { success: true as const, fechamento };
  });

export const adminExcluirFechamentoCaixa = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ session: z.string().min(1), id: z.string().min(1) }).parse(d),
  )
  .handler(async ({ data }) => {
    exigirOwner(data.session);
    const ok = await excluirFechamentoCaixa(data.id);
    if (!ok) return { success: false as const, message: "Fechamento não encontrado." };
    return { success: true as const };
  });
