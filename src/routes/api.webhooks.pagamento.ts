import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

/**
 * Endpoint legado desativado — pagamentos Pix agora utilizam SigiloPay (/api/webhooks/sigilopay).
 */
export const Route = createFileRoute("/api/webhooks/pagamento")({
  server: {
    handlers: {
      POST: async () =>
        new Response(
          JSON.stringify({
            ok: false,
            message: "Gateway legado desativado. Utilize /api/webhooks/sigilopay.",
          }),
          {
            status: 410,
            headers: { "Content-Type": "application/json" },
          },
        ),
    },
  },
});
