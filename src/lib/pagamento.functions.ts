import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { criarTransacaoPix, buscarTransacao } from "./payment-gateway.ts";
import {
  acquirePagamentoConfirmationLock,
  atualizarPagamento,
  buscarPagamentoPorOrder,
  releasePagamentoConfirmationLock,
  salvarPagamento,
  type PagamentoRegistro,
} from "./pagamento-store.ts";
import { enviarPedidoUtmify, toUtmifyUtc } from "./utmify.ts";
import {
  calcularTotalPedido,
  labelDias,
  ORDER_BUMP_PACOTE3,
  ORDER_BUMP_QR,
  precoPorDias,
} from "./precos-atestado.ts";
import type { TrackingUtms } from "./utm.ts";
import {
  atualizarSolicitacao,
  buscarSolicitacao,
  listarSolicitacoes,
  marcarPagoPorCpf,
} from "./admin-store.ts";
import { buildAtestadoPdfBytes } from "./atestado-pdf.ts";
import { emitirEventoCore } from "./integration-events.ts";
import { registrarNotificacaoPixAprovado } from "./payment-notification.ts";
import { isVerifiedPaidTransaction } from "./payment-webhook-security.ts";
import { validateCpfFormatAndDigits } from "./cpf-validation.ts";
import { reconcileVerifiedPaymentToX1Sale } from "./x1-sales-store.ts";

const trackingSchema = z.object({
  src: z.string().nullable().optional(),
  sck: z.string().nullable().optional(),
  utm_source: z.string().nullable().optional(),
  utm_campaign: z.string().nullable().optional(),
  utm_medium: z.string().nullable().optional(),
  utm_content: z.string().nullable().optional(),
  utm_term: z.string().nullable().optional(),
});

function normTracking(t?: z.infer<typeof trackingSchema> | null): TrackingUtms {
  return {
    src: t?.src ?? null,
    sck: t?.sck ?? null,
    utm_source: t?.utm_source ?? null,
    utm_campaign: t?.utm_campaign ?? null,
    utm_medium: t?.utm_medium ?? null,
    utm_content: t?.utm_content ?? null,
    utm_term: t?.utm_term ?? null,
  };
}

function newOrderId() {
  return `ord_${randomBytes(12).toString("hex")}`;
}

function buildProducts(input: {
  diasAfastamento: number;
  orderBumpQr: boolean;
  orderBumpPacote3: boolean;
}) {
  const dias = Math.max(1, input.diasAfastamento || 1);
  const base = Math.round(precoPorDias(dias) * 100);
  const products: PagamentoRegistro["products"] = [
    {
      id: `atestado-${dias}d`,
      name: "Atestado Médico",
      quantity: 1,
      priceInCents: base,
    },
  ];
  if (input.orderBumpQr) {
    products.push({
      id: "bump-qr",
      name: "Verificação Digital QR",
      quantity: 1,
      priceInCents: Math.round(ORDER_BUMP_QR.preco * 100),
    });
  }
  if (input.orderBumpPacote3) {
    products.push({
      id: "bump-pacote3",
      name: "Pacote com 3 avaliações",
      quantity: 1,
      priceInCents: Math.round(ORDER_BUMP_PACOTE3.preco * 100),
    });
  }
  return products;
}

function clientSafeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : "Não foi possível gerar o pagamento.";
  if (
    /ryzehub|cyberhub|usecyberhub|sigilopay|utmify|gateway|api\.use|x-api-key|x-secret-key|x-public-key|sk_live|payment-gateway/i.test(
      msg,
    )
  ) {
    return "Não foi possível gerar o pagamento. Tente novamente em instantes.";
  }
  return msg;
}

async function confirmarPagamentoViaProvedor(
  pagamento: PagamentoRegistro,
): Promise<PagamentoRegistro | null> {
  const lockToken = await acquirePagamentoConfirmationLock(pagamento.orderId);
  if (!lockToken) return buscarPagamentoPorOrder(pagamento.orderId);

  try {
    const current = await buscarPagamentoPorOrder(pagamento.orderId);
    if (!current || current.status === "paid") return current;

    const remote = await buscarTransacao(current.transactionId);
    if (!isVerifiedPaidTransaction(current.transactionId, current.amountCents, remote)) {
      console.error("[confirmarPagamento] transação, status ou valor divergente");
      return current;
    }

    const paidAt = remote.paidAt || new Date().toISOString();
    const fee = remote.feeAmount ?? current.feeAmount;
    const net = remote.netAmount ?? current.netAmount;
    const updated = await atualizarPagamento(current.orderId, {
      status: "paid",
      paidAt,
      paidAtUtc: toUtmifyUtc(paidAt),
      feeAmount: fee,
      netAmount: net,
    });
    if (!updated) return null;

    await registrarNotificacaoPixAprovado({
      orderId: updated.orderId,
      amount: updated.amount,
      vendedorId: updated.criadoPorId,
      vendedorNome: updated.criadoPorNome,
      clienteNome: updated.customer.name,
    });

    try {
      if (updated.solicitacaoId) {
        await atualizarSolicitacao(updated.solicitacaoId, { status: "pago" });
      } else {
        const doc = updated.customer.document.replace(/\D/g, "");
        if (doc.length === 11) await marcarPagoPorCpf(doc);
      }
      await reconcileVerifiedPaymentToX1Sale({
        orderId: updated.orderId,
        transactionId: updated.transactionId,
        amountCents: updated.amountCents,
        feeCents: Math.round((fee || 0) * 100),
        paidAt,
        customerPhone: updated.customer.phone,
        customerEmail: updated.customer.email,
      });
    } catch (error) {
      console.error("[confirmarPagamento] atualizar solicitação falhou", error);
    }

    try {
      await emitirEventoCore({
        event_type: "payment.confirmed",
        request_ref: updated.solicitacaoId ?? null,
        lead_ref: {
          name: updated.customer.name,
          phone_e164: updated.customer.phone,
          email: updated.customer.email,
        },
        metadata: {
          order_id: updated.orderId,
          amount_cents: updated.amountCents,
          paid_at: paidAt,
        },
      });
    } catch (error) {
      console.error("[confirmarPagamento] emitirEventoCore falhou", error);
    }

    try {
      await enviarPedidoUtmify(
        {
          orderId: updated.orderId,
          status: "paid",
          createdAtUtc: updated.createdAtUtc,
          approvedDateUtc: toUtmifyUtc(paidAt),
          customer: {
            name: updated.customer.name,
            email: updated.customer.email,
            phone: updated.customer.phone,
            document: updated.customer.document,
            ip: updated.customer.ip,
          },
          products: updated.products,
          tracking: updated.tracking,
          totalPriceInCents: updated.amountCents,
          gatewayFeeInCents: Math.round(fee * 100),
          userCommissionInCents: Math.round(net * 100),
        },
        updated.analyticsConsent === true,
      );
    } catch (error) {
      console.error("[confirmarPagamento] envio Utmify falhou", error);
    }

    return updated;
  } finally {
    try {
      await releasePagamentoConfirmationLock(pagamento.orderId, lockToken);
    } catch (error) {
      console.error("[confirmarPagamento] liberar idempotência falhou", error);
    }
  }
}

export const criarPagamentoPix = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        nome: z.string().min(2),
        email: z.string().email(),
        telefone: z.string().min(8),
        cpf: z
          .string()
          .min(11)
          .refine((v) => validateCpfFormatAndDigits(v).valid, "CPF inválido"),
        diasAfastamento: z.number().int().min(1).max(365),
        orderBumpQr: z.boolean(),
        orderBumpPacote3: z.boolean(),
        analyticsConsent: z.boolean().default(false),
        hospitalId: z.string().optional(),
        solicitacaoId: z.string().optional(),
        tracking: trackingSchema.optional(),
        ip: z.string().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      const total = calcularTotalPedido(data.diasAfastamento, {
        orderBumpQr: data.orderBumpQr,
        orderBumpPacote3: data.orderBumpPacote3,
      });
      const amount = Math.round(total * 100) / 100;
      const amountCents = Math.round(amount * 100);
      const products = buildProducts(data);
      const tracking = normTracking(data.tracking);
      const orderId = newOrderId();

      const pix = await criarTransacaoPix({
        amount,
        customerName: data.nome,
        customerEmail: data.email,
        customerDocument: data.cpf,
        customerPhone: data.telefone,
        description: `Meu Atestado - ${labelDias(data.diasAfastamento)}`,
        metadata: {
          order_id: orderId,
          // UTMs no metadata para voltarem no webhook
          utm_source: tracking.utm_source,
          utm_campaign: tracking.utm_campaign,
          utm_medium: tracking.utm_medium,
          utm_content: tracking.utm_content,
          utm_term: tracking.utm_term,
          src: tracking.src,
          sck: tracking.sck,
          dias: data.diasAfastamento,
          solicitacao_id: data.solicitacaoId,
        },
      });

      const createdAtUtc = toUtmifyUtc(pix.createdAt);
      const feeCents = Math.round((pix.feeAmount || 0) * 100);
      const netCents = Math.round((pix.netAmount || amount) * 100);

      let criadoPorId: string | undefined;
      let criadoPorNome: string | undefined;
      let criadoPorEmail: string | undefined;
      if (data.solicitacaoId) {
        try {
          const sol = await buscarSolicitacao(data.solicitacaoId);
          if (sol?.criadoPorId && sol.criadoPorId !== "owner") {
            criadoPorId = sol.criadoPorId;
            criadoPorNome = sol.criadoPorNome;
            criadoPorEmail = sol.criadoPorEmail;
          }
        } catch {
          /* opcional */
        }
      }

      const reg: PagamentoRegistro = {
        orderId,
        transactionId: pix.id,
        externalId: pix.externalId,
        referenceCode: pix.referenceCode,
        status: "pending",
        amount,
        amountCents,
        feeAmount: pix.feeAmount || 0,
        netAmount: pix.netAmount || amount,
        emv: pix.emv,
        qrImage: pix.qrImage,
        createdAt: pix.createdAt,
        createdAtUtc,
        customer: {
          name: data.nome.trim(),
          email: data.email.trim().toLowerCase(),
          phone: data.telefone.replace(/\D/g, ""),
          document: data.cpf.replace(/\D/g, ""),
          ip: data.ip,
        },
        tracking,
        products,
        analyticsConsent: data.analyticsConsent,
        diasAfastamento: data.diasAfastamento,
        hospitalId: data.hospitalId,
        solicitacaoId: data.solicitacaoId,
        pacote3Creditos: data.orderBumpPacote3 ? 3 : 0,
        ...(criadoPorId ? { criadoPorId, criadoPorNome, criadoPorEmail } : {}),
      };

      await salvarPagamento(reg);

      try {
        await emitirEventoCore({
          event_type: "payment.pending",
          request_ref: reg.solicitacaoId ?? null,
          lead_ref: {
            name: reg.customer.name,
            phone_e164: reg.customer.phone,
            email: reg.customer.email,
          },
          metadata: {
            order_id: orderId,
            amount_cents: amountCents,
            days_requested: data.diasAfastamento,
          },
        });
      } catch (err) {
        console.error("[criarPagamentoPix] emitirEventoCore falhou", err);
      }

      // Utmify: Pix gerado
      await enviarPedidoUtmify(
        {
          orderId,
          status: "waiting_payment",
          createdAtUtc,
          approvedDateUtc: null,
          customer: {
            name: reg.customer.name,
            email: reg.customer.email,
            phone: reg.customer.phone,
            document: reg.customer.document,
            ip: reg.customer.ip,
          },
          products,
          tracking,
          totalPriceInCents: amountCents,
          gatewayFeeInCents: feeCents,
          userCommissionInCents: netCents > 0 ? netCents : amountCents - feeCents,
        },
        data.analyticsConsent,
      );

      return {
        success: true as const,
        orderId,
        transactionId: pix.id,
        amount,
        emv: pix.emv,
        qrImage: pix.qrImage,
        status: "pending" as const,
      };
    } catch (err) {
      console.error("[criarPagamentoPix]", err);
      return { success: false as const, message: clientSafeError(err) };
    }
  });

export const consultarPagamentoPix = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ orderId: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    try {
      const reg = await buscarPagamentoPorOrder(data.orderId);
      if (!reg) {
        return { success: false as const, message: "Pedido não encontrado." };
      }

      if (reg.status === "paid") {
        return {
          success: true as const,
          status: "paid" as const,
          orderId: reg.orderId,
          amount: reg.amount,
          emv: reg.emv,
          qrImage: reg.qrImage,
        };
      }

      try {
        const confirmed = await confirmarPagamentoViaProvedor(reg);
        if (confirmed?.status === "paid") {
          return {
            success: true as const,
            status: "paid" as const,
            orderId: confirmed.orderId,
            amount: confirmed.amount,
            emv: confirmed.emv,
            qrImage: confirmed.qrImage,
          };
        }
      } catch (err) {
        console.error("[consultarPagamentoPix] poll", err);
      }

      return {
        success: true as const,
        status: reg.status,
        orderId: reg.orderId,
        amount: reg.amount,
        emv: reg.emv,
        qrImage: reg.qrImage,
      };
    } catch (err) {
      return { success: false as const, message: clientSafeError(err) };
    }
  });

function bytesToDataUrl(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return `data:application/pdf;base64,${btoa(bin)}`;
}

/** PDF final sem marca d'água — só se o Pix do pedido estiver pago. */
export const baixarPdfAposPagamento = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        orderId: z.string().min(1),
        cpf: z
          .string()
          .min(11)
          .refine((v) => validateCpfFormatAndDigits(v).valid, "CPF inválido"),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      let reg = await buscarPagamentoPorOrder(data.orderId);
      if (!reg) {
        return { success: false as const, message: "Pedido não encontrado." };
      }

      if (reg.status !== "paid") {
        try {
          reg = (await confirmarPagamentoViaProvedor(reg)) || reg;
        } catch (error) {
          console.error("[baixarPdfAposPagamento] consulta de pagamento falhou", error);
        }
      }

      if (reg.status !== "paid") {
        return { success: false as const, message: "Pagamento ainda não confirmado." };
      }

      const cpf = data.cpf.replace(/\D/g, "");
      if (cpf !== reg.customer.document.replace(/\D/g, "")) {
        return { success: false as const, message: "CPF não confere com o pagamento." };
      }

      const registroPorId = reg.solicitacaoId ? await buscarSolicitacao(reg.solicitacaoId) : null;
      const registroPorIdValido =
        registroPorId && registroPorId.cpf.replace(/\D/g, "") === cpf ? registroPorId : null;

      if (registroPorIdValido) {
        if (registroPorIdValido.status !== "entregue" && registroPorIdValido.status !== "pago") {
          await atualizarSolicitacao(registroPorIdValido.id, { status: "pago" });
        }
      } else {
        await marcarPagoPorCpf(cpf);
      }

      let registro = registroPorIdValido;
      if (!registro) {
        const all = await listarSolicitacoes();
        const candidatas = all
          .filter((s) => s.cpf.replace(/\D/g, "") === cpf)
          .sort((a, b) => (a.criadoEm < b.criadoEm ? 1 : -1));
        registro = candidatas.find((s) => s.input?.cid && s.tokenValidacao) || candidatas[0] || null;
      }

      if (!registro?.input?.cid || !registro.tokenValidacao) {
        return {
          success: false as const,
          message:
            "Não encontramos a prévia do atestado. Fale no WhatsApp que liberamos o PDF pra você.",
        };
      }

      const bytes = await buildAtestadoPdfBytes({
        ...registro.input,
        validacaoUrl: registro.validacaoUrl,
        marcaDagua: false,
      });

      await atualizarSolicitacao(registro.id, {
        status: "entregue",
        entregueEm: new Date().toISOString(),
        pdfFinalGeradoEm: new Date().toISOString(),
      });

      try {
        await emitirEventoCore({
          event_type: "request.completed",
          request_ref: registro.id,
          lead_ref: {
            name: registro.paciente,
            phone_e164: registro.telefone,
            email: registro.email,
          },
          metadata: {
            order_id: reg.orderId,
            days_requested: registro.diasAfastamento,
          },
        });
      } catch (err) {
        console.error("[baixarPdfAposPagamento] emitirEventoCore falhou", err);
      }

      const filename = `atestado-${registro.paciente
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase()
        .slice(0, 40)}.pdf`;

      return {
        success: true as const,
        pdf: bytesToDataUrl(bytes),
        filename,
      };
    } catch (err) {
      console.error("[baixarPdfAposPagamento]", err);
      return { success: false as const, message: clientSafeError(err) };
    }
  });
