import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  QrCodeIllustration,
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
        content:
          "Consulte a autenticidade, integridade e status de documentos emitidos pelo Meu Atestado.",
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

  const isResultMode = loading || Boolean(resultado);

  return (
    <div className="vp-shell">
      <VerificationPortalHeader isResultMode={isResultMode} />

      <main className="vp-main">
        <h1 className="vp-page-heading">
          {isResultMode ? "Resultado da Validação" : "Consultar Documentos"}
        </h1>

        {loading ? (
          <div className="vp-loading-card" role="status" aria-live="polite">
            <div className="vp-spinner" aria-hidden="true" />
            <div className="vp-loading-title">Consultando documento…</div>
            <div className="vp-loading-sub">
              Verificando código de validação, integridade SHA-256 e status de revogação no
              servidor do Meu Atestado.
            </div>
          </div>
        ) : resultado ? (
          <VerificationResultView result={resultado} onNewSearch={novaConsulta} />
        ) : (
          <div className="vp-card">
            <div className="vp-consulta-grid">
              <div>
                <h2 className="vp-green-heading">
                  Consulte documentos através do Código de Validação
                </h2>
                <form onSubmit={onSubmit}>
                  <label htmlFor="codigo-validacao" className="vp-label">
                    Código de Validação <span className="vp-req-star">*</span>
                  </label>
                  <input
                    id="codigo-validacao"
                    type="text"
                    className="vp-input"
                    placeholder="MA-2026-XXXXXXXX"
                    required
                    autoComplete="off"
                    value={codigo}
                    onChange={(e) => setCodigo(e.target.value)}
                  />
                  <p className="vp-helper">
                    Você também pode colar o token presente na URL do QR Code.
                  </p>
                  <div>
                    <button type="submit" className="vp-btn-pill">
                      Consultar
                    </button>
                  </div>
                </form>
              </div>

              <div>
                <h2 className="vp-green-heading">Onde encontrar?</h2>
                <p className="vp-guide-sub">Próximo ao QR Code no canto superior direito do PDF</p>
                <div
                  className="vp-qr-guide"
                  aria-label="Exemplo ilustrativo de localização do código próximo ao QR Code"
                >
                  <QrCodeIllustration size={104} />
                  <div className="vp-qr-caption-wrap">
                    <span>Código: MA-2026-XXXXXXXX</span>
                    <svg
                      className="vp-red-oval"
                      viewBox="0 0 180 32"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <ellipse
                        cx="90"
                        cy="16"
                        rx="87"
                        ry="13"
                        fill="none"
                        stroke="#E53E3E"
                        strokeWidth="2.2"
                      />
                    </svg>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      <VerificationPortalFooter />
    </div>
  );
}
