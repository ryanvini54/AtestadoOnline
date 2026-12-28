import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Copy, FileCheck2, Menu, ShieldCheck } from "lucide-react";
import type { PublicVerificationResult } from "@/lib/validacao-store";
import "@/styles/verification-portal.css";

export function QrCodeIllustration({ size = 96 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 29 29"
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR Code ilustrativo"
    >
      <rect width="29" height="29" fill="#ffffff" />
      <path d="M1,1 h7 v7 h-7 z M2,2 v5 h5 v-5 z M3,3 h3 v3 h-3 z" fill="#111111" />
      <path d="M21,1 h7 v7 h-7 z M22,2 v5 h5 v-5 z M23,3 h3 v3 h-3 z" fill="#111111" />
      <path d="M1,21 h7 v7 h-7 z M2,22 v5 h5 v-5 z M3,23 h3 v3 h-3 z" fill="#111111" />
      <path
        d="M10,1 h2 v2 h-2 z M14,1 h1 v3 h-1 z M17,2 h2 v2 h-2 z M10,5 h3 v1 h-3 z M15,5 h2 v2 h-2 z M1,10 h2 v2 h-2 z M5,10 h3 v2 h-3 z M10,9 h2 v3 h-2 z M14,9 h3 v1 h-3 z M19,10 h2 v2 h-2 z M23,10 h2 v1 h-2 z M27,10 h1 v3 h-1 z M2,14 h3 v1 h-3 z M7,13 h2 v3 h-2 z M11,14 h4 v2 h-4 z M17,13 h2 v2 h-2 z M21,14 h3 v2 h-3 z M26,15 h2 v2 h-2 z M1,17 h2 v2 h-2 z M5,18 h3 v1 h-3 z M10,18 h2 v2 h-2 z M14,18 h2 v3 h-2 z M18,17 h3 v2 h-3 z M23,18 h2 v2 h-2 z M10,22 h3 v2 h-3 z M15,23 h2 v2 h-2 z M19,21 h2 v3 h-2 z M23,22 h3 v1 h-3 z M27,21 h1 v4 h-1 z M11,26 h2 v2 h-2 z M16,26 h3 v2 h-3 z M21,26 h2 v2 h-2 z M25,26 h3 v2 h-3 z"
        fill="#111111"
      />
    </svg>
  );
}

export function VerificationPortalHeader({ isResultMode = false }: { isResultMode?: boolean }) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <>
      <div
        className={`vp-drawer-backdrop${drawerOpen ? " open" : ""}`}
        onClick={() => setDrawerOpen(false)}
        aria-hidden="true"
      />
      <aside
        className={`vp-side-drawer${drawerOpen ? " open" : ""}`}
        aria-label="Menu de navegação"
        aria-hidden={!drawerOpen}
      >
        <div className="vp-drawer-head">
          <div className="vp-brand-group">
            <span className="vp-brand-badge">
              <ShieldCheck size={20} />
            </span>
            <div className="vp-brand-text">
              <span>Meu</span>
              <span>Atestado</span>
            </div>
          </div>
          <button
            type="button"
            className="vp-close-btn"
            aria-label="Fechar menu"
            onClick={() => setDrawerOpen(false)}
          >
            ✕
          </button>
        </div>
        <nav className="vp-drawer-nav">
          <Link to="/validar" className="vp-drawer-link active" onClick={() => setDrawerOpen(false)}>
            <FileCheck2 size={18} />
            Consultar Documentos
          </Link>
        </nav>
      </aside>

      <header className="vp-header">
        <div className="vp-header-inner">
          <div className="vp-header-left">
            <button
              type="button"
              className="vp-hamburger-btn"
              aria-label="Abrir menu"
              onClick={() => setDrawerOpen(true)}
            >
              <Menu size={22} />
            </button>
            <Link to="/validar" className="vp-brand-group">
              <span className="vp-brand-badge">
                <ShieldCheck size={22} />
              </span>
              <div className="vp-brand-text">
                <span>Meu</span>
                <span>Atestado</span>
              </div>
            </Link>
            <div className="vp-header-divider" />
            <div className="vp-header-info">
              <span className="vp-header-title">
                {isResultMode ? "Validação de Documentos" : "Consultar Documentos"}
              </span>
              <span className="vp-header-sub">
                Portal Independente de Verificação — Meu Atestado
              </span>
            </div>
          </div>
        </div>
      </header>
    </>
  );
}

export function VerificationPortalFooter() {
  return (
    <footer className="vp-footer">
      <div style={{ width: 48 }} />
      <div className="vp-footer-center">
        PORTAL DE VERIFICAÇÃO © MEU ATESTADO — SERVIÇO INDEPENDENTE.
      </div>
      <div style={{ width: 48, textAlign: "right", opacity: 0.85 }}>v2.0</div>
    </footer>
  );
}

function DocumentPreviewModal({
  result,
  onClose,
}: {
  result: PublicVerificationResult;
  onClose: () => void;
}) {
  const doc = result.document;
  if (!doc) return null;
  const verifiedAtFmt = new Date(result.verifiedAt).toLocaleString("pt-BR");

  return (
    <div
      className="vp-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vp-preview-title"
      onClick={onClose}
    >
      <div className="vp-modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="vp-modal-header">
          <div>
            <div style={{ fontSize: "0.68rem", textTransform: "uppercase", letterSpacing: "0.06em", opacity: 0.88 }}>
              Resumo Verificado • Integridade SHA-256
            </div>
            <h4 id="vp-preview-title" style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}>
              Visualização do Registro de Verificação
            </h4>
          </div>
          <button type="button" className="vp-close-btn" aria-label="Fechar" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="vp-modal-body">
          <div className="vp-preview-doc">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.5rem",
                flexWrap: "wrap",
                paddingBottom: "0.75rem",
                borderBottom: "1px solid #e2e8f0",
              }}
            >
              <div>
                <div style={{ fontSize: "0.72rem", fontWeight: 700, color: "#007a4a", textTransform: "uppercase" }}>
                  Meu Atestado • Verificação Independente
                </div>
                <div style={{ fontSize: "1.02rem", fontWeight: 800, color: "#1f2937" }}>
                  Comprovante de Consulta
                </div>
              </div>
              <div
                style={{
                  padding: "0.28rem 0.65rem",
                  borderRadius: 5,
                  background: "#ebf7f2",
                  color: "#007a4a",
                  fontFamily: "ui-monospace, monospace",
                  fontSize: "0.8rem",
                  fontWeight: 800,
                }}
              >
                {doc.documentCode}
              </div>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "0.85rem",
                marginTop: "0.9rem",
                fontSize: "0.82rem",
              }}
            >
              <div>
                <strong>Profissional Emitente:</strong>
                <br />
                {doc.medico}
                <br />
                CRM {doc.crm}
              </div>
              <div>
                <strong>Titular (LGPD):</strong>
                <br />
                {doc.paciente}
                <br />
                CPF: <span style={{ fontFamily: "ui-monospace, monospace" }}>{doc.cpfMascarado}</span>
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <strong>Localidade / Unidade:</strong> {doc.hospital || doc.cidade}
                {doc.hospital ? ` • ${doc.cidade}` : ""}
              </div>
            </div>

            <div className="vp-highlight-card" style={{ marginTop: "0.9rem" }}>
              <div className="vp-badge-tag">Atestado Médico</div>
              <div className="vp-primary-title">{doc.periodoAfastamento}</div>
              <div style={{ fontSize: "0.78rem", color: "#334155" }}>
                Atendimento em <strong>{doc.dataAtendimento}</strong> • Emissão registrada em{" "}
                <strong>{doc.dataEmissao}</strong>
              </div>
              <div style={{ fontSize: "0.72rem", color: "#64748b", marginTop: "0.35rem" }}>
                Dados clínicos (CID/motivo) omitidos na consulta pública por proteção à privacidade (LGPD).
              </div>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "1rem",
                flexWrap: "wrap",
                marginTop: "1rem",
                paddingTop: "0.85rem",
                borderTop: "1px solid #e2e8f0",
              }}
            >
              <div style={{ flex: 1, fontSize: "0.74rem", color: "#4b5563", overflowWrap: "anywhere" }}>
                <strong>Verificação de integridade da plataforma</strong>
                <br />
                Verificado em: {verifiedAtFmt}
                <br />
                <span style={{ fontFamily: "ui-monospace, monospace" }}>SHA-256: {doc.integrityHash}</span>
              </div>
              <QrCodeIllustration size={84} />
            </div>
          </div>

          <div className="vp-bottom-buttons vp-no-print" style={{ marginTop: "1rem" }}>
            <button type="button" className="vp-btn-oval-white" onClick={onClose}>
              Fechar
            </button>
            <button type="button" className="vp-btn-oval-green" onClick={() => window.print()}>
              Imprimir / Salvar PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function VerificationResultView({
  result,
  onNewSearch,
}: {
  result: PublicVerificationResult;
  onNewSearch?: () => void;
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [toast, setToast] = useState("");
  const doc = result.document;
  const verifiedAtFmt = new Date(result.verifiedAt).toLocaleString("pt-BR");

  const statusTone: "valid" | "danger" | "warning" =
    result.state === "valid"
      ? "valid"
      : result.state === "revoked" || result.state === "invalid"
        ? "danger"
        : "warning";

  const statusTitle =
    result.state === "valid"
      ? "Documento validado com sucesso"
      : result.state === "revoked"
        ? "Documento revogado"
        : result.state === "expired"
          ? "Documento expirado"
          : result.state === "invalid"
            ? "Código inválido ou adulterado"
            : result.state === "verification_unavailable"
              ? "Verificação temporariamente indisponível"
              : "Documento inválido ou não encontrado";

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(""), 2600);
  }

  async function copiarHash() {
    if (!doc?.integrityHash) return;
    try {
      await navigator.clipboard.writeText(doc.integrityHash);
      showToast("Hash SHA-256 copiado!");
    } catch {
      showToast("Não foi possível copiar automaticamente.");
    }
  }

  if (!doc) {
    return (
      <div className="vp-invalid-card">
        <div
          className={`vp-invalid-box${
            result.state === "revoked" || result.state === "invalid"
              ? " danger"
              : result.state === "expired" || result.state === "verification_unavailable"
                ? " warning"
                : ""
          }`}
        >
          {statusTitle}
        </div>
        <p style={{ marginTop: "0.75rem", fontSize: "0.84rem", color: "#4b5563" }}>
          {result.state === "verification_unavailable" && result.retryAfterSeconds
            ? `Muitas consultas recentes deste endereço. Aguarde ${result.retryAfterSeconds} segundos e tente novamente.`
            : "Nenhum registro ativo foi localizado para o código ou token informado. Confira o identificador ou leia novamente o QR Code do documento."}
        </p>
        <p style={{ marginTop: "0.4rem", fontSize: "0.76rem", color: "#64748b" }}>
          Consulta realizada em {verifiedAtFmt}.
        </p>
        <div style={{ marginTop: "1.25rem" }}>
          {onNewSearch ? (
            <button
              type="button"
              className="vp-btn-pill"
              style={{ marginTop: 0 }}
              onClick={onNewSearch}
            >
              Nova Pesquisa
            </button>
          ) : (
            <Link to="/validar" className="vp-btn-pill" style={{ marginTop: 0 }}>
              Nova Pesquisa
            </Link>
          )}
        </div>
      </div>
    );
  }

  const assertions = [
    {
      ok: result.assertions.documentExists,
      label: "Documento localizado",
      detail: "Registro presente na base verificável",
    },
    {
      ok: result.assertions.issuerVerified,
      label: "Emissor identificado",
      detail: doc.medico,
    },
    {
      ok: result.assertions.integrityValid,
      label: "Integridade SHA-256",
      detail: result.assertions.integrityValid
        ? "Digest confere com o registro original"
        : "Divergência detectada no digest",
    },
    {
      ok: result.assertions.digitalSignatureStatus === "icp_brasil_verified",
      label: "Assinatura digital certificada",
      detail: doc.digitalSignatureLabel,
    },
    {
      ok: result.assertions.documentActive,
      label: "Status ativo",
      detail: result.assertions.documentActive
        ? "Sem revogação ou expiração registrada"
        : result.state === "revoked"
          ? `Revogado${doc.revokedAt ? ` em ${new Date(doc.revokedAt).toLocaleString("pt-BR")}` : ""}`
          : "Inativo ou expirado",
    },
  ];

  return (
    <>
      <div className="vp-result-layout">
        <aside className={`vp-sidebar-panel${statusTone !== "valid" ? ` ${statusTone}` : ""}`}>
          <div className={`vp-sidebar-status${statusTone !== "valid" ? ` ${statusTone}` : ""}`}>
            {statusTitle}
          </div>
          <div className="vp-integrity-row">
            <span className={`vp-signed-pill${statusTone !== "valid" ? ` ${statusTone}` : ""}`}>
              <span>{result.state === "valid" ? "✓" : "!"}</span>
              <span>
                {result.state === "valid" ? "Integridade verificada" : "Atenção ao status"}
              </span>
            </span>
          </div>

          <div className="vp-meta-box">
            <div className="vp-meta-label">Tipo</div>
            <div className="vp-meta-val">Atestado Médico</div>
          </div>
          <div className="vp-meta-box">
            <div className="vp-meta-label">Data da Emissão</div>
            <div className="vp-meta-val">{doc.dataEmissao}</div>
          </div>
          <div className="vp-meta-box">
            <div className="vp-meta-label">Código de Validação</div>
            <div className="vp-meta-val mono">{doc.documentCode}</div>
          </div>

          <div className="vp-sidebar-divider">Dados do Emissor</div>
          <div className="vp-meta-box">
            <div className="vp-meta-label">Nome</div>
            <div className="vp-meta-val" style={{ textTransform: "uppercase" }}>
              {doc.medico}
            </div>
          </div>
          <div className="vp-meta-box">
            <div className="vp-meta-label">CRM</div>
            <div className="vp-meta-val">{doc.crm}</div>
          </div>
          <div className="vp-meta-box">
            <div className="vp-meta-label">Verificado em</div>
            <div className="vp-meta-val">{verifiedAtFmt}</div>
          </div>
        </aside>

        <div className="vp-main-col">
          {onNewSearch ? (
            <button type="button" className="vp-back-btn" onClick={onNewSearch}>
              <span>←</span>
              <span>Consulta de documento</span>
            </button>
          ) : (
            <Link to="/validar" className="vp-back-btn">
              <span>←</span>
              <span>Consulta de documento</span>
            </Link>
          )}

          <div className="vp-green-strip">Informações do atestado médico</div>

          <div className="vp-info-two-col">
            <div>
              <div className="vp-info-block-title">Local de atendimento</div>
              <div className="vp-info-item">
                <strong>Unidade:</strong>
                <span>{doc.hospital || "Não informado"}</span>
              </div>
              <div className="vp-info-item">
                <strong>Localidade:</strong>
                <span>{doc.cidade || "Não informado"}</span>
              </div>
            </div>
            <div>
              <div className="vp-info-block-title">Dados do Paciente</div>
              <div className="vp-info-item">
                <strong>Nome:</strong>
                <span>{doc.paciente}</span>
              </div>
              <div className="vp-info-item">
                <strong>CPF (Mascarado):</strong>
                <span style={{ fontFamily: "ui-monospace, monospace" }}>{doc.cpfMascarado}</span>
              </div>
            </div>
          </div>

          <div className="vp-highlight-card">
            <div className="vp-badge-tag">Atestado Médico</div>
            <div className="vp-primary-title">{doc.periodoAfastamento}</div>
            <div className="vp-dotted-row">
              <span>Data do atendimento</span>
              <span className="vp-dotted-spacer" />
              <span>
                <strong>{doc.dataAtendimento}</strong>
              </span>
            </div>
            <div style={{ fontSize: "0.76rem", color: "#4b5563", marginTop: "0.25rem" }}>
              Por proteção à privacidade (LGPD), informações clínicas como CID e descrição da doença
              não são exibidas na consulta pública online.
            </div>
          </div>

          <div className="vp-legal-note">
            Consulta independente de existência, integridade SHA-256 e status ativo no servidor do{" "}
            <strong>Meu Atestado</strong>. Este portal não representa conselhos profissionais ou
            órgãos públicos e <strong>não afirma certificação ICP-Brasil</strong> salvo quando
            explicitamente verificada.
          </div>

          <div className="vp-bottom-buttons vp-no-print">
            {onNewSearch ? (
              <button type="button" className="vp-btn-oval-white" onClick={onNewSearch}>
                Voltar
              </button>
            ) : (
              <Link to="/validar" className="vp-btn-oval-white">
                Voltar
              </Link>
            )}
            <button type="button" className="vp-btn-oval-white" onClick={() => void copiarHash()}>
              Copiar Hash SHA-256
            </button>
            <button
              type="button"
              className="vp-btn-oval-green"
              onClick={() => setPreviewOpen(true)}
            >
              Visualizar documento
            </button>
          </div>

          <details className="vp-tech-details">
            <summary className="vp-tech-summary">Detalhes técnicos da verificação</summary>
            <div className="vp-tech-body">
              <ul className="vp-assertions-list">
                {assertions.map((a) => (
                  <li key={a.label} className="vp-assertion-item">
                    <span className={`vp-assertion-dot${a.ok ? " ok" : ""}`} aria-hidden="true">
                      {a.ok ? (
                        <Check size={10} strokeWidth={3} />
                      ) : (
                        <span
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: "50%",
                            background: "currentColor",
                          }}
                        />
                      )}
                    </span>
                    <div>
                      <strong style={{ color: "#1f2937" }}>{a.label}</strong>
                      <span style={{ display: "block", color: "#64748b", fontSize: "0.72rem" }}>
                        {a.detail}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="vp-hash-box" style={{ marginTop: "0.7rem" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.72rem",
                      fontWeight: 700,
                      color: "#475569",
                      textTransform: "uppercase",
                    }}
                  >
                    Hash SHA-256 de Integridade
                  </span>
                  <button
                    type="button"
                    onClick={() => void copiarHash()}
                    className="vp-btn-oval-white"
                    style={{ padding: "0.28rem 0.75rem", fontSize: "0.73rem" }}
                  >
                    <Copy size={12} />
                    Copiar Hash
                  </button>
                </div>
                <code className="vp-hash-code">{doc.integrityHash}</code>
              </div>
            </div>
          </details>
        </div>
      </div>

      {previewOpen ? (
        <DocumentPreviewModal result={result} onClose={() => setPreviewOpen(false)} />
      ) : null}

      <div className="vp-toast-area" aria-live="polite">
        {toast ? <div className="vp-toast">{toast}</div> : null}
      </div>
    </>
  );
}
