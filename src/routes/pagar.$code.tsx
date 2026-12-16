import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/pagar/$code")({
  head: () => ({
    meta: [
      { title: "Link de pagamento desativado | Meu Atestado" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: DisabledPaymentLink,
});

function DisabledPaymentLink() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-center">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">
          Meu Atestado
        </p>
        <h1 className="mt-3 text-xl font-bold text-slate-900">Link de pagamento desativado</h1>
        <p className="mt-2 text-sm text-slate-600">
          Este link de checkout não está mais disponível. Solicite um novo atendimento para gerar
          seu pagamento via PIX.
        </p>
        <div className="mt-5">
          <Link
            to="/solicitar-atestado"
            className="inline-flex items-center justify-center rounded-lg bg-[#00995D] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90"
          >
            Solicitar atestado
          </Link>
        </div>
      </div>
    </main>
  );
}
