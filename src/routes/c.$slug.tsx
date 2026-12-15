import { createFileRoute, redirect } from "@tanstack/react-router";
import { obterConviteSlug } from "@/lib/convite.functions";

export const Route = createFileRoute("/c/$slug")({
  beforeLoad: async ({ params }) => {
    const r = await obterConviteSlug({ data: { slug: params.slug } });
    if (!r.success) {
      throw redirect({ to: "/solicitar-atestado" });
    }
    throw redirect({
      to: "/solicitar-atestado",
      search: { i: r.token, stage: r.step },
    });
  },
  head: () => ({
    meta: [{ title: "Abrindo seu atestado…" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: () => (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-sm text-slate-600">
      Abrindo seu link personalizado…
    </div>
  ),
});
