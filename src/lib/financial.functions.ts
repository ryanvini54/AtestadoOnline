import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { validarSessaoAdmin } from "./admin-store.ts";
import {
  generateFinancialCsv,
  getConsolidatedFinancialData,
  recordCheckoutRefund,
  refundX1Sale,
} from "./financial-store.ts";

function exigirSessao(session: string) {
  if (!validarSessaoAdmin(session)) {
    throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
  }
}

const filterSchema = z.object({
  session: z.string().min(1),
  datePreset: z
    .enum(["today", "yesterday", "last_7d", "last_30d", "current_month", "custom", "all"])
    .optional()
    .default("all"),
  from: z.string().nullable().optional(),
  to: z.string().nullable().optional(),
  channel: z.enum(["all", "checkout", "x1"]).optional().default("all"),
  representative: z.string().optional(),
  plan: z.string().optional(),
  paymentMethod: z.string().optional(),
  paymentStatus: z.enum(["all", "confirmed", "pending", "cancelled", "refunded"]).optional().default("all"),
  acquisitionSource: z.string().optional(),
});

export const adminPainelFinanceiro = createServerFn({ method: "POST" })
  .validator((d: unknown) => filterSchema.parse(d))
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const report = await getConsolidatedFinancialData(data);
    return {
      success: true as const,
      ...report,
    };
  });

export const adminExportarCsvFinanceiro = createServerFn({ method: "POST" })
  .validator((d: unknown) => filterSchema.parse(d))
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const report = await getConsolidatedFinancialData(data);
    const csv = generateFinancialCsv(report.transactions);
    return {
      success: true as const,
      filename: `financeiro-meuatestado-${new Date().toISOString().slice(0, 10)}.csv`,
      csv,
    };
  });

export const adminEstornarTransacaoFinanceira = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        channel: z.enum(["checkout", "x1"]),
        id: z.string().min(1),
        transactionId: z.string().min(1),
        amountCents: z.number().int().min(1),
        reason: z.string().trim().min(3).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    if (data.channel === "x1") {
      return refundX1Sale(data.id, data.reason, data.amountCents, "admin_finance");
    }
    const log = await recordCheckoutRefund(data.transactionId, data.amountCents, data.reason, "admin_finance");
    return { success: true as const, audit: log };
  });
