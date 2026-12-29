import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  codificarConvite,
  limparConvite,
  sugerirPassoConvite,
  type ConviteCliente,
} from "./funnel-invite.ts";
import {
  buscarConviteSlug,
  listarConvites,
  normalizarSlug,
  salvarConviteSlug,
} from "./convite-store.ts";
import { resolverAtorSessao } from "./admin-users-store.ts";

const conviteFields = z.object({
  hospitalId: z.string().optional(),
  nome: z.string().optional(),
  cpf: z.string().optional(),
  dataNascimento: z.string().optional(),
  cidade: z.string().optional(),
  uf: z.string().optional(),
  telefone: z.string().optional(),
  email: z.string().optional(),
  step: z.number().int().min(1).max(10).optional(),
});

export const adminSalvarConvite = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        slug: z.string().min(3).max(64),
        convite: conviteFields,
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      return { success: false as const, message: "Sessão admin inválida ou expirada" };
    }
    const r = await salvarConviteSlug(data.slug, data.convite as ConviteCliente, {
      criadoPorId: actor.role === "vendedor" ? actor.userId : "owner",
      criadoPorNome: actor.nome,
    });
    if (!r.success) return r;
    const slug = r.record.slug;
    return {
      success: true as const,
      slug,
      path: `/c/${slug}`,
      record: r.record,
    };
  });

export const adminListarConvites = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      return { success: false as const, message: "Sessão admin inválida ou expirada" };
    }
    const todos = await listarConvites(200);
    const items =
      actor.role === "vendedor"
        ? todos.filter((it) => it.criadoPorId === actor.userId).slice(0, 80)
        : todos.slice(0, 80);
    return { success: true as const, items };
  });

export const obterConviteSlug = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ slug: z.string().min(1).max(64) }).parse(d))
  .handler(async ({ data }) => {
    const rec = await buscarConviteSlug(data.slug);
    if (!rec) {
      return { success: false as const, message: "Link não encontrado" };
    }
    const slug = normalizarSlug(rec.slug);
    const limpo = limparConvite(rec.convite);
    const step = sugerirPassoConvite(limpo);
    const token = codificarConvite({ ...limpo, step, conviteSlug: slug });
    return {
      success: true as const,
      slug,
      step,
      token,
      convite: limpo,
    };
  });
