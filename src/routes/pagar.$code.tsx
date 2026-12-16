import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { DoctorMascot } from "@/components/DoctorMascot";
import {
  consultarStatusLinkPagamento,
  gerarPixDoLink,
  obterLinkPagamentoPublico,
} from "@/lib/link-pagamento.functions";
import type { PublicPixLink } from "@/lib/link-pagamento-store";
import { linkWhatsAppComprovante, PIX_PAGAMENTO } from "@/lib/pagamento-pix";
import { formatarPreco, labelDias } from "@/lib/precos-atestado";

export const Route = createFileRoute("/pagar/$code")({
  loader: ({ params }) => obterLinkPagamentoPublico({ data: { code: params.code } }),
  head: () => ({
    meta: [
      { title: "Pagar com Pix | Meu Atestado" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: PagarPixPage,
});

function copyWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => execCommandCopy(text));
  }
  return Promise.resolve(execCommandCopy(text));
}

function execCommandCopy(text: string): boolean {
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function PagarPixPage() {
  const loaderData = Route.useLoaderData();
  const [link, setLink] = useState<PublicPixLink | null>(
    loaderData.success ? loaderData.link : null,
  );
  const [loadingPix, setLoadingPix] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [erro, setErro] = useState("");

  useEffect(() => {
    setLink(loaderData.success ? loaderData.link : null);
    setErro("");
  }, [loaderData]);

  const verificarStatus = useCallback(
    async (manual = false) => {
      if (!link || link.paymentStatus === "paid") return;
      if (manual) setCheckingStatus(true);
      try {
        const res = await consultarStatusLinkPagamento({ data: { code: link.code } });
        if (res.success) {
          setLink(res.link);
        } else if (manual) {
          setErro(res.message);
        }
      } catch {
        if (manual) setErro("Não foi possível verificar o pagamento agora.");
      } finally {
        if (manual) setCheckingStatus(false);
      }
    },
    [link],
  );

  useEffect(() => {
    if (!link || link.paymentStatus === "paid" || !link.emv) return;
    const timer = window.setInterval(() => {
      void verificarStatus(false);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [link, verificarStatus]);

  async function handleGerarPix() {
    if (!link || loadingPix) return;
    setErro("");
    setLoadingPix(true);
    try {
      const res = await gerarPixDoLink({ data: { code: link.code } });
      if (res.success) {
        setLink(res.link);
      } else {
        setErro(res.message);
      }
    } catch {
      setErro("Não foi possível gerar o Pix. Tente novamente em instantes.");
    } finally {
      setLoadingPix(false);
    }
  }

  async function handleCopiarPix() {
    if (!link?.emv) return;
    const ok = await copyWithFallback(link.emv);
    if (ok) {
      setCopiado(true);
      window.setTimeout(() => setCopiado(false), 2500);
    } else {
      setErro("Não foi possível copiar automaticamente. Selecione o código Pix e copie.");
    }
  }

  if (!link) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[radial-gradient(circle_at_top,#e8f7ef_0%,#f7fbf9_48%,#ffffff_100%)] px-4 py-8">
        <section className="w-full max-w-md rounded-3xl border border-emerald-100 bg-white p-6 text-center shadow-[0_24px_60px_-24px_rgba(0,122,74,0.22)] sm:p-7">
          <div className="mx-auto inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#007A4A]">
            <ShieldCheck size={14} />
            Meu Atestado
          </div>
          <div className="mt-4 flex justify-center">
            <DoctorMascot expression="thinking" sticker="thinking" className="h-24 w-20" />
          </div>
          <h1 className="mt-3 text-xl font-bold text-slate-900">Link de pagamento indisponível</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            {loaderData.success ? "Este link não está mais disponível." : loaderData.message}
          </p>
          <div className="mt-5">
            <Link
              to="/solicitar-atestado"
              className="inline-flex w-full items-center justify-center rounded-xl bg-[#00995D] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#007A4A]"
            >
              Solicitar atendimento
            </Link>
          </div>
        </section>
      </main>
    );
  }

  const primeiroNome = link.name.trim().split(/\s+/)[0] || "Cliente";
  const isPaid = link.paymentStatus === "paid";
  const hasPix = Boolean(link.emv) && !isPaid;

  const mascotProps = isPaid
    ? { expression: "success" as const, sticker: "success" as const }
    : hasPix
      ? { expression: "working" as const, sticker: "consulting" as const }
      : { expression: "welcome" as const, sticker: "pointing" as const };

  const headerCopy = isPaid
    ? {
        title: "Pagamento confirmado!",
        subtitle:
          "Recebemos seu Pix com sucesso. Nossa equipe já foi notificada para continuar seu atendimento.",
      }
    : hasPix
      ? {
          title: "Pix pronto para pagar",
          subtitle: "Escaneie o QR Code ou copie o código Pix abaixo no app do seu banco.",
        }
      : {
          title: "Pagar com Pix",
          subtitle: `Olá, ${primeiroNome}! Gere seu Pix oficial abaixo. Assim que pagar, a confirmação é automática.`,
        };

  const whatsappConfirmHref = linkWhatsAppComprovante(
    [
      "Olá! Acabei de realizar o pagamento do meu atendimento.",
      "",
      `Nome: ${link.name}`,
      `Valor: ${formatarPreco(link.amount)}`,
      `Período: ${labelDias(link.days)}`,
      `Código do link: ${link.code}`,
    ].join("\n"),
  );

  return (
    <main className="flex min-h-screen items-center justify-center bg-[radial-gradient(circle_at_top,#e8f7ef_0%,#f7fbf9_48%,#ffffff_100%)] px-4 py-8 sm:py-12">
      <section className="w-full max-w-md rounded-3xl border border-emerald-100/90 bg-white p-6 shadow-[0_24px_60px_-24px_rgba(0,122,74,0.22)] sm:p-7">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#007A4A]">
            <ShieldCheck size={14} />
            Meu Atestado · Pix Seguro
          </span>
          <span className="text-[11px] font-medium text-slate-400">#{link.code}</span>
        </div>

        <div className="mt-4 flex items-center gap-3.5 rounded-2xl border border-emerald-100 bg-gradient-to-br from-[#F4FBF7] to-white p-3.5">
          <DoctorMascot
            expression={mascotProps.expression}
            sticker={mascotProps.sticker}
            className="h-24 w-20 shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
              {headerCopy.title}
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{headerCopy.subtitle}</p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-[#C7EBD9] bg-[#F0FAF5] px-4 py-4 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[#007A4A]">
            Valor a pagar
          </p>
          <p className="mt-1 text-3xl font-extrabold tracking-tight text-[#007A4A]">
            {formatarPreco(link.amount)}
          </p>
          <p className="mt-1 text-xs font-medium text-slate-600">
            {link.name} · Atestado: {labelDias(link.days)}
          </p>
        </div>

        {erro ? (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
          >
            {erro}
          </p>
        ) : null}

        {isPaid ? (
          <div className="mt-4 space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#00995D] text-white">
              <CheckCircle2 size={24} />
            </div>
            <div>
              <p className="text-sm font-bold text-emerald-950">Pagamento aprovado</p>
              <p className="mt-1 text-xs leading-relaxed text-emerald-800">
                {formatarPreco(link.amount)} confirmado para {labelDias(link.days)}. Toque abaixo
                para avisar nossa equipe no WhatsApp.
              </p>
            </div>
            <a
              href={whatsappConfirmHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#00995D] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#007A4A]"
            >
              <MessageCircle size={18} />
              Confirmar no WhatsApp
            </a>
          </div>
        ) : !hasPix ? (
          <div className="mt-4">
            <button
              type="button"
              disabled={loadingPix}
              onClick={() => void handleGerarPix()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#00995D] px-4 py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#007A4A] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loadingPix ? (
                <>
                  <Loader2 size={17} className="animate-spin" />
                  Gerando pagamento Pix…
                </>
              ) : (
                "Gerar pagamento Pix"
              )}
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3.5">
            {link.qrImage ? (
              <div className="flex justify-center rounded-2xl border border-slate-200 bg-white p-4">
                <img
                  src={
                    link.qrImage.startsWith("data:") || link.qrImage.startsWith("http")
                      ? link.qrImage
                      : `data:image/png;base64,${link.qrImage}`
                  }
                  alt="QR Code Pix"
                  className="h-52 w-52 object-contain"
                />
              </div>
            ) : null}

            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Pix Copia e Cola
              </p>
              <p className="mt-1.5 break-all rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-[11px] leading-relaxed text-slate-700">
                {link.emv}
              </p>
              <button
                type="button"
                onClick={() => void handleCopiarPix()}
                className="mt-2.5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#00995D] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#007A4A]"
              >
                {copiado ? <Check size={16} /> : <Copy size={16} />}
                {copiado ? "Código Pix copiado!" : "Copiar código Pix"}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-100 bg-emerald-50/50 px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-900">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#00995D]" aria-hidden />
                Aguardando confirmação automática…
              </div>
              <button
                type="button"
                disabled={checkingStatus}
                onClick={() => void verificarStatus(true)}
                className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#007A4A] hover:underline disabled:opacity-50"
              >
                <RefreshCw size={12} className={checkingStatus ? "animate-spin" : ""} />
                Verificar agora
              </button>
            </div>
          </div>
        )}

        <div className="mt-4 rounded-2xl border border-amber-200/80 bg-[#FFF8EB] p-4 text-left">
          <p className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
            <AlertTriangle size={15} className="shrink-0 text-amber-600" />
            Aviso Importante sobre o PIX
          </p>
          <p className="mt-1.5 text-[11px] leading-relaxed text-amber-900/90">
            Alguns clientes podem visualizar um aviso de segurança ao realizar o pagamento via PIX.
            Esse alerta é apenas uma medida preventiva adotada por algumas instituições financeiras
            e não impede que a transação seja concluída com segurança.
          </p>
          <p className="mt-1.5 text-[11px] leading-relaxed text-amber-900/90">
            Caso apareça o aviso, basta revisar as informações e prosseguir com o pagamento
            normalmente. Em caso de dúvidas, nossa equipe de suporte está à disposição.
          </p>
        </div>

        <div className="mt-4 flex flex-col items-center gap-1.5 border-t border-slate-100 pt-3.5 text-center">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <Lock size={12} className="text-[#00995D]" />
            Ambiente criptografado · Pix instantâneo · Suporte Meu Atestado
          </p>
          <a
            href={whatsappConfirmHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-semibold text-[#007A4A] hover:underline"
          >
            Dúvidas? WhatsApp {PIX_PAGAMENTO.whatsappDisplay}
          </a>
        </div>
      </section>
    </main>
  );
}
