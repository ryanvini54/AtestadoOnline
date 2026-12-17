import { createFileRoute } from "@tanstack/react-router";
import {
  VerificationPortalFooter,
  VerificationPortalHeader,
  VerificationResultView,
} from "@/components/VerificationResultView";
import { consultarVerificacaoPublica } from "@/lib/atestado.functions";

export const Route = createFileRoute("/validar/$token")({
  loader: async ({ params }) => {
    return consultarVerificacaoPublica({
      data: { token: params.token, lookupType: "qr" },
    });
  },
  head: () => ({
    meta: [
      { title: "Verificação de Documento | Meu Atestado" },
      {
        name: "description",
        content: "Verifique a autenticidade, integridade e status de documento emitido pelo Meu Atestado.",
      },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
      { name: "color-scheme", content: "light only" },
    ],
  }),
  component: ValidarTokenPage,
});

function ValidarTokenPage() {
  const result = Route.useLoaderData();

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 font-sans text-slate-900">
      <VerificationPortalHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:py-12">
        <VerificationResultView result={result} />
      </main>
      <VerificationPortalFooter />
    </div>
  );
}
