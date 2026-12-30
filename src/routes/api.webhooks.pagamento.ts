import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { readEnv } from "@/lib/env";
import { buscarLinkPagamento, marcarLinkPagamentoPago } from "@/lib/link-pagamento-store";
import { buscarTransacao } from "@/lib/payment-gateway";
import { atualizarSolicitacao, marcarPagoPorCpf, registrarEventoOperacional } from "@/lib/admin-store";
import { emitirEventoCore } from "@/lib/integration-events";
import { registrarNotificacaoPixAprovado } from "@/lib/payment-notification";
import {
  acquirePagamentoConfirmationLock,
  atualizarPagamento,
  buscarPagamentoPorOrder,
  buscarPagamentoPorTxn,
  releasePagamentoConfirmationLock,
} from "@/lib/pagamento-store";
import { enviarPedidoUtmify, toUtmifyUtc } from "@/lib/utmify";
import {
  isVerifiedPaidTransaction,
  readBoundedWebhookBody,
  verifyPaymentWebhookSignature,
  webhookSecretConfigured,
} from "@/lib/payment-webhook-security";
import { reconcileVerifiedPaymentToX1Sale } from "@/lib/x1-sales-store";

const MAX_BODY_BYTES = 1_000_000;

function jsonResponse(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Webhook de confirmação PIX (RyzeHub Payments + CyberHub).
 * Configure no painel da gateway: POST https://www.meuatestado.co/api/webhooks/pagamento
 */
export const Route = createFileRoute("/api/webhooks/pagamento")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const ryzeSecret = readEnv("RYZEHUB_WEBHOOK_SECRET") || readEnv("GATEWAY_WEBHOOK_SECRET");
        const cyberSecret = readEnv("CYBERHUB_WEBHOOK_SECRET") || readEnv("GATEWAY_WEBHOOK_SECRET");
        if (!webhookSecretConfigured(ryzeSecret) && !webhookSecretConfigured(cyberSecret)) {
          console.error("[webhook/pagamento] RYZEHUB_WEBHOOK_SECRET / CYBERHUB_WEBHOOK_SECRET ausente");
          return jsonResponse({ ok: false }, 503);
        }

        const contentLength = Number(request.headers.get("content-length") || 0);
        if (contentLength > MAX_BODY_BYTES) return jsonResponse({ ok: false }, 413);
        const body = await readBoundedWebhookBody(request, MAX_BODY_BYTES, "[webhook/pagamento]");
        if (!body) return jsonResponse({ ok: false }, 413);
        const signatureHeader =
          request.headers.get("x-webhook-signature") ||
          request.headers.get("x-signature") ||
          request.headers.get("x-hub-signature-256");

        const validRyze =
          webhookSecretConfigured(ryzeSecret) &&
          verifyPaymentWebhookSignature(body, signatureHeader, ryzeSecret);
        const validCyber =
          webhookSecretConfigured(cyberSecret) &&
          verifyPaymentWebhookSignature(body, signatureHeader, cyberSecret);

        if (!validRyze && !validCyber) {
          void registrarEventoOperacional({
            tipo: "webhook.payment_failed",
            resumo: "Webhook PIX rejeitado (assinatura inválida - HTTP 401)",
            actorRole: "sistema",
            status: "erro",
            detalhes: `Headers: x-webhook-signature=${Boolean(request.headers.get("x-webhook-signature"))}, x-signature=${Boolean(request.headers.get("x-signature"))}, x-hub-signature-256=${Boolean(request.headers.get("x-hub-signature-256"))} | Secrets: ryze=${webhookSecretConfigured(ryzeSecret)}, cyber=${webhookSecretConfigured(cyberSecret)}`,
          }).catch(() => {});
          return jsonResponse({ ok: false }, 401);
        }

        let payload: {
          id?: string;
          event?: string;
          type?: string;
          order?: Record<string, unknown>;
          data?: Record<string, unknown>;
        };
        try {
          const parsed = JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(body),
          ) as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return jsonResponse({ ok: false }, 400);
          }
          payload = parsed as typeof payload;
        } catch {
          return jsonResponse({ ok: false }, 400);
        }

        const isRyzePayload = Boolean(
          payload.order ||
            payload.event ||
            (payload as Record<string, unknown>).transaction_code,
        );
        const providerHint = isRyzePayload ? "ryzehub" : validCyber ? "cyberhub" : "ryzehub";
        const data =
          payload.order ??
          payload.data ??
          ((payload as Record<string, unknown>).transaction_code
            ? (payload as unknown as Record<string, unknown>)
            : null);
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          return jsonResponse({ ok: false }, 400);
        }

        const eventName = String(payload.event || payload.type || "").trim().toLowerCase();
        const isPaidEvent = [
          "approved",
          "order.approved",
          "pix.approved",
          "payment.approved",
          "pix.in.confirmation",
        ].includes(eventName);
        if (!isPaidEvent) {
          return jsonResponse({ ok: true, ignored: true }, 200);
        }

        const meta =
          data.metadata && typeof data.metadata === "object" && !Array.isArray(data.metadata)
            ? (data.metadata as Record<string, unknown>)
            : {};
        const orderId = String(
          meta.order_id || meta.orderId || data.external_id || data.externalId || "",
        ).trim();
        const eventTransactionIds = [
          data.transaction_code,
          data.transactionId,
          data.transaction_id,
          typeof data.id === "string" ? data.id : undefined,
          data.externalId,
          data.external_id,
        ]
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim())
          .filter(Boolean);

        try {
          let reg = orderId ? await buscarPagamentoPorOrder(orderId) : null;
          for (const transactionId of eventTransactionIds) {
            if (reg) break;
            reg = await buscarPagamentoPorTxn(transactionId);
          }

          if (!reg) {
            void registrarEventoOperacional({
              tipo: "webhook.payment_failed",
              resumo: `Webhook PIX 404: pedido/transação não encontrado (${eventTransactionIds[0] || orderId || "sem id"})`,
              actorRole: "sistema",
              status: "erro",
              detalhes: `event=${eventName} | provider=${providerHint} | ids=${eventTransactionIds.join(",")}`,
            }).catch(() => {});
            return jsonResponse({ ok: false, missing: true }, 404);
          }
          if (
            !eventTransactionIds.some((id) => id === reg?.transactionId || id === reg?.externalId)
          ) {
            void registrarEventoOperacional({
              tipo: "webhook.payment_failed",
              resumo: `Webhook PIX 400: transactionId divergente (${eventTransactionIds.join(",")})`,
              actorRole: "sistema",
              status: "erro",
              detalhes: `esperado=${reg.transactionId}`,
            }).catch(() => {});
            return jsonResponse({ ok: false }, 400);
          }
          if (reg.status === "paid") return jsonResponse({ ok: true, already: true }, 200);

          const lockToken = await acquirePagamentoConfirmationLock(reg.orderId);
          if (!lockToken) return jsonResponse({ ok: true, duplicate: true }, 200);
          const lockedOrderId = reg.orderId;

          try {
            reg = await buscarPagamentoPorOrder(lockedOrderId);
            if (!reg) return jsonResponse({ ok: false, missing: true }, 404);
            if (reg.status === "paid") return jsonResponse({ ok: true, already: true }, 200);

            const remote = await buscarTransacao(reg.transactionId, providerHint);
            if (!isVerifiedPaidTransaction(reg.transactionId, reg.amountCents, remote)) {
              console.error("[webhook/pagamento] status, transação ou valor divergente");
              void registrarEventoOperacional({
                tipo: "webhook.payment_failed",
                resumo: `Webhook PIX 409: status/valor divergente (${reg.transactionId})`,
                actorRole: "sistema",
                status: "erro",
                detalhes: `remoto status=${remote.status} amount=${remote.amount} | esperado cents=${reg.amountCents}`,
              }).catch(() => {});
              return jsonResponse({ ok: false }, 409);
            }

            const paidAt = remote.paidAt || new Date().toISOString();
            const fee = remote.feeAmount ?? reg.feeAmount;
            const net = remote.netAmount ?? Math.max(0, reg.amount - fee);
            const updated = await atualizarPagamento(reg.orderId, {
              status: "paid",
              paidAt,
              paidAtUtc: toUtmifyUtc(paidAt),
              feeAmount: fee,
              netAmount: net,
            });
            if (!updated) return jsonResponse({ ok: false, missing: true }, 404);

            const pixLinkCode =
              updated.pixLinkCode ||
              (typeof meta.pix_link_code === "string" ? meta.pix_link_code.trim() : "");
            let vendedorId = updated.criadoPorId || "";
            let vendedorNome = updated.criadoPorNome || "";
            if (pixLinkCode) {
              try {
                if (!vendedorNome || !vendedorId) {
                  const linkRec = await buscarLinkPagamento(pixLinkCode);
                  vendedorId = vendedorId || linkRec?.criadoPorId || "";
                  vendedorNome = vendedorNome || linkRec?.criadoPorNome || "";
                }
                await marcarLinkPagamentoPago(pixLinkCode, updated.transactionId, paidAt);
              } catch (error) {
                console.error("[webhook/pagamento] marcar link de pagamento falhou", error);
              }
            }

            await registrarNotificacaoPixAprovado({
              orderId: updated.orderId,
              amount: updated.amount,
              vendedorId: vendedorId || null,
              vendedorNome,
              clienteNome: updated.customer.name,
            });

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
              console.error("[webhook/pagamento] envio Utmify falhou", error);
            }

            const document = updated.customer.document.replace(/\D/g, "");
            try {
              if (updated.solicitacaoId) {
                await atualizarSolicitacao(updated.solicitacaoId, { status: "pago" });
              } else if (document.length === 11) {
                await marcarPagoPorCpf(document);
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
              console.error("[webhook/pagamento] marcar admin falhou", error);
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
              console.error("[webhook/pagamento] emitirEventoCore falhou", error);
            }

            void registrarEventoOperacional({
              tipo: "webhook.payment_confirmed",
              resumo: `Webhook PIX confirmou R$ ${updated.amount.toFixed(2)} (${updated.customer.name}) via ${providerHint}`,
              referenciaId: updated.orderId,
              actorRole: "sistema",
              status: "ok",
              detalhes: `txn=${updated.transactionId}`,
            }).catch(() => {});

            return jsonResponse({ ok: true }, 200);
          } finally {
            try {
              await releasePagamentoConfirmationLock(lockedOrderId, lockToken);
            } catch (error) {
              console.error("[webhook/pagamento] liberar idempotência falhou", error);
            }
          }
        } catch (error) {
          console.error("[webhook/pagamento] processamento falhou", error);
          return jsonResponse({ ok: false }, 503);
        }
      },
    },
  },
});
