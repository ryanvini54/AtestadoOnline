import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { cpfValido } from "@/lib/funnel-utils";
import { readEnv } from "@/lib/env";
import { marcarPagoPorCpf } from "@/lib/admin-store";
import {
  acquirePagamentoConfirmationLock,
  atualizarPagamento,
  buscarPagamentoPorOrder,
  buscarPagamentoPorTxn,
  releasePagamentoConfirmationLock,
} from "@/lib/pagamento-store";
import { readBoundedWebhookBody } from "@/lib/payment-webhook-security";
import { buscarCheckoutLink, marcarCheckoutLinkPago } from "@/lib/sigilo-checkout-store";
import {
  isVerifiedSigiloPaidTransaction,
  sigiloWebhookTokenConfigured,
  verifySigiloWebhookToken,
  type SigiloWebhookTransaction,
} from "@/lib/sigilo-webhook";
import { enviarPedidoUtmify, toUtmifyUtc } from "@/lib/utmify";

const MAX_BODY_BYTES = 1_000_000;

function jsonResponse(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function normalizeDate(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined;
}

async function processarPagamentoDireto(
  transactionId: string,
  identifier: string,
  verifiedTransaction: SigiloWebhookTransaction,
  clientCpf: string,
) {
  let reg = identifier ? await buscarPagamentoPorOrder(identifier) : null;
  if (!reg) reg = await buscarPagamentoPorTxn(transactionId);
  if (!reg) return jsonResponse({ ok: false, missing: true }, 404);

  if (reg.status === "paid") return jsonResponse({ ok: true, already: true }, 200);

  const lockToken = await acquirePagamentoConfirmationLock(reg.orderId);
  if (!lockToken) return jsonResponse({ ok: true, duplicate: true }, 200);
  const lockedOrderId = reg.orderId;

  try {
    reg = await buscarPagamentoPorOrder(lockedOrderId);
    if (!reg) return jsonResponse({ ok: false, missing: true }, 404);
    if (reg.status === "paid") return jsonResponse({ ok: true, already: true }, 200);

    if (!isVerifiedSigiloPaidTransaction(reg.transactionId, reg.amountCents, verifiedTransaction)) {
      console.error("[webhook/sigilopay] pix direto divergente");
      return jsonResponse({ ok: false }, 409);
    }

    const paidAt = normalizeDate(verifiedTransaction.payedAt) ?? new Date().toISOString();
    const updated = await atualizarPagamento(reg.orderId, {
      status: "paid",
      paidAt,
      paidAtUtc: toUtmifyUtc(paidAt),
    });
    if (!updated) return jsonResponse({ ok: false, missing: true }, 404);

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
          gatewayFeeInCents: Math.round((updated.feeAmount || 0) * 100),
          userCommissionInCents: Math.round((updated.netAmount || updated.amount) * 100),
        },
        updated.analyticsConsent === true,
      );
    } catch (error) {
      console.error("[webhook/sigilopay] envio Utmify falhou", error);
    }

    const doc = (cpfValido(clientCpf) ? clientCpf : updated.customer.document).replace(/\D/g, "");
    if (doc.length === 11) {
      try {
        await marcarPagoPorCpf(doc);
      } catch (error) {
        console.error("[webhook/sigilopay] marcar admin falhou", error);
      }
    }

    return jsonResponse({ ok: true }, 200);
  } finally {
    try {
      await releasePagamentoConfirmationLock(lockedOrderId, lockToken);
    } catch (error) {
      console.error(
        "[webhook/sigilopay] liberar idempotência falhou",
        error instanceof Error ? error.name : "erro desconhecido",
      );
    }
  }
}

export const Route = createFileRoute("/api/webhooks/sigilopay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = readEnv("SIGILOPAY_WEBHOOK_TOKEN");
        if (!sigiloWebhookTokenConfigured(token)) {
          console.error("[webhook/sigilopay] SIGILOPAY_WEBHOOK_TOKEN ausente ou fraca");
          return jsonResponse({ ok: false }, 503);
        }

        const contentLength = Number(request.headers.get("content-length") || 0);
        if (contentLength > MAX_BODY_BYTES) return jsonResponse({ ok: false }, 413);
        const body = await readBoundedWebhookBody(request, MAX_BODY_BYTES, "[webhook/sigilopay]");
        if (!body) return jsonResponse({ ok: false }, 413);

        let payload: unknown;
        try {
          payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
        } catch {
          return jsonResponse({ ok: false }, 400);
        }
        if (!isRecord(payload)) return jsonResponse({ ok: false }, 400);
        if (!verifySigiloWebhookToken(payload.token, token)) {
          return jsonResponse({ ok: false }, 401);
        }

        if (payload.event !== "TRANSACTION_PAID") {
          return jsonResponse({ ok: true, ignored: true }, 200);
        }

        const transaction = payload.transaction;
        const trackProps = isRecord(payload.trackProps) ? payload.trackProps : null;
        if (!isRecord(transaction)) {
          console.error("[webhook/sigilopay] evento pago sem transação");
          return jsonResponse({ ok: false }, 400);
        }

        const transactionId = typeof transaction.id === "string" ? transaction.id.trim() : "";
        if (!transactionId || transactionId.length > 200) {
          console.error("[webhook/sigilopay] identificador de transação inválido");
          return jsonResponse({ ok: false }, 400);
        }

        const verifiedTransaction: SigiloWebhookTransaction = {
          id: transactionId,
          status: typeof transaction.status === "string" ? transaction.status : "",
          originalAmount:
            typeof transaction.originalAmount === "number"
              ? transaction.originalAmount
              : typeof transaction.amount === "number"
                ? transaction.amount
                : NaN,
          originalCurrency:
            typeof transaction.originalCurrency === "string"
              ? transaction.originalCurrency
              : typeof transaction.currency === "string"
                ? transaction.currency
                : "",
          currency: typeof transaction.currency === "string" ? transaction.currency : "",
          payedAt: typeof transaction.payedAt === "string" ? transaction.payedAt : null,
        };

        const client = isRecord(payload.client) ? payload.client : null;
        const cpf = typeof client?.cpf === "string" ? client.cpf.replace(/\D/g, "") : "";
        const code =
          trackProps && typeof trackProps.admin_payment_link_id === "string"
            ? trackProps.admin_payment_link_id
            : "";

        try {
          // Fluxo 1: Pix direto (/gateway/pix/receive)
          if (!code) {
            const identifier =
              (typeof transaction.identifier === "string" && transaction.identifier.trim()) ||
              (trackProps &&
                typeof trackProps.order_id === "string" &&
                trackProps.order_id.trim()) ||
              "";
            return await processarPagamentoDireto(
              transactionId,
              identifier,
              verifiedTransaction,
              cpf,
            );
          }

          // Fluxo 2: Link de pagamento hospedado (/pagar/$code)
          if (!/^[A-Za-z0-9_-]{12}$/.test(code)) {
            console.error("[webhook/sigilopay] identificador de link inválido");
            return jsonResponse({ ok: false }, 400);
          }

          const record = await buscarCheckoutLink(code);
          if (!record) return jsonResponse({ ok: false, missing: true }, 404);

          const lockId = `sigilopay-checkout-${code}`;
          const lockToken = await acquirePagamentoConfirmationLock(lockId);
          if (!lockToken) {
            const latest = await buscarCheckoutLink(code);
            if (latest?.paymentStatus === "paid" && latest.sigiloTransactionId === transactionId) {
              return jsonResponse({ ok: true, already: true }, 200);
            }
            return jsonResponse({ ok: false, retry: true }, 503);
          }

          try {
            const current = await buscarCheckoutLink(code);
            if (!current) return jsonResponse({ ok: false, missing: true }, 404);
            if (
              !isVerifiedSigiloPaidTransaction(
                transactionId,
                Math.round(current.amount * 100),
                verifiedTransaction,
              )
            ) {
              console.error("[webhook/sigilopay] status, transação, moeda ou valor divergente");
              return jsonResponse({ ok: false }, 409);
            }
            if (current.paymentStatus === "paid" && current.sigiloTransactionId !== transactionId) {
              console.error("[webhook/sigilopay] link já pago por outra transação");
              return jsonResponse({ ok: false }, 409);
            }

            const paidAt = normalizeDate(verifiedTransaction.payedAt) ?? new Date().toISOString();
            const updated = await marcarCheckoutLinkPago(code, transactionId, paidAt);
            if (!updated) return jsonResponse({ ok: false, missing: true }, 404);

            if (cpfValido(cpf)) {
              const solicitacao = await marcarPagoPorCpf(cpf);
              if (!solicitacao) {
                console.warn("[webhook/sigilopay] pagamento sem solicitação correspondente");
              }
            } else {
              console.warn("[webhook/sigilopay] pagamento confirmado sem CPF válido para associar");
            }

            return jsonResponse({ ok: true }, 200);
          } finally {
            try {
              await releasePagamentoConfirmationLock(lockId, lockToken);
            } catch (error) {
              console.error(
                "[webhook/sigilopay] liberar idempotência falhou",
                error instanceof Error ? error.name : "erro desconhecido",
              );
            }
          }
        } catch (error) {
          console.error(
            "[webhook/sigilopay] processamento falhou",
            error instanceof Error ? error.name : "erro desconhecido",
          );
          return jsonResponse({ ok: false }, 503);
        }
      },
    },
  },
});
