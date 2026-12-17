import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { validarSessaoAdmin } from "./admin-store.ts";
import {
  SALES_TEMPLATE_CATEGORIES,
  type SalesTemplateCategoryId,
} from "./sales-templates-shared.ts";
import {
  alternarFavoritoSalesTemplate,
  atualizarSalesTemplate,
  criarSalesTemplate,
  listarSalesTemplates,
  registrarUsoSalesTemplate,
} from "./sales-templates-store.ts";

const CATEGORY_IDS = SALES_TEMPLATE_CATEGORIES.map((c) => c.id) as [
  SalesTemplateCategoryId,
  ...SalesTemplateCategoryId[],
];

function exigirSessao(session: string) {
  if (!validarSessaoAdmin(session)) {
    throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
  }
}

export const adminListarSalesTemplates = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        busca: z.string().optional(),
        categoria: z.string().optional(),
        somenteFavoritos: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const res = await listarSalesTemplates({
      busca: data.busca,
      categoria: data.categoria,
      somenteFavoritos: data.somenteFavoritos,
    });
    return {
      success: true as const,
      categorias: [...SALES_TEMPLATE_CATEGORIES],
      ...res,
    };
  });

export const adminCriarSalesTemplate = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        categoria: z.enum(CATEGORY_IDS),
        titulo: z.string().trim().min(3).max(120),
        conteudo: z.string().trim().min(5).max(2000),
        favorito: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    return criarSalesTemplate(
      {
        categoria: data.categoria,
        titulo: data.titulo,
        conteudo: data.conteudo,
        favorito: data.favorito,
      },
      "admin",
    );
  });

export const adminAtualizarSalesTemplate = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        id: z.string().min(1),
        categoria: z.enum(CATEGORY_IDS).optional(),
        titulo: z.string().trim().min(3).max(120).optional(),
        conteudo: z.string().trim().min(5).max(2000).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    return atualizarSalesTemplate(
      data.id,
      {
        categoria: data.categoria,
        titulo: data.titulo,
        conteudo: data.conteudo,
      },
      "admin",
    );
  });

export const adminAlternarFavoritoSalesTemplate = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        id: z.string().min(1),
        favorito: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    return alternarFavoritoSalesTemplate(data.id, data.favorito);
  });

export const adminRegistrarUsoSalesTemplate = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        id: z.string().min(1),
        canal: z.enum(["clipboard", "whatsapp"]).default("clipboard"),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    return registrarUsoSalesTemplate(data.id, data.canal, "admin");
  });
