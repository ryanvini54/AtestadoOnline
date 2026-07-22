import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { marcarPagoPorCpf } from "@/lib/admin-store";
import {
  atualizarPagamento,
  buscarPagamentoPorOrder,
  buscarPagamentoPorTxn,
} from "@/lib/pagamento-store";
import { enviarPedidoUtmify, toUtmifyUtc } from "@/lib/utmify";
import type { TrackingUtms } from "@/lib/utm";

/**
 * Webhook de confirmação PIX.
 * Configure no painel do gateway: POST https://meuatestado.xyz/api/webhooks/pagamento
 */
export const Route = createFileRoute("/api/webhooks/pagamento")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const raw = await request.text();
          let payload: {
            id?: string;
            type?: string;
            created_at?: string;
            data?: Record<string, unknown>;
          };
          try {
            payload = JSON.parse(raw) as typeof payload;
          } catch {
            return new Response(JSON.stringify({ ok: false }), {
              status: 400,
              headers: { "Content-Type": "application/json" },
            });
          }

          const type = String(payload.type || "");
          const data = (payload.data || {}) as Record<string, unknown>;

          // Aceita confirmação de PIX pago
          const isPaidEvent =
            type === "pix.in.confirmation" ||
            String(data.status || "").toUpperCase() === "APPROVED" ||
            String(data.internalStatus || "").toLowerCase() === "approved";

          if (!isPaidEvent) {
            return new Response(JSON.stringify({ ok: true, ignored: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }

          const transactionId = String(
            data.transactionId || data.id || data.externalId || "",
          );
          const meta = (data.metadata || {}) as Record<string, unknown>;
          const orderIdFromMeta = String(meta.order_id || meta.orderId || "");

          let reg =
            (orderIdFromMeta ? await buscarPagamentoPorOrder(orderIdFromMeta) : null) ||
            (transactionId ? await buscarPagamentoPorTxn(transactionId) : null);

          if (!reg && transactionId) {
            // tenta pelo externalId no store scan já feito em buscarPagamentoPorTxn
            reg = await buscarPagamentoPorTxn(String(data.externalId || ""));
          }

          if (!reg) {
            console.error("[webhook/pagamento] pedido não encontrado", {
              transactionId,
              orderIdFromMeta,
            });
            // 200 para não reprocessar infinitamente
            return new Response(JSON.stringify({ ok: true, missing: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }

          if (reg.status === "paid") {
            return new Response(JSON.stringify({ ok: true, already: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }

          const paidAt = String(
            data.paymentAt || data.paidAt || payload.created_at || new Date().toISOString(),
          );
          const fee = Number(data.totalFee ?? data.feeAmount ?? reg.feeAmount) || 0;
          const net =
            Number(data.netAmount ?? reg.netAmount) || Math.max(0, reg.amount - fee);

          // Merge UTMs do metadata do webhook caso o registro esteja sem
          const tracking: TrackingUtms = {
            src: reg.tracking.src || (meta.src ? String(meta.src) : null),
            sck: reg.tracking.sck || (meta.sck ? String(meta.sck) : null),
            utm_source:
              reg.tracking.utm_source || (meta.utm_source ? String(meta.utm_source) : null),
            utm_campaign:
              reg.tracking.utm_campaign ||
              (meta.utm_campaign ? String(meta.utm_campaign) : null),
            utm_medium:
              reg.tracking.utm_medium || (meta.utm_medium ? String(meta.utm_medium) : null),
            utm_content:
              reg.tracking.utm_content ||
              (meta.utm_content ? String(meta.utm_content) : null),
            utm_term:
              reg.tracking.utm_term || (meta.utm_term ? String(meta.utm_term) : null),
          };

          const updated = await atualizarPagamento(reg.orderId, {
            status: "paid",
            paidAt,
            paidAtUtc: toUtmifyUtc(paidAt),
            feeAmount: fee,
            netAmount: net,
            tracking,
          });

          const final = updated || { ...reg, status: "paid" as const, tracking, feeAmount: fee, netAmount: net };

          await enviarPedidoUtmify({
            orderId: final.orderId,
            status: "paid",
            createdAtUtc: final.createdAtUtc,
            approvedDateUtc: toUtmifyUtc(paidAt),
            customer: {
              name: final.customer.name,
              email: final.customer.email,
              phone: final.customer.phone,
              document: final.customer.document,
              ip: final.customer.ip,
            },
            products: final.products,
            tracking: final.tracking,
            totalPriceInCents: final.amountCents,
            gatewayFeeInCents: Math.round(fee * 100),
            userCommissionInCents: Math.round(net * 100),
          });

          const doc =
            String(data.customerDocument || final.customer.document || "").replace(/\D/g, "");
          if (doc.length === 11) {
            try {
              await marcarPagoPorCpf(doc);
            } catch (err) {
              console.error("[webhook/pagamento] marcar admin", err);
            }
          }

          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        } catch (err) {
          console.error("[webhook/pagamento]", err);
          return new Response(JSON.stringify({ ok: false }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
      },
    },
  },
});
