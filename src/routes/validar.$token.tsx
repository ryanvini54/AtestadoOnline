import { createFileRoute, Link } from "@tanstack/react-router";
import { obterValidacao } from "@/lib/atestado.functions";

export const Route = createFileRoute("/validar/$token")({
  loader: async ({ params }) => {
    const r = await obterValidacao({ data: { token: params.token } });
    return r;
  },
  head: () => ({
    meta: [
      { title: "Validação de Atestado Médico Digital" },
      {
        name: "description",
        content: "Verifique a autenticidade do atestado médico digital.",
      },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
      { name: "color-scheme", content: "light only" },
    ],
  }),
  component: ValidarPage,
});

function Campo({
  label,
  valor,
  border = true,
}: {
  label: string;
  valor: string;
  border?: boolean;
}) {
  return (
    <div className={`flex flex-col py-4 ${border ? "border-t border-slate-100" : ""}`}>
      <span className="mb-1 text-[10px] font-black uppercase tracking-widest text-slate-400 md:text-xs">
        {label}
      </span>
      <span className="text-sm font-bold text-slate-700 md:text-lg">{valor}</span>
    </div>
  );
}

function HeaderValidacao() {
  return (
    <header className="fixed top-0 z-50 w-full bg-[#00995D] px-6 py-4 shadow-md">
      <div className="mx-auto flex max-w-4xl items-center justify-center">
        <h1 className="text-center text-base font-bold text-white md:text-xl">
          Validação de Atestado Médico Digital
        </h1>
      </div>
    </header>
  );
}

function CheckOk() {
  return (
    <div
      className="flex h-20 w-20 items-center justify-center rounded-full bg-[#00995D] shadow-lg shadow-[#00995D]/20"
      style={{ colorScheme: "only light" }}
    >
      <svg
        width="40"
        height="40"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden
        className="ios-safe-white"
        style={{ color: "#ffffff" }}
      >
        <path
          d="M5 13l4 4L19 7"
          stroke="#ffffff"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

function ValidarPage() {
  const data = Route.useLoaderData();

  if (!data.success) {
    return (
      <div className="flex min-h-screen flex-col bg-gradient-to-br from-[#f5f7fa] to-[#c3cfe2] font-sans">
        <HeaderValidacao />
        <main className="mb-12 mt-24 flex-1 px-4">
          <div className="mx-auto max-w-2xl">
            <div className="overflow-hidden rounded-[32px] bg-white shadow-2xl">
              <div className="p-8 text-center md:p-12">
                <div className="mb-6 flex justify-center">
                  <div className="flex h-20 w-20 items-center justify-center rounded-full bg-red-500 shadow-lg shadow-red-500/20">
                    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <path
                        d="M6 6l12 12M18 6L6 18"
                        stroke="#ffffff"
                        strokeWidth="3"
                        strokeLinecap="round"
                      />
                    </svg>
                  </div>
                </div>
                <h2 className="mb-2 text-2xl font-black text-red-700 md:text-3xl">
                  Documento não encontrado
                </h2>
                <p className="mb-8 text-sm leading-relaxed text-slate-500 md:text-base">
                  Não foi possível validar este atestado. O link pode estar incorreto ou expirado.
                </p>
                <Link
                  to="/solicitar-atestado"
                  className="inline-flex rounded-lg bg-[#00995D] px-6 py-3 text-sm font-semibold text-white hover:opacity-90"
                >
                  Voltar ao início
                </Link>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const d = data.dados;

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-br from-[#f5f7fa] to-[#c3cfe2] font-sans">
      <HeaderValidacao />

      <main className="mb-12 mt-24 flex-1 px-4">
        <div className="mx-auto max-w-2xl">
          <div className="overflow-hidden rounded-[32px] bg-white shadow-2xl">
            <div className="p-8 md:p-12">
              <div className="mb-6 flex justify-center">
                <CheckOk />
              </div>

              <h2 className="mb-2 text-center text-2xl font-black text-[#007a4a] md:text-3xl">
                Atestado Validado com Sucesso
              </h2>
              <p className="mb-10 text-center text-sm leading-relaxed text-slate-500 md:text-base">
                O documento foi verificado e é autêntico. Confira os dados abaixo:
              </p>

              <div className="mb-10 rounded-2xl border border-[#B3E1CD] bg-[#E6F5EE] p-4">
                <p className="text-center text-sm text-[#007a4a] md:text-base">
                  <strong>Documento Válido</strong> - Assinado digitalmente com certificado
                  ICP-Brasil
                </p>
              </div>

              <div className="space-y-0">
                <Campo label="Paciente" valor={d.paciente} border={false} />
                <Campo label="CPF do Paciente" valor={d.cpf} />
                <Campo label="Cidade" valor={d.cidade} />
                <Campo label="CID" valor={d.cid} />
                <Campo label="Doença" valor={d.doenca} />
                <Campo label="Data do Atendimento" valor={d.dataAtendimento} />
                <Campo label="Período de Afastamento" valor={d.periodoAfastamento} />
                <Campo label="Médico Responsável" valor={d.medico} />
                <Campo label="CRM" valor={d.crm} />
                <Campo label="Data de Emissão" valor={d.dataEmissao} />
              </div>

              <div className="mt-10 rounded-2xl border border-[#FFE6B3] bg-[#FFF9E6] p-5">
                <p className="text-xs leading-relaxed text-[#856404] md:text-sm">
                  <strong>Certificação Digital:</strong> Este documento foi assinado digitalmente
                  com certificado digital padrão ICP-Brasil amparado pela Medida Provisória
                  2200-2/2001.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
