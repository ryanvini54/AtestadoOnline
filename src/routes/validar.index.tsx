import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2, QrCode, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  VerificationPortalFooter,
  VerificationPortalHeader,
  VerificationResultView,
} from "@/components/VerificationResultView";
import { consultarVerificacaoPublica } from "@/lib/atestado.functions";
import type { PublicVerificationResult } from "@/lib/validacao-store";

export const Route = createFileRoute("/validar/")({
  validateSearch: (search: Record<string, unknown>): { code?: string } => {
    const raw = search.code;
    return typeof raw === "string" && raw.trim() ? { code: raw.trim() } : {};
  },
  head: () => ({
    meta: [
      { title: "Verificar Documento | Meu Atestado" },
      {
        name: "description",
        content: "Consulte a autenticidade, integridade e status de documentos emitidos pelo Meu Atestado.",
      },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: ValidarLookupPage,
});

function ValidarLookupPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [codigo, setCodigo] = useState(search.code ?? "");
  const [loading, setLoading] = useState(false);
  const [resultado, setResultado] = useState<PublicVerificationResult | null>(null);

  const executarConsulta = useCallback(async (valor: string) => {
    const limpo = valor.trim();
    if (!limpo) return;
    setLoading(true);
    try {
      const res = await consultarVerificacaoPublica({
        data: { code: limpo, lookupType: "code" },
      });
      setResultado(res);
    } catch {
      setResultado({
        state: "verification_unavailable",
        verifiedAt: new Date().toISOString(),
        assertions: {
          documentExists: false,
          issuerVerified: false,
          integrityValid: false,
          digitalSignatureStatus: "none",
          documentActive: false,
        },
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!search.code) return;
    setCodigo(search.code);
    void executarConsulta(search.code);
    void navigate({ to: "/validar", search: {}, replace: true });
  }, [search.code, executarConsulta, navigate]);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    void executarConsulta(codigo);
  }

  function novaConsulta() {
    setResultado(null);
    setCodigo("");
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 font-sans text-slate-900">
      <VerificationPortalHeader />

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:py-12">
        {loading ? (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col items-center justify-center rounded-3xl border border-slate-200 bg-white px-6 py-16 text-center shadow-xl"
          >
            <Loader2 size={42} className="animate-spin text-[#007A4A]" />
            <h2 className="mt-4 text-xl font-bold text-slate-900">
              Consultando autenticidade do documento…
            </h2>
            <p className="mt-2 max-w-md text-sm text-slate-500">
              Verificando registro, integridade SHA-256 e status de revogação no servidor.
            </p>
          </div>
        ) : resultado ? (
          <VerificationResultView result={resultado} onNewSearch={novaConsulta} />
        ) : (
          <div className="grid gap-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8 lg:grid-cols-12">
            <form onSubmit={onSubmit} className="space-y-4 lg:col-span-7">
              <div>
                <span className="inline-flex rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#007A4A]">
                  Consulta Pública
                </span>
                <h2 className="mt-2 text-2xl font-extrabold text-slate-900">
                  Verificar documento emitido
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Informe o código do documento (ex: <code>MA-2026-XXXXXXXX</code>) ou o token
                  presente no QR Code para conferir status, emissor e integridade.
                </p>
              </div>

              <div>
                <label htmlFor="codigo-validacao" className="block text-sm font-semibold text-slate-700">
                  Código de Validação <span className="text-red-600">*</span>
                </label>
                <input
                  id="codigo-validacao"
                  type="text"
                  required
                  autoComplete="off"
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value)}
                  placeholder="MA-2026-A1B2C3D4 ou token do QR Code"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 font-mono text-sm text-slate-900 outline-none focus:border-[#007A4A] focus:ring-2 focus:ring-[#007A4A]/20"
                />
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-full bg-[#007A4A] px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#00613b]"
              >
                <Search size={16} />
                Consultar
              </button>
            </form>

            <aside className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-5 lg:col-span-5">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
                  <QrCode size={18} className="text-[#007A4A]" />
                  Onde encontrar?
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">
                  Aponte a câmera do celular para o <strong>QR Code</strong> no canto superior
                  direito do PDF emitido para abrir a verificação automaticamente, ou digite o
                  código de documento exibido nesta página.
                </p>
              </div>
              <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-4 text-center">
                <QrCode size={56} className="mx-auto text-slate-700" aria-hidden />
                <span className="mt-2 block font-mono text-[11px] font-semibold text-slate-500">
                  /validar/&lt;token&gt;
                </span>
              </div>
            </aside>
          </div>
        )}
      </main>

      <VerificationPortalFooter />
    </div>
  );
}
