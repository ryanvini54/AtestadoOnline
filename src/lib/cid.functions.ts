import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { validarSessaoAdmin } from "./admin-store.ts";
import { resolverAtorSessao } from "./admin-users-store.ts";
import { CID_CATEGORIAS_OFICIAIS } from "./cid-catalog-official.ts";
import {
  alternarStatusCid,
  atualizarCid,
  criarCid,
  listarCids,
  listarHistoricoCid,
  obterMetadadosDatasetCid,
} from "./cid-store.ts";

function exigirSessao(session: string) {
  if (!validarSessaoAdmin(session)) {
    throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
  }
}

export const adminListarCids = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        busca: z.string().optional(),
        categoria: z.string().optional(),
        status: z.enum(["todos", "ativos", "inativos"]).optional().default("todos"),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
    }
    const [items, historico] = await Promise.all([
      listarCids({
        busca: data.busca,
        categoria: data.categoria,
        status: actor.role === "vendedor" ? "ativos" : data.status,
      }),
      actor.role === "owner" ? listarHistoricoCid(50) : Promise.resolve([]),
    ]);
    return {
      success: true as const,
      meta: obterMetadadosDatasetCid(),
      categorias: [...CID_CATEGORIAS_OFICIAIS],
      items,
      historico,
    };
  });

export const adminCriarCid = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        codigo: z.string().trim().min(2).max(10),
        categoria: z.string().trim().min(3).max(140),
        subcategoria: z.string().trim().min(2).max(140),
        descricaoOficial: z.string().trim().min(2).max(240),
        ativo: z.boolean().optional().default(true),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    return criarCid(
      {
        codigo: data.codigo,
        categoria: data.categoria,
        subcategoria: data.subcategoria,
        descricaoOficial: data.descricaoOficial,
        ativo: data.ativo,
      },
      "admin",
    );
  });

export const adminAtualizarCid = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        codigo: z.string().trim().min(2).max(10),
        categoria: z.string().trim().min(3).max(140).optional(),
        subcategoria: z.string().trim().min(2).max(140).optional(),
        descricaoOficial: z.string().trim().min(2).max(240).optional(),
        ativo: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    return atualizarCid(
      data.codigo,
      {
        categoria: data.categoria,
        subcategoria: data.subcategoria,
        descricaoOficial: data.descricaoOficial,
        ativo: data.ativo,
      },
      "admin",
    );
  });

export const adminAlternarStatusCid = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        codigo: z.string().trim().min(2).max(10),
        ativo: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    return alternarStatusCid(data.codigo, data.ativo, "admin");
  });
