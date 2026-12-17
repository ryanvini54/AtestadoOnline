import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { validarSessaoAdmin } from "./admin-store.ts";
import { maskCpfFormatted, normalizeCpfDigits } from "./cpf-validation.ts";
import { emitirEventoCore } from "./integration-events.ts";
import {
  cancelX1Sale,
  computeX1Metrics,
  confirmX1SaleWithVerifiedEvidence,
  listarVendasX1,
  refundX1Sale,
  registerX1Sale,
} from "./x1-sales-store.ts";

function exigirSessao(session: string) {
  if (!validarSessaoAdmin(session)) {
    throw new Error("AUTH_REQUIRED: Sessão admin inválida ou expirada");
  }
}

export const adminListarVendasX1 = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ session: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const { sales, auditLogs } = await listarVendasX1();
    const metrics = computeX1Metrics(sales);
    return {
      success: true as const,
      sales,
      metrics,
      auditLogs: auditLogs.slice(0, 80),
    };
  });

export const adminRegistrarVendaX1 = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        leadId: z.string().optional(),
        customerName: z.string().trim().min(2),
        customerPhone: z.string().optional(),
        customerEmail: z.string().optional(),
        customerCpf: z.string().optional(),
        assignedRepId: z.string().trim().min(1),
        assignedRepName: z.string().trim().min(1),
        planDays: z.number().int().min(1).max(365),
        discountCents: z.number().int().min(0).optional().default(0),
        paymentMethod: z.enum(["pix", "pix_link", "card", "transfer", "other"]).default("pix"),
        paymentTransactionId: z.string().optional(),
        acquisitionSource: z.string().optional().default("whatsapp_x1"),
        whatsappConversationId: z.string().optional(),
        internalNotes: z.string().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const digits = normalizeCpfDigits(data.customerCpf || "");
    const maskedCpf = digits.length === 11 ? maskCpfFormatted(digits) : null;

    const res = await registerX1Sale(
      {
        leadId: data.leadId,
        customerName: data.customerName,
        customerPhone: data.customerPhone,
        customerEmail: data.customerEmail,
        customerCpfMasked: maskedCpf,
        assignedRepId: data.assignedRepId,
        assignedRepName: data.assignedRepName,
        planDays: data.planDays,
        discountCents: data.discountCents,
        paymentMethod: data.paymentMethod,
        paymentTransactionId: data.paymentTransactionId,
        acquisitionSource: data.acquisitionSource,
        whatsappConversationId: data.whatsappConversationId,
        internalNotes: data.internalNotes,
        origin: "manual_admin",
      },
      "admin",
    );
    if (!res.success) return res;

    try {
      await emitirEventoCore({
        event_type: "payment.pending",
        request_ref: res.sale.id,
        lead_ref: {
          lead_id: res.sale.leadId,
          name: res.sale.customerName,
          phone_e164: res.sale.customerPhone,
          email: res.sale.customerEmail,
        },
        metadata: {
          source: res.sale.acquisitionSource,
          amount_cents: res.sale.finalAmountCents,
          days_requested: res.sale.planDays,
          channel: "x1",
        },
      });
    } catch {
      /* non-blocking */
    }

    return res;
  });

export const adminConfirmarPagamentoVerificadoX1 = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        saleId: z.string().min(1),
        verifiedTransactionId: z.string().trim().min(4),
        deductionsCents: z.number().int().min(0).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    const res = await confirmX1SaleWithVerifiedEvidence(
      data.saleId,
      {
        verifiedTransactionId: data.verifiedTransactionId,
        deductionsCents: data.deductionsCents,
      },
      "admin_verified_evidence",
    );
    if (!res.success) return res;

    try {
      await emitirEventoCore({
        event_type: "payment.confirmed",
        request_ref: res.sale.id,
        lead_ref: {
          lead_id: res.sale.leadId,
          name: res.sale.customerName,
          phone_e164: res.sale.customerPhone,
          email: res.sale.customerEmail,
        },
        metadata: {
          order_id: res.sale.paymentTransactionId,
          amount_cents: res.sale.finalAmountCents,
          paid_at: res.sale.confirmedAt,
          channel: "x1",
        },
      });
    } catch {
      /* non-blocking */
    }
    return res;
  });

export const adminEstornarVendaX1 = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        saleId: z.string().min(1),
        reason: z.string().trim().min(3).max(200),
        refundAmountCents: z.number().int().min(1).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    return refundX1Sale(data.saleId, data.reason, data.refundAmountCents, "admin");
  });

export const adminCancelarVendaX1 = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        session: z.string().min(1),
        saleId: z.string().min(1),
        reason: z.string().trim().min(3).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    exigirSessao(data.session);
    return cancelX1Sale(data.saleId, data.reason, "admin");
  });
