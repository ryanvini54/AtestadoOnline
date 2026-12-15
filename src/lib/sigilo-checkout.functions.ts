import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { cpfValido, UFS } from "./funnel-utils.ts";
import { hasDurableRedis } from "./redis.ts";
import { validarSessaoAdmin } from "./admin-store.ts";
import { readEnv } from "./env.ts";
import { precoPorDias } from "./precos-atestado.ts";
import { criarCheckoutSigilo } from "./sigilo-checkout.ts";
import { sigiloWebhookTokenConfigured } from "./sigilo-webhook.ts";
import {
  buscarCheckoutLink,
  listarCheckoutLinks,
  salvarCheckoutLink,
} from "./sigilo-checkout-store.ts";

const createLinkSchema = z.object({
  session: z.string().min(1),
  nome: z.string().trim().min(2).max(120),
  cpf: z
    .string()
    .transform((value) => value.replace(/\D/g, ""))
    .refine(cpfValido, "CPF inválido."),
  whatsapp: z
    .string()
    .optional()
    .default("")
    .transform((value) => value.replace(/\D/g, ""))
    .refine((value) => !value || (value.length >= 10 && value.length <= 13), "WhatsApp inválido."),
  dias: z.number().int().min(1).max(365),
  valor: z.number().positive().max(1_000_000).optional(),
  uf: z.enum(UFS),
});

export const adminCriarLinkSigilo = createServerFn({ method: "POST" })
  .validator((data: unknown) => createLinkSchema.parse(data))
  .handler(async ({ data }) => {
    if (!validarSessaoAdmin(data.session)) {
      return { success: false as const, message: "Sessão administrativa inválida ou expirada." };
    }
    if (process.env.NODE_ENV === "production" && !hasDurableRedis()) {
      return {
        success: false as const,
        message: "Configure o Redis em Production antes de criar links de pagamento.",
      };
    }
    if (
      process.env.NODE_ENV === "production" &&
      !sigiloWebhookTokenConfigured(readEnv("SIGILOPAY_WEBHOOK_TOKEN"))
    ) {
      return {
        success: false as const,
        message: "Configure o token do webhook SigiloPay em Production antes de criar links.",
      };
    }

    const code = randomBytes(9).toString("base64url");
    const amount = Math.round((data.valor ?? precoPorDias(data.dias)) * 100) / 100;
    try {
      const checkoutUrl = await criarCheckoutSigilo({
        code,
        name: data.nome,
        cpf: data.cpf,
        whatsapp: data.whatsapp,
        days: data.dias,
        amount,
        uf: data.uf,
      });
      const record = {
        code,
        createdAt: new Date().toISOString(),
        name: data.nome,
        days: data.dias,
        amount,
        checkoutUrl,
        paymentStatus: "pending" as const,
      };
      await salvarCheckoutLink(record);
      return {
        success: true as const,
        record: {
          code: record.code,
          createdAt: record.createdAt,
          name: record.name,
          days: record.days,
          amount: record.amount,
          paymentStatus: record.paymentStatus,
        },
      };
    } catch (error) {
      console.error("[adminCriarLinkSigilo] falha ao criar link", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      return {
        success: false as const,
        message: error instanceof Error ? error.message : "Não foi possível criar o link.",
      };
    }
  });

export const adminListarLinksSigilo = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ session: z.string().min(1) }).parse(data))
  .handler(async ({ data }) => {
    if (!validarSessaoAdmin(data.session)) {
      return { success: false as const, message: "Sessão administrativa inválida ou expirada." };
    }
    try {
      const items = await listarCheckoutLinks(50);
      return {
        success: true as const,
        items: items.map(({ code, createdAt, name, days, amount, paymentStatus, paidAt }) => ({
          code,
          createdAt,
          name,
          days,
          amount,
          paymentStatus: paymentStatus ?? "pending",
          paidAt,
        })),
      };
    } catch (error) {
      console.error("[adminListarLinksSigilo] falha ao listar", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      return { success: false as const, message: "Não foi possível carregar os links recentes." };
    }
  });

export const resolverLinkSigilo = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{12}$/) }).parse(data),
  )
  .handler(async ({ data }) => {
    try {
      const record = await buscarCheckoutLink(data.code);
      if (!record) return { success: false as const, message: "Link de pagamento não encontrado." };
      return { success: true as const, checkoutUrl: record.checkoutUrl };
    } catch (error) {
      console.error("[resolverLinkSigilo] falha ao buscar link", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      return {
        success: false as const,
        message: "O pagamento está temporariamente indisponível. Tente novamente mais tarde.",
      };
    }
  });
