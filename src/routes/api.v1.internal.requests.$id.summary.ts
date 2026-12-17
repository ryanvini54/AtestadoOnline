import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { timingSafeEqual } from "node:crypto";
import { buscarSolicitacao } from "@/lib/admin-store";
import { readEnv } from "@/lib/env";
import { listarPagamentos } from "@/lib/pagamento-store";
import { precoPorDias } from "@/lib/precos-atestado";

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function authorized(request: Request): "ok" | "unconfigured" | "unauthorized" {
  const token = readEnv("INTERNAL_API_TOKEN");
  if (!token || token.length < 16) return "unconfigured";
  const auth = request.headers.get("authorization") || "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return "unauthorized";
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(match[1]!.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b) ? "ok" : "unauthorized";
}

export const Route = createFileRoute("/api/v1/internal/requests/$id/summary")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const authStatus = authorized(request);
        if (authStatus === "unconfigured") return json({ ok: false, error: "Service unconfigured" }, 503);
        if (authStatus === "unauthorized") return json({ ok: false, error: "Unauthorized" }, 401);

        const req = await buscarSolicitacao(params.id);
        if (!req) return json({ ok: false, error: "Request not found" }, 404);

        const payments = await listarPagamentos();
        const linkedPayment =
          payments.find((p) => p.solicitacaoId === req.id) ??
          payments.find((p) => req.cpf && p.customer.document === req.cpf.replace(/\D/g, ""));

        const daysRequested = req.diasAfastamento || 1;
        const amountCents = linkedPayment
          ? linkedPayment.amountCents
          : Math.round(precoPorDias(daysRequested) * 100);

        return json(
          {
            ok: true,
            summary: {
              requestRef: req.id,
              status: req.status,
              paymentStatus: linkedPayment?.status ?? (req.status === "pago" || req.status === "entregue" ? "paid" : "pending"),
              daysRequested,
              amountCents,
              hasRecoveryConsent: Boolean(req.recuperacaoConsentidaEm),
              updatedAt: req.atualizadoEm,
              completedAt: req.entregueEm ?? null,
            },
          },
          200,
        );
      },
    },
  },
});
