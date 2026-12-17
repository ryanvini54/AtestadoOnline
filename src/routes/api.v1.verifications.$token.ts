import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { clientMeta } from "@/lib/request-meta";
import { verificarDocumentoPublico } from "@/lib/validacao-store";

function statusForResult(state: string): number {
  if (state === "valid" || state === "revoked" || state === "expired") return 200;
  if (state === "invalid") return 400;
  if (state === "not_found") return 404;
  return 429;
}

export const Route = createFileRoute("/api/v1/verifications/$token")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const meta = clientMeta();
        const result = await verificarDocumentoPublico({
          token: params.token,
          lookupType: "qr",
          ip: meta.ip,
        });
        return new Response(JSON.stringify({ ok: result.state === "valid", ...result }), {
          status: statusForResult(result.state),
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "X-Robots-Tag": "noindex, nofollow",
          },
        });
      },
    },
  },
});
