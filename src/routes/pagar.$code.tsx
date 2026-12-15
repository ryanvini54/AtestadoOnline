import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { resolverLinkSigilo } from "@/lib/sigilo-checkout.functions";

export const Route = createFileRoute("/pagar/$code")({
  head: () => ({
    meta: [{ title: "Abrindo pagamento | Meu Atestado" }, { name: "robots", content: "noindex" }],
  }),
  component: RedirectPayment,
});

function RedirectPayment() {
  const { code } = Route.useParams();
  const [erro, setErro] = useState("");

  useEffect(() => {
    let active = true;
    setErro("");
    void resolverLinkSigilo({ data: { code } })
      .then((result) => {
        if (!active) return;
        if (result.success) {
          window.location.replace(result.checkoutUrl);
        } else {
          setErro(result.message);
        }
      })
      .catch(() => {
        if (active) setErro("Não foi possível abrir este link de pagamento.");
      });

    return () => {
      active = false;
    };
  }, [code]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-center">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">
          Meu Atestado
        </p>
        <h1 className="mt-3 text-xl font-bold text-slate-900">
          {erro ? "Link indisponível" : "Abrindo pagamento"}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {erro || "Você será encaminhado ao checkout seguro da SigiloPay."}
        </p>
      </div>
    </main>
  );
}
