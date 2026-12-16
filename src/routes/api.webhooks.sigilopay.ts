import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

/**
 * Endpoint legado desativado — pagamentos Pix agora utilizam Cyberhub (/api/webhooks/pagamento).
 */
export const Route = createFileRoute("/api/webhooks/sigilopay")({
  server: {
    handlers: {
      POST: async () =>
        new Response(
          JSON.stringify({
            ok: false,
            message: "Gateway SigiloPay desativado. Utilize /api/webhooks/pagamento.",
          }),
          {
            status: 410,
            headers: { "Content-Type": "application/json" },
          },
        ),
    },
  },
});
