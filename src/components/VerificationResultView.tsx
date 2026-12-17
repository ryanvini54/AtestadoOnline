import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileCheck2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { PublicVerificationResult } from "@/lib/validacao-store";

function AssertionRow({ ok, label, detail }: { ok: boolean; label: string; detail?: string }) {
  return (
    <li className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs">
      <span
        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
          ok ? "bg-emerald-600 text-white" : "bg-slate-300 text-slate-700"
        }`}
        aria-hidden
      >
        {ok ? <Check size={10} strokeWidth={3} /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      </span>
      <div className="min-w-0">
        <span className="font-semibold text-slate-800">{label}</span>
        {detail ? <span className="block text-[11px] text-slate-500">{detail}</span> : null}
      </div>
    </li>
  );
}

function StatusBanner({ result }: { result: PublicVerificationResult }) {
  switch (result.state) {
    case "valid":
      return (
        <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#00995D] text-white shadow-sm">
            <CheckCircle2 size={26} />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-emerald-950 sm:text-xl">
              Documento Válido e Ativo
            </h2>
            <p className="text-xs leading-relaxed text-emerald-800 sm:text-sm">
              Este documento foi emitido pelo emissor registrado e sua integridade foi confirmada
              pelo servidor do Meu Atestado.
            </p>
          </div>
        </div>
      );
    case "revoked":
      return (
        <div className="flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-red-950">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-red-600 text-white shadow-sm">
            <ShieldAlert size={24} />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-red-950 sm:text-xl">Documento Revogado</h2>
            <p className="text-xs leading-relaxed text-red-800 sm:text-sm">
              Este registro foi revogado e <strong>não deve ser aceito</strong> como documento ativo.
              {result.document?.revocationReason ? ` Motivo: ${result.document.revocationReason}.` : ""}
            </p>
          </div>
        </div>
      );
    case "expired":
      return (
        <div className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-600 text-white shadow-sm">
            <Clock size={24} />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-amber-950 sm:text-xl">Documento Expirado</h2>
            <p className="text-xs leading-relaxed text-amber-900 sm:text-sm">
              O prazo de validade deste documento expirou e ele não se encontra mais ativo.
            </p>
          </div>
        </div>
      );
    case "invalid":
      return (
        <div className="flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-red-950">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-red-600 text-white shadow-sm">
            <XCircle size={24} />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-red-950 sm:text-xl">
              Código Inválido ou Integridade Comprometida
            </h2>
            <p className="text-xs leading-relaxed text-red-800 sm:text-sm">
              O identificador informado é inválido ou a verificação criptográfica de integridade não
              foi aprovada.
            </p>
          </div>
        </div>
      );
    case "verification_unavailable":
      return (
        <div className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-600 text-white shadow-sm">
            <AlertTriangle size={24} />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-amber-950 sm:text-xl">
              Verificação Temporariamente Indisponível
            </h2>
            <p className="text-xs leading-relaxed text-amber-900 sm:text-sm">
              {result.retryAfterSeconds
                ? `Muitas consultas recentes deste endereço. Aguarde ${result.retryAfterSeconds} segundos e tente novamente.`
                : "Não foi possível completar a validação agora. Tente novamente em instantes."}
            </p>
          </div>
        </div>
      );
    case "not_found":
    default:
      return (
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-slate-900">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-700 text-white shadow-sm">
            <XCircle size={24} />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 sm:text-xl">
              Documento Não Encontrado
            </h2>
            <p className="text-xs leading-relaxed text-slate-600 sm:text-sm">
              Nenhum documento foi localizado para este código ou token de verificação.
            </p>
          </div>
        </div>
      );
  }
}

export function VerificationPortalHeader() {
  return (
    <header className="border-b border-emerald-900/10 bg-[#007A4A] px-4 py-4 text-white shadow-sm">
      <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
            <ShieldCheck size={20} />
          </span>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-100">
              Meu Atestado
            </p>
            <h1 className="text-base font-bold sm:text-lg">
              Portal Independente de Verificação
            </h1>
          </div>
        </div>
        <Link
          to="/validar"
          className="rounded-lg border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20"
        >
          Consultar código
        </Link>
      </div>
    </header>
  );
}

export function VerificationPortalFooter() {
  return (
    <footer className="border-t border-slate-200 bg-white px-4 py-4 text-center text-xs text-slate-500">
      <p>
        Serviço independente de verificação de autenticidade e integridade —{" "}
        <strong className="text-slate-700">Meu Atestado</strong>. Este portal não substitui nem
        representa conselhos profissionais ou órgãos públicos.
      </p>
    </footer>
  );
}

export function VerificationResultView({
  result,
  onNewSearch,
}: {
  result: PublicVerificationResult;
  onNewSearch?: () => void;
}) {
  const [copiedHash, setCopiedHash] = useState(false);
  const doc = result.document;
  const verifiedAtFmt = new Date(result.verifiedAt).toLocaleString("pt-BR");

  async function copiarHash() {
    if (!doc?.integrityHash) return;
    try {
      await navigator.clipboard.writeText(doc.integrityHash);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      /* fallback silencioso */
    }
  }

  return (
    <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl">
      <div className="space-y-6 p-6 sm:p-8">
        <StatusBanner result={result} />

        {doc ? (
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Coluna esquerda: Emissor + Asserções separadas */}
            <div className="space-y-4 lg:col-span-5">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Identificação do Documento
                </p>
                <p className="mt-1 font-mono text-base font-bold text-slate-900">
                  {doc.documentCode}
                </p>
                <div className="mt-3 space-y-2 border-t border-slate-200 pt-3 text-xs">
                  <div>
                    <span className="block text-slate-400">Profissional emissor</span>
                    <strong className="text-slate-800">{doc.medico}</strong>
                  </div>
                  <div>
                    <span className="block text-slate-400">Registro profissional</span>
                    <strong className="text-slate-800">CRM {doc.crm}</strong>
                  </div>
                  {doc.hospital ? (
                    <div>
                      <span className="block text-slate-400">Unidade informada</span>
                      <strong className="text-slate-800">{doc.hospital}</strong>
                    </div>
                  ) : null}
                  <div>
                    <span className="block text-slate-400">Emissão registrada</span>
                    <strong className="text-slate-800">{doc.dataEmissao}</strong>
                  </div>
                  <div>
                    <span className="block text-slate-400">Verificação realizada em</span>
                    <strong className="text-slate-800">{verifiedAtFmt}</strong>
                  </div>
                </div>
              </div>

              <div>
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Camadas Verificadas Independentemente
                </p>
                <ul className="space-y-1.5">
                  <AssertionRow
                    ok={result.assertions.documentExists}
                    label="Documento localizado"
                    detail="Registro presente na base verificável"
                  />
                  <AssertionRow
                    ok={result.assertions.issuerVerified}
                    label="Emissor identificado"
                    detail={doc.medico}
                  />
                  <AssertionRow
                    ok={result.assertions.integrityValid}
                    label="Integridade SHA-256"
                    detail={
                      result.assertions.integrityValid
                        ? "Dados conferem com o digest registrado"
                        : "Divergência detectada no digest"
                    }
                  />
                  <AssertionRow
                    ok={result.assertions.digitalSignatureStatus === "icp_brasil_verified"}
                    label="Assinatura digital certificada"
                    detail={doc.digitalSignatureLabel}
                  />
                  <AssertionRow
                    ok={result.assertions.documentActive}
                    label="Status ativo"
                    detail={
                      result.assertions.documentActive
                        ? "Sem revogação ou expiração registrada"
                        : result.state === "revoked"
                          ? `Revogado em ${doc.revokedAt ? new Date(doc.revokedAt).toLocaleString("pt-BR") : "—"}`
                          : "Inativo / expirado"
                    }
                  />
                </ul>
              </div>
            </div>

            {/* Coluna direita: Resumo minimizado + Hash */}
            <div className="space-y-4 lg:col-span-7">
              <div className="rounded-2xl border border-slate-200 p-5">
                <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                  <FileCheck2 size={18} className="text-[#007A4A]" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Resumo da Consulta (Dados Minimizados LGPD)
                  </h3>
                </div>
                <dl className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      Titular
                    </dt>
                    <dd className="mt-0.5 text-sm font-bold text-slate-800">{doc.paciente}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      CPF (Mascarado)
                    </dt>
                    <dd className="mt-0.5 font-mono text-sm font-bold text-slate-800">
                      {doc.cpfMascarado}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      Localidade
                    </dt>
                    <dd className="mt-0.5 text-sm font-semibold text-slate-700">{doc.cidade}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      Data do atendimento
                    </dt>
                    <dd className="mt-0.5 text-sm font-semibold text-slate-700">
                      {doc.dataAtendimento}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      Período registrado
                    </dt>
                    <dd className="mt-0.5 text-sm font-semibold text-slate-700">
                      {doc.periodoAfastamento}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 rounded-xl bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
                  Por proteção à privacidade médica (LGPD), informações clínicas detalhadas como CID
                  e descrição de doença não são exibidas na consulta pública online.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Hash SHA-256 de Integridade
                  </span>
                  <button
                    type="button"
                    onClick={() => void copiarHash()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    {copiedHash ? <Check size={13} /> : <Copy size={13} />}
                    {copiedHash ? "Hash copiado" : "Copiar Hash SHA-256"}
                  </button>
                </div>
                <code className="mt-2 block break-all rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-[11px] text-slate-700">
                  {doc.integrityHash}
                </code>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs leading-relaxed text-slate-600">
                <strong className="text-slate-800">Transparência da Verificação:</strong> Esta
                consulta confirma a existência, integridade e status ativo do registro diretamente no
                servidor do <strong>Meu Atestado</strong>. Este portal realiza validação própria de
                autenticidade e <strong>não afirma certificação ICP-Brasil</strong> salvo quando
                uma assinatura qualificada independente estiver explicitamente verificada acima.
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
            Verificação consultada em <strong>{verifiedAtFmt}</strong>. Confira o código digitado ou
            leia novamente o QR Code impresso no documento.
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          {onNewSearch ? (
            <button
              type="button"
              onClick={onNewSearch}
              className="rounded-xl bg-[#007A4A] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#00613b]"
            >
              Nova consulta
            </button>
          ) : (
            <Link
              to="/validar"
              className="rounded-xl bg-[#007A4A] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#00613b]"
            >
              Consultar outro código
            </Link>
          )}
          <span className="text-xs text-slate-400">Verificado em {verifiedAtFmt}</span>
        </div>
      </div>
    </div>
  );
}
