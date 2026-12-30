import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  BadgeCheck,
  Clock3,
  FileCheck2,
  QrCode,
  ShieldCheck,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  MapPin,
  Minus,
  MessageCircle,
  Plus,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { gerarPreview } from "@/lib/atestado.functions";
import { adminRegistrarAcesso } from "@/lib/admin.functions";
import { buscarClinicas, type Clinica } from "@/lib/clinicas.functions";
import { MOTIVOS_SAUDE } from "@/lib/cid-categorias";
import { getHospitalById, HOSPITALS, isHospitalUnimed } from "@/lib/hospitais";
import {
  cpfValido,
  dataBrParaIso,
  emailValido,
  isoParaDataBr,
  mascaraCep,
  mascaraCpf,
  mascaraDataNasc,
  mascaraTelefone,
  TOTAL_ETAPAS,
  UFS,
  addDiasIso,
  diasEntreDatasIso,
} from "@/lib/funnel-utils";
import {
  linkWhatsAppComprovante,
  montarMensagemWhatsAppComprovante,
  PIX_PAGAMENTO,
} from "@/lib/pagamento-pix";
import {
  criarPagamentoPix,
  consultarPagamentoPix,
  baixarPdfAposPagamento,
} from "@/lib/pagamento.functions";
import { carregarUtms, capturarUtmsDaUrl } from "@/lib/utm";
import {
  trackCheckoutEvent,
  trackFunnelEvent,
  trackGoogleLeadConversion,
} from "@/lib/tracking-pixels";
import {
  calcularTotalPedido,
  formatarPreco,
  labelDias,
  ORDER_BUMP_PACOTE3,
  ORDER_BUMP_QR,
  PLANO_MELHOR_CUSTO_DIA,
  PLANOS_DIAS,
  precoPorDias,
} from "@/lib/precos-atestado";
import { pdfDataUrlToPreviewImage } from "@/lib/pdf-preview-image";
import {
  loadFunnelPreviewImage,
  loadFunnelState,
  saveFunnelPreviewImage,
  saveFunnelState,
  type FunnelFormData,
} from "@/lib/funnel-persist";
import { aplicarConviteNoForm, decodificarConvite } from "@/lib/funnel-invite";
import {
  getAnalyticsAttribution,
  getAnalyticsSessionId,
  useAnalyticsConsent,
} from "@/lib/analytics-consent";
import {
  DoctorMascot,
  type DoctorMascotExpression,
  type DoctorMascotSticker,
} from "@/components/DoctorMascot";

const TIPO_ATESTADO_PADRAO = "Atestado para Trabalho";
const FUNNEL_STEP_HISTORY_KEY = "__meuAtestadoStep";
const URL_OFERTA_PUBLICA = "https://www.meuatestado.co/solicitar-atestado";
const TITULO_OFERTA_PUBLICA = "Atestado Médico Online com Avaliação Médica | Meu Atestado";
const DESCRICAO_OFERTA_PUBLICA =
  "Solicite atendimento médico online para avaliação individual. A emissão do atestado depende da análise do profissional e não é garantida.";

export const Route = createFileRoute("/solicitar-atestado/")({
  validateSearch: (search: Record<string, unknown>): { i?: string; stage?: number } => {
    const raw = search.i;
    const rawStage = Number(search.stage);
    return {
      ...(typeof raw === "string" && raw.trim() ? { i: raw.trim() } : {}),
      ...(Number.isInteger(rawStage) && rawStage >= 1 && rawStage <= TOTAL_ETAPAS
        ? { stage: rawStage }
        : {}),
    };
  },
  head: () => {
    const paginaOferta = true;

    return {
      meta: [
        { title: paginaOferta ? TITULO_OFERTA_PUBLICA : "Solicitar Atestado — Meu Atestado" },
        {
          name: "description",
          content: paginaOferta
            ? DESCRICAO_OFERTA_PUBLICA
            : "Continue sua solicitação de atendimento médico online.",
        },
        { name: "robots", content: paginaOferta ? "index, follow" : "noindex, nofollow" },
        ...(paginaOferta
          ? [
              { property: "og:title", content: TITULO_OFERTA_PUBLICA },
              { property: "og:description", content: DESCRICAO_OFERTA_PUBLICA },
              { property: "og:type", content: "website" },
              { property: "og:url", content: URL_OFERTA_PUBLICA },
              { property: "og:site_name", content: "Meu Atestado" },
              { property: "og:locale", content: "pt_BR" },
              { name: "twitter:card", content: "summary" },
            ]
          : []),
      ],
      links: paginaOferta ? [{ rel: "canonical", href: URL_OFERTA_PUBLICA }] : [],
    };
  },
  component: Page,
});

type FormData = FunnelFormData;

const FORM_INICIAL: FormData = {
  hospitalId: "",
  tipoAtestado: TIPO_ATESTADO_PADRAO,
  cid: "",
  doenca: "",
  dataInicio: hojeIsoLocal(),
  dataFim: hojeIsoLocal(),
  horaChegada: "",
  diasAfastamento: 0,
  cpf: "",
  nome: "",
  dataNascimento: "",
  email: "",
  telefone: "",
  cep: "",
  uf: "",
  cidade: "",
  rua: "",
  numero: "",
  bairro: "",
  complemento: "",
  orderBumpQr: false,
  orderBumpPacote3: false,
  aceitaTermos: false,
  aceitaCienteMedico: true,
};

function hojeIsoLocal() {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}

function validFunnelStep(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= TOTAL_ETAPAS
  );
}

function updateFunnelHistoryStep(step: number, replace = false) {
  const currentState =
    window.history.state && typeof window.history.state === "object" ? window.history.state : {};
  const method = replace ? "replaceState" : "pushState";
  window.history[method](
    { ...currentState, [FUNNEL_STEP_HISTORY_KEY]: step },
    "",
    `${window.location.pathname}${window.location.search}`,
  );
}

function staggerDelay(index: number, base = 0.05, step = 0.04) {
  return { animationDelay: `${base + index * step}s` };
}

function isoDateIsValid(iso: string) {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const [, yearText, monthText, dayText] = match;
  const date = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
  return (
    date.getUTCFullYear() === Number(yearText) &&
    date.getUTCMonth() === Number(monthText) - 1 &&
    date.getUTCDate() === Number(dayText)
  );
}

function calcularDataFim(dataInicio: string, dias: number) {
  if (!dataInicio) return "";
  const diasInclusivos = Math.max(1, Math.floor(dias || 1));
  return addDiasIso(dataInicio, diasInclusivos - 1);
}

function DataBrInput({
  id,
  value,
  min,
  onChange,
  readOnly = false,
}: {
  id: string;
  value: string;
  min: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
}) {
  const [displayValue, setDisplayValue] = useState(isoParaDataBr(value));
  const [errorKind, setErrorKind] = useState<"none" | "format" | "past">(() =>
    value && min && value < min ? "past" : "none",
  );
  const syncedValue = useRef(value);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (value && min && value < min) {
      setErrorKind("past");
    } else if (value) {
      setErrorKind("none");
    }
    if (value === syncedValue.current) return;
    syncedValue.current = value;
    setDisplayValue(isoParaDataBr(value));
    setErrorKind(value && min && value < min ? "past" : "none");
  }, [value, min]);

  function restoreCaret(raw: string, formatted: string, selectionStart: number | null) {
    if (selectionStart === null || typeof window === "undefined") return;
    const digitsBeforeCaret = raw.slice(0, selectionStart).replace(/\D/g, "").length;
    let seenDigits = 0;
    let nextPos = formatted.length;
    for (let i = 0; i < formatted.length; i++) {
      if (/\d/.test(formatted[i]!)) {
        seenDigits++;
      }
      if (seenDigits >= digitsBeforeCaret) {
        nextPos = i + 1;
        break;
      }
    }
    if (digitsBeforeCaret === 0) nextPos = 0;
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el && document.activeElement === el) {
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  }

  function updateDate(raw: string, selectionStart: number | null) {
    const formatted = mascaraDataNasc(raw);
    setDisplayValue(formatted);
    restoreCaret(raw, formatted, selectionStart);

    const iso = dataBrParaIso(formatted);
    const validFormat = isoDateIsValid(iso);
    const validRange = !min || iso >= min;

    if (!formatted) {
      syncedValue.current = "";
      setErrorKind("none");
      onChange?.("");
      return;
    }

    if (validFormat && validRange) {
      syncedValue.current = iso;
      setErrorKind("none");
      onChange?.(iso);
      return;
    }

    syncedValue.current = "";
    setErrorKind(formatted.length === 10 ? (validFormat ? "past" : "format") : "none");
    onChange?.("");
  }

  function validateOnBlur() {
    if (!displayValue) {
      setErrorKind("none");
      return;
    }
    const iso = dataBrParaIso(displayValue);
    const validFormat = isoDateIsValid(iso);
    const validRange = !min || iso >= min;
    if (!validFormat) {
      setErrorKind("format");
      return;
    }
    if (!validRange) {
      setErrorKind("past");
      return;
    }
    setErrorKind("none");
    syncedValue.current = iso;
    onChange?.(iso);
  }

  const invalid = errorKind !== "none";

  return (
    <>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="DD/MM/AAAA"
        maxLength={10}
        pattern="\d{2}/\d{2}/\d{4}"
        value={displayValue}
        readOnly={readOnly}
        tabIndex={readOnly ? -1 : undefined}
        onChange={
          readOnly
            ? undefined
            : (event) => updateDate(event.target.value, event.target.selectionStart)
        }
        onBlur={readOnly ? undefined : validateOnBlur}
        aria-invalid={invalid}
        aria-readonly={readOnly}
        aria-describedby={`${id}-hint`}
        required
      />
      <p
        id={`${id}-hint`}
        className={invalid ? "funnel-date-hint funnel-date-error" : "funnel-date-hint"}
      >
        {readOnly
          ? "Calculada automaticamente conforme o início e o período selecionado."
          : errorKind === "past"
            ? "Escolha uma data a partir de hoje."
            : errorKind === "format"
              ? "Informe uma data válida no formato DD/MM/AAAA."
              : "Formato: dia/mês/ano."}
      </p>
    </>
  );
}

const GERACAO_ETAPAS = [
  { titulo: "Validação dos dados", subtitulo: "Validando as informações do atendimento" },
  { titulo: "Verificação do CPF", subtitulo: "Conferindo identificação do paciente" },
  { titulo: "Consulta à unidade", subtitulo: "Confirmando dados da unidade selecionada" },
  { titulo: "Registro no sistema", subtitulo: "Registrando solicitação no sistema" },
  { titulo: "Assinatura digital", subtitulo: "Aplicando assinatura digital" },
  { titulo: "Geração da prévia", subtitulo: "Finalizando a prévia do seu documento" },
] as const;

function GeracaoProgressoOverlay({
  progresso,
  etapaAtiva,
}: {
  progresso: number;
  etapaAtiva: number;
}) {
  const clamped = Math.min(100, Math.max(0, progresso));
  const pct = Math.round(clamped);
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);
  const etapaAtual = GERACAO_ETAPAS[Math.min(etapaAtiva, GERACAO_ETAPAS.length - 1)]!;

  return (
    <div className="funnel-overlay" role="status" aria-live="polite" aria-busy="true">
      <div className="funnel-emit-card">
        <div className="funnel-emit-hero" aria-hidden="true" />
        <div className="funnel-emit-body">
          <div className="funnel-emit-ring-wrap">
            <svg className="funnel-emit-ring" viewBox="0 0 100 100">
              <circle className="funnel-emit-ring-bg" cx="50" cy="50" r={radius} />
              <circle
                className="funnel-emit-ring-fg"
                cx="50"
                cy="50"
                r={radius}
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <div className="funnel-emit-pct">
              <strong>{pct}</strong>
              <span>%</span>
            </div>
          </div>

          <h2 className="funnel-emit-title">Emitindo seu atestado</h2>
          <p className="funnel-emit-subtitle">{etapaAtual.subtitulo}</p>

          <ul className="funnel-emit-list">
            {GERACAO_ETAPAS.map((item, idx) => {
              const concluido = idx < etapaAtiva || pct >= 100;
              const ativo = !concluido && idx === etapaAtiva;
              return (
                <li
                  key={item.titulo}
                  className={`funnel-emit-row ${
                    concluido
                      ? "funnel-emit-row-done"
                      : ativo
                        ? "funnel-emit-row-active"
                        : "funnel-emit-row-pending"
                  }`}
                >
                  <span className="funnel-emit-status-icon" aria-hidden="true">
                    {concluido ? (
                      <Check size={13} strokeWidth={3} />
                    ) : ativo ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <span className="funnel-emit-dot" />
                    )}
                  </span>
                  <span className="funnel-emit-label">{item.titulo}</span>
                  <span className="funnel-emit-badge">
                    {concluido ? "Concluído" : ativo ? "Em andamento" : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

function promiseWithTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string) {
  let timeoutId: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
  });
}

function Page() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [form, setForm] = useState<FormData>(FORM_INICIAL);
  const analyticsConsent = useAnalyticsConsent();
  const [persistReady, setPersistReady] = useState(false);
  const [resumeStep, setResumeStep] = useState<number | null>(null);
  const [clinicas, setClinicas] = useState<Clinica[]>([]);
  const [selecionada, setSelecionada] = useState<Clinica | null>(null);
  const [clinicasConsultadas, setClinicasConsultadas] = useState(false);
  const [clinicasMensagem, setClinicasMensagem] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [gerandoFase, setGerandoFase] = useState(0);
  const [gerandoProgresso, setGerandoProgresso] = useState(0);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [cpfStatus, setCpfStatus] = useState<"idle" | "ok" | "invalid">("idle");
  const [cepStatus, setCepStatus] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [notificacao, setNotificacao] = useState<{ id: number; mensagem: string } | null>(null);
  const [pixCopiado, setPixCopiado] = useState(false);
  const [pixLoading, setPixLoading] = useState(false);
  const [pixOrderId, setPixOrderId] = useState<string | null>(null);
  const [pixEmv, setPixEmv] = useState<string | null>(null);
  const [pixQrImage, setPixQrImage] = useState<string | null>(null);
  const [pixStatus, setPixStatus] = useState<"idle" | "pending" | "paid">("idle");
  const [solicitacaoId, setSolicitacaoId] = useState<string | null>(null);
  const [conviteSlug, setConviteSlug] = useState<string | null>(null);
  const [pdfBaixando, setPdfBaixando] = useState(false);
  const bootstrapFeito = useRef(false);
  const pixPaidFired = useRef(false);
  const notificationId = useRef(0);
  const abandonmentReported = useRef(false);
  const gerandoConcluidoRef = useRef<{ startedAt: number; startPct: number } | null>(null);
  const gerandoProgressoAtualRef = useRef(0);
  useEffect(() => {
    if (analyticsConsent !== "granted") return;
    const sessionId = getAnalyticsSessionId();
    if (!sessionId) return;
    void adminRegistrarAcesso({
      data: {
        step,
        sessionId,
        ...getAnalyticsAttribution(),
      },
    }).catch(() => {});
  }, [step, analyticsConsent]);

  const precoBase = precoPorDias(form.diasAfastamento || 1);
  const totalPedido = calcularTotalPedido(form.diasAfastamento, {
    orderBumpQr: form.orderBumpQr,
    orderBumpPacote3: form.orderBumpPacote3,
  });
  const hospital = getHospitalById(form.hospitalId);
  const hospitalUnimed = isHospitalUnimed(form.hospitalId);
  const temaFunil = hospital?.tema ?? "green";
  const logoFunil = hospital?.logoPath;
  const logoAlt = hospital?.name ?? "Atestado";

  const upd = <K extends keyof FormData>(k: K, v: FormData[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  function notificar(mensagem: string) {
    const id = ++notificationId.current;
    setNotificacao({ id, mensagem });
    window.setTimeout(() => {
      setNotificacao((atual) => (atual?.id === id ? null : atual));
    }, 3200);
  }

  function dataNascimentoValida(value: string) {
    const iso = dataBrParaIso(value);
    if (!iso || iso > hojeIsoLocal()) return false;
    const date = new Date(`${iso}T12:00:00`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso;
  }

  function onDataUnicaChange(val: string) {
    setForm((f) => ({ ...f, dataInicio: val, dataFim: val }));
  }

  function onDataInicioChange(val: string) {
    if (!val) {
      setForm((f) => ({ ...f, dataInicio: "", dataFim: "" }));
      return;
    }
    setForm((f) => {
      return { ...f, dataInicio: val, dataFim: calcularDataFim(val, f.diasAfastamento) };
    });
  }

  function onDiasPersonalizadosChange(value: string) {
    if (!value) {
      setForm((f) => ({
        ...f,
        diasAfastamento: 0,
        dataFim: calcularDataFim(f.dataInicio, 1),
      }));
      return;
    }
    const dias = Number(value);
    if (Number.isInteger(dias)) {
      const diasLimitados = Math.max(1, Math.min(365, dias));
      setForm((f) => ({
        ...f,
        diasAfastamento: diasLimitados,
        dataFim: calcularDataFim(f.dataInicio, diasLimitados),
      }));
    }
  }

  function ajustarDiasPersonalizados(delta: number) {
    setForm((f) => {
      const diasAfastamento = Math.max(1, Math.min(365, (f.diasAfastamento || 1) + delta));
      return {
        ...f,
        diasAfastamento,
        dataFim: calcularDataFim(f.dataInicio, diasAfastamento),
      };
    });
  }

  function onDiasSelect(dias: number) {
    setForm((f) => ({
      ...f,
      diasAfastamento: dias,
      dataFim: calcularDataFim(f.dataInicio, dias),
    }));
    notificar(`Período solicitado: ${labelDias(dias)}.`);
  }

  const goToStep = useCallback(
    (n: number) => {
      const next = Math.min(TOTAL_ETAPAS, Math.max(1, n));
      if (next === step) return;
      if (next > step) trackFunnelEvent("funnel_step_completed", step);
      updateFunnelHistoryStep(next, next < step);
      setStep(next);
    },
    [step],
  );

  useEffect(() => {
    const historyState =
      window.history.state && typeof window.history.state === "object" ? window.history.state : {};
    const historyStep = historyState[FUNNEL_STEP_HISTORY_KEY];
    if (validFunnelStep(historyStep)) {
      setStep(historyStep);
    } else {
      updateFunnelHistoryStep(1, true);
    }

    const handlePopState = (event: PopStateEvent) => {
      const previousStep = event.state?.[FUNNEL_STEP_HISTORY_KEY];
      setStep(validFunnelStep(previousStep) ? previousStep : 1);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (bootstrapFeito.current) return;
    bootstrapFeito.current = true;

    const convite = decodificarConvite(search.i);
    const saved = loadFunnelState();

    if (convite) {
      // Link personalizado do admin: sobrescreve rascunho anterior
      const base = {
        ...FORM_INICIAL,
        tipoAtestado: TIPO_ATESTADO_PADRAO,
        aceitaCienteMedico: true,
      };
      const next = aplicarConviteNoForm(base, convite);
      setForm(next);
      const inviteStep = validFunnelStep(search.stage) ? search.stage : 1;
      setStep(inviteStep);
      updateFunnelHistoryStep(inviteStep, true);
      setClinicas([]);
      setSelecionada(null);
      setClinicasConsultadas(false);
      setSolicitacaoId(null);
      setConviteSlug(convite.conviteSlug ?? null);
      setPixOrderId(null);
      setPixStatus("idle");
      navigate({
        to: "/solicitar-atestado",
        search: {},
        replace: true,
      });
    } else if (saved) {
      const hoje = hojeIsoLocal();
      const dataInicioAjustada =
        saved.form.dataInicio && saved.form.dataInicio >= hoje ? saved.form.dataInicio : hoje;
      const diasAjustados = saved.form.diasAfastamento || 0;
      setForm({
        ...FORM_INICIAL,
        ...saved.form,
        dataInicio: dataInicioAjustada,
        dataFim: calcularDataFim(dataInicioAjustada, diasAjustados || 1),
        tipoAtestado: TIPO_ATESTADO_PADRAO,
        aceitaCienteMedico: true,
      });
      setClinicas(saved.clinicas);
      setSelecionada(saved.selecionada);
      setClinicasConsultadas(saved.clinicas.length > 0 || !!saved.selecionada);
      if (saved.solicitacaoId) setSolicitacaoId(saved.solicitacaoId);
      if (saved.conviteSlug) setConviteSlug(saved.conviteSlug);
      if (saved.pixOrderId) {
        setPixOrderId(saved.pixOrderId);
        setPixStatus("pending");
      }
      if (saved.currentStep && saved.currentStep >= 2 && saved.currentStep <= 8) {
        setResumeStep(saved.currentStep);
      }
    }
    if (!convite && validFunnelStep(search.stage)) {
      setStep(search.stage);
      updateFunnelHistoryStep(search.stage, true);
      navigate({
        to: "/solicitar-atestado",
        search: {},
        replace: true,
      });
    }

    const img = loadFunnelPreviewImage();
    if (img && !convite) setPreviewImage(img);
    setPersistReady(true);
  }, [search.i, search.stage, navigate]);

  useEffect(() => {
    if (!persistReady) return;
    saveFunnelState({
      form,
      selecionada,
      clinicas,
      currentStep: step === 1 && resumeStep ? resumeStep : step,
      solicitacaoId,
      pixOrderId,
      conviteSlug,
    });
  }, [
    form,
    selecionada,
    clinicas,
    persistReady,
    resumeStep,
    step,
    solicitacaoId,
    pixOrderId,
    conviteSlug,
  ]);

  useEffect(() => {
    if (!persistReady || !previewImage) return;
    saveFunnelPreviewImage(previewImage);
  }, [previewImage, persistReady]);

  useEffect(() => {
    abandonmentReported.current = false;
    const reportAbandonment = () => {
      if (step > 1 && step < TOTAL_ETAPAS && !abandonmentReported.current) {
        abandonmentReported.current = true;
        trackFunnelEvent("funnel_abandoned", step);
      }
    };
    window.addEventListener("pagehide", reportAbandonment);
    return () => window.removeEventListener("pagehide", reportAbandonment);
  }, [step]);

  useEffect(() => {
    const digits = form.cpf.replace(/\D/g, "");
    if (digits.length < 11) {
      setCpfStatus("idle");
      return;
    }
    const localOk = cpfValido(form.cpf);
    if (!localOk) {
      setCpfStatus("invalid");
      return;
    }
    setCpfStatus("ok");
    const ctrl = new AbortController();
    void fetch("/api/v1/cpf/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cpf: digits }),
      signal: ctrl.signal,
    })
      .then(async (res) => {
        if (res.status === 422) {
          setCpfStatus("invalid");
        }
      })
      .catch(() => {
        /* fallback mantém validação local matemática */
      });
    return () => ctrl.abort();
  }, [form.cpf]);

  function onCpfChange(value: string) {
    upd("cpf", mascaraCpf(value));
  }

  async function preencherCep(cep: string) {
    const masked = mascaraCep(cep);
    upd("cep", masked);
    const digits = masked.replace(/\D/g, "");
    if (digits.length !== 8) {
      setCepStatus("idle");
      return;
    }
    setCepStatus("loading");
    try {
      const r = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      if (!r.ok) throw new Error("Falha ao consultar o CEP.");
      const j = await r.json();
      if (j.erro) {
        setCepStatus("error");
        return;
      }
      setForm((f) => ({
        ...f,
        rua: j.logradouro || f.rua,
        bairro: j.bairro || f.bairro,
        cidade: j.localidade || f.cidade,
        uf: j.uf || f.uf,
      }));
      setCepStatus("ok");
      notificar("CEP localizado. Confira os dados do endereço.");
    } catch {
      setCepStatus("error");
    }
  }

  useEffect(() => {
    if (!gerando) return;
    let rafId = 0;
    const start = performance.now();
    const NATURAL_MS = 1400;
    let ultimoPct = 0;
    let ultimaEtapa = -1;

    const calcularProgressoNatural = (elapsed: number) => {
      if (elapsed <= NATURAL_MS) {
        const t = Math.min(1, Math.max(0, elapsed / NATURAL_MS));
        const eased = 1 - Math.pow(1 - t, 1.85);
        const microCadence = Math.sin(t * Math.PI * 6) * 0.75 * (1 - t);
        return Math.min(95, Math.max(1.5, eased * 95 + microCadence));
      }
      const extra = elapsed - NATURAL_MS;
      return 95 + 4 * (1 - Math.exp(-extra / 3200));
    };

    const tick = (now: number) => {
      const fin = gerandoConcluidoRef.current;
      let nextPct: number;
      let nextEtapa: number;

      if (fin) {
        const finElapsed = Math.max(0, now - fin.startedAt);
        const finT = Math.min(1, finElapsed / 380);
        const finEase = 1 - Math.pow(1 - finT, 2.4);
        nextPct = Math.max(ultimoPct, fin.startPct + (100 - fin.startPct) * finEase);
        nextEtapa = 5;
      } else {
        const elapsed = now - start;
        nextPct = Math.max(ultimoPct, calcularProgressoNatural(elapsed));
        const breakpoints = [16, 33, 52, 70, 86];
        nextEtapa = 0;
        for (const bp of breakpoints) {
          if (nextPct >= bp) nextEtapa += 1;
        }
      }

      gerandoProgressoAtualRef.current = nextPct;
      if (Math.abs(nextPct - ultimoPct) >= 0.12 || nextEtapa !== ultimaEtapa) {
        ultimoPct = nextPct;
        ultimaEtapa = nextEtapa;
        setGerandoProgresso(nextPct);
        setGerandoFase(nextEtapa);
      }

      if (!fin || now - fin.startedAt < 400) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [gerando]);

  async function buscarClinicasProximas(): Promise<Clinica[]> {
    setErro(null);
    setClinicasMensagem("");
    setBuscando(true);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const request = buscarClinicas({
        data: {
          cep: form.cep,
          rua: form.rua,
          numero: form.numero,
          bairro: form.bairro,
          cidade: form.cidade,
          uf: form.uf,
        },
      });
      const r = await Promise.race([
        request,
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error("Tempo limite ao buscar unidades.")),
            6_000,
          );
        }),
      ]);
      setClinicas(r.unidades);
      if (!r.available || !r.unidades.length) {
        setClinicasMensagem("Continuando com atendimento Unimed para sua cidade.");
      }
      return r.unidades;
    } catch {
      setClinicas([]);
      setClinicasMensagem("Continuando com atendimento Unimed para sua cidade.");
      return [];
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      setClinicasConsultadas(true);
      setBuscando(false);
    }
  }

  async function gerarPdf(unidade?: Clinica | null) {
    const nomeFallback = hospitalUnimed
      ? form.cidade.trim()
        ? `Unimed ${form.cidade.trim()}`
        : "Unimed"
      : (hospital?.name ?? "Unidade");
    const enderecoFallback = [form.rua, form.numero].filter(Boolean).join(", ");
    const clinica =
      unidade ??
      selecionada ??
      ({
        nome: nomeFallback,
        endereco: enderecoFallback,
        bairro: form.bairro,
        cidade: form.cidade,
        uf: form.uf,
        cep: form.cep,
        telefone: "",
        placeId: "synthetic",
        rating: 0,
        location: { lat: 0, lng: 0 },
      } satisfies Clinica);

    const animStartedAt = performance.now();
    gerandoConcluidoRef.current = null;
    gerandoProgressoAtualRef.current = 0;
    setPreviewImage(null);
    setGerando(true);
    setGerandoFase(0);
    setGerandoProgresso(0);
    setErro(null);

    try {
      const previewPromise = gerarPreview({
        data: {
          hospitalId: form.hospitalId,
          tipoAtestado: form.tipoAtestado,
          cid: form.cid,
          doenca: form.doenca,
          dataInicio: form.dataInicio,
          dataFim: form.dataFim,
          horaChegada: form.horaChegada,
          horaSaida: "",
          diasAfastamento: form.diasAfastamento,
          nome: form.nome,
          dataNascimento: dataBrParaIso(form.dataNascimento),
          cpf: form.cpf,
          email: form.email,
          telefone: form.telefone,
          rua: form.rua,
          numero: form.numero,
          cepPaciente: form.cep,
          cidadePaciente: form.cidade,
          ufPaciente: form.uf,
          conviteSlug: conviteSlug || undefined,
          unidadeSelecionada: {
            nome: clinica.nome,
            endereco: clinica.endereco,
            bairro: clinica.bairro,
            cidade: clinica.cidade,
            uf: clinica.uf,
            cep: clinica.cep,
            telefone: clinica.telefone,
          },
        },
      });

      const r = await promiseWithTimeout(
        previewPromise,
        25_000,
        "A prévia está demorando mais que o esperado. Verifique sua conexão e tente novamente.",
      );
      setSolicitacaoId(r.solicitacaoId ?? null);
      const img = await pdfDataUrlToPreviewImage(r.pdf);
      const elapsed = performance.now() - animStartedAt;
      const MIN_EMIT_DURATION_MS = 1400;
      if (elapsed < MIN_EMIT_DURATION_MS) {
        await new Promise((resolve) => window.setTimeout(resolve, MIN_EMIT_DURATION_MS - elapsed));
      }
      gerandoConcluidoRef.current = {
        startedAt: performance.now(),
        startPct: Math.max(gerandoProgressoAtualRef.current, 93),
      };
      await new Promise((resolve) => window.setTimeout(resolve, 420));
      setGerandoFase(5);
      setGerandoProgresso(100);
      await new Promise((resolve) => window.setTimeout(resolve, 450));
      setPreviewImage(img);
      notificar("Prévia pronta para revisão.");
      goToStep(8);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao gerar prévia");
    } finally {
      gerandoConcluidoRef.current = null;
      gerandoProgressoAtualRef.current = 0;
      setGerando(false);
      setGerandoFase(0);
      setGerandoProgresso(0);
    }
  }

  async function proximo() {
    setErro(null);
    // 1 introdução → 2 motivo → 3 endereço → 4 dados → 5 período → 6 datas → 7 unidade → 8 prévia
    if (step === 7) {
      if (hospitalUnimed && !clinicasConsultadas) {
        const encontradas = await buscarClinicasProximas();
        if (encontradas.length > 0) {
          return;
        }
        await gerarPdf(null);
        return;
      }
      if (hospitalUnimed && clinicas.length && !selecionada) {
        setErro("Selecione uma unidade acima para continuar.");
        return;
      }
      await gerarPdf(hospitalUnimed ? selecionada : null);
      return;
    }
    if (step === 5) {
      const hoje = hojeIsoLocal();
      setForm((f) => {
        const dataInicio = f.dataInicio && f.dataInicio >= hoje ? f.dataInicio : hoje;
        return {
          ...f,
          dataInicio,
          dataFim: calcularDataFim(dataInicio, f.diasAfastamento || 1),
        };
      });
      goToStep(6);
      return;
    }
    if (step === 6) {
      setForm((f) => ({
        ...f,
        dataFim: calcularDataFim(f.dataInicio, f.diasAfastamento || 1),
      }));
      goToStep(7);
      return;
    }
    if (step === 4) {
      trackGoogleLeadConversion();
      goToStep(5);
      return;
    }
    if (step < TOTAL_ETAPAS) goToStep(step + 1);
  }
  function podeAvancar() {
    switch (step) {
      case 2:
        return !!form.cid && !!form.doenca.trim();
      case 3:
        return (
          form.cep.replace(/\D/g, "").length === 8 &&
          !!form.uf &&
          !!form.cidade.trim() &&
          !!form.rua.trim() &&
          !!form.numero.trim() &&
          !!form.bairro.trim()
        );
      case 4:
        return (
          cpfValido(form.cpf) &&
          !!form.nome.trim() &&
          dataNascimentoValida(form.dataNascimento) &&
          emailValido(form.email) &&
          form.telefone.replace(/\D/g, "").length >= 10
        );
      case 5:
        return form.diasAfastamento > 0;
      case 6:
        if (form.diasAfastamento <= 1) {
          return !!form.dataInicio && form.dataInicio >= hojeIsoLocal() && !!form.horaChegada;
        }
        return (
          !!form.dataInicio &&
          form.dataInicio >= hojeIsoLocal() &&
          !!form.dataFim &&
          !!form.horaChegada &&
          form.dataFim >= form.dataInicio &&
          diasEntreDatasIso(form.dataInicio, form.dataFim) === form.diasAfastamento
        );
      case 7:
        return (
          !!form.hospitalId &&
          (!hospitalUnimed || !clinicas.length || !!selecionada) &&
          !buscando &&
          !gerando
        );
      case 8:
        return !!previewImage;
      case 9:
        return form.aceitaCienteMedico;
      default:
        return false;
    }
  }

  function voltar() {
    setErro(null);
    if (gerando) return;
    if (step > 1) goToStep(step - 1);
  }

  async function copiarChavePix() {
    const texto = pixEmv || "";
    if (!texto) {
      setErro("Gere o Pix antes de copiar o código.");
      return;
    }
    try {
      await navigator.clipboard.writeText(texto);
      setPixCopiado(true);
      setTimeout(() => setPixCopiado(false), 2500);
    } catch {
      setErro("Não foi possível copiar o código Pix. Copie manualmente.");
    }
  }

  async function gerarPix() {
    setErro(null);
    if (!form.aceitaCienteMedico) {
      setErro("Confirme a ciência do atendimento médico para continuar.");
      return;
    }
    if (
      !form.nome.trim() ||
      !form.email.trim() ||
      !form.cpf.replace(/\D/g, "") ||
      !form.telefone.replace(/\D/g, "")
    ) {
      setErro("Preencha nome, e-mail, CPF e telefone antes de pagar.");
      return;
    }
    setPixLoading(true);
    trackFunnelEvent("checkout_started", 9);
    try {
      capturarUtmsDaUrl();
      const tracking = carregarUtms();
      const r = await criarPagamentoPix({
        data: {
          nome: form.nome.trim(),
          email: form.email.trim(),
          telefone: form.telefone,
          cpf: form.cpf,
          diasAfastamento: form.diasAfastamento || 1,
          orderBumpQr: form.orderBumpQr,
          orderBumpPacote3: form.orderBumpPacote3,
          analyticsConsent: analyticsConsent === "granted",
          hospitalId: form.hospitalId || undefined,
          solicitacaoId: solicitacaoId || undefined,
          tracking,
        },
      });
      if (!r.success) {
        setErro(r.message);
        return;
      }
      setPixOrderId(r.orderId);
      setPixEmv(r.emv);
      setPixQrImage(r.qrImage || null);
      setPixStatus("pending");
      notificar("Instruções Pix criadas. A confirmação virá do provedor.");
      pixPaidFired.current = false;
      trackCheckoutEvent("InitiateCheckout", {
        value: r.amount,
        currency: "BRL",
        content_name: "Atestado Médico",
        transaction_id: r.orderId,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não foi possível gerar o Pix.";
      setErro(
        /ryzehub|cyberhub|usecyberhub|utmify|gateway/i.test(msg)
          ? "Não foi possível gerar o pagamento. Tente novamente."
          : msg,
      );
    } finally {
      setPixLoading(false);
    }
  }

  // Poll status do Pix
  useEffect(() => {
    if (step !== 9 && step !== 10) return;
    if (!pixOrderId || pixStatus === "paid") return;
    let cancelled = false;
    const tick = async () => {
      try {
        const r = await consultarPagamentoPix({ data: { orderId: pixOrderId } });
        if (cancelled || !r.success) return;
        if (r.status === "paid") {
          setPixStatus("paid");
          trackFunnelEvent("payment_confirmed", 10);
          if (!pixPaidFired.current) {
            pixPaidFired.current = true;
            trackCheckoutEvent("Purchase", {
              value: r.amount,
              currency: "BRL",
              content_name: "Atestado Médico",
              transaction_id: pixOrderId,
            });
          }
          if (step === 9) goToStep(10);
        }
      } catch {
        /* silencioso */
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 3500);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [pixOrderId, pixStatus, step, goToStep]);

  // Reset Pix se mudar bumps/valor depois de gerar
  useEffect(() => {
    if (pixStatus === "idle") return;
    setPixOrderId(null);
    setPixEmv(null);
    setPixQrImage(null);
    setPixStatus("idle");
    pixPaidFired.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando muda o total
  }, [form.orderBumpQr, form.orderBumpPacote3, form.diasAfastamento]);

  function abrirWhatsAppComprovante() {
    const mensagem = montarMensagemWhatsAppComprovante({
      nome: form.nome.trim() || "Cliente",
      valor: formatarPreco(totalPedido),
      doenca: form.doenca || "-",
      dias: labelDias(form.diasAfastamento || 1),
    });
    window.open(linkWhatsAppComprovante(mensagem), "_blank", "noopener,noreferrer");
  }

  async function baixarPdfFinalPago() {
    if (!pixOrderId) {
      setErro("Pedido de pagamento não encontrado.");
      return;
    }
    setPdfBaixando(true);
    setErro(null);
    try {
      const r = await baixarPdfAposPagamento({
        data: { orderId: pixOrderId, cpf: form.cpf },
      });
      if (!r.success) {
        setErro(r.message);
        return;
      }
      const a = document.createElement("a");
      a.href = r.pdf;
      a.download = r.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível baixar o PDF.");
    } finally {
      setPdfBaixando(false);
    }
  }

  const mascotExpression: DoctorMascotExpression = gerando
    ? "working"
    : pixStatus === "paid"
      ? "success"
      : erro
        ? "error"
        : buscando || cepStatus === "loading"
          ? "thinking"
          : step === 2 || step === 6
            ? "listening"
            : step === 3 || step === 5 || step === 8
              ? "explaining"
              : step === 4 || step === 7
                ? "listening"
                : step === 9
                  ? "working"
                  : step === 10
                    ? "thinking"
                    : "welcome";

  const mascotSticker: DoctorMascotSticker =
    pixStatus === "paid"
      ? "success"
      : gerando
        ? "consulting"
        : erro
          ? "thinking"
          : step === 1
            ? "pointing"
            : step === 2 || step === 6
              ? "thinking"
              : step === 3 || step === 7 || step === 9
                ? "consulting"
                : step === 4 || step === 10
                  ? "calm"
                  : step === 5
                    ? "cheering"
                    : "wink";

  const mascotMessage = gerando
    ? "Estamos preparando sua solicitação..."
    : pixStatus === "paid"
      ? "Tudo certo! O pagamento foi confirmado."
      : erro
        ? "Vamos revisar isso juntos."
        : cepStatus === "loading"
          ? "Localizando seu endereço pelo CEP..."
          : buscando
            ? "Encontrando uma unidade próxima..."
            : step === 2
              ? "Selecione o motivo que melhor representa sua queixa; isso não define um diagnóstico."
              : step === 3
                ? "Vamos registrar o endereço necessário para a solicitação."
                : step === 4
                  ? "Confira seus dados com calma. Eles não aparecem nos eventos de navegação."
                  : step === 5
                    ? "O período escolhido é uma solicitação, não uma decisão clínica."
                    : step === 6
                      ? "Confira a data e o horário que deseja informar."
                      : step === 7
                        ? "Escolha a unidade para a qual quer direcionar sua solicitação."
                        : step === 8
                          ? "Revise a prévia. Ela não substitui a avaliação profissional."
                          : step === 9
                            ? "A confirmação do Pix vem diretamente do provedor."
                            : "Acompanhe o status real do seu pedido.";

  const stageLabels = [
    "Introdução",
    "Motivo do atendimento",
    "Dados complementares",
    "Dados pessoais",
    "Período solicitado",
    "Datas",
    "Hospital e unidade",
    "Revisão",
    "Pagamento",
    "Confirmação",
  ];
  return (
    <div className={`funnel-page funnel-theme-${temaFunil}`}>
      {gerando && <GeracaoProgressoOverlay progresso={gerandoProgresso} etapaAtiva={gerandoFase} />}
      <div className={`funnel-page-inner ${step === 1 ? "funnel-page-landing" : ""}`}>
        <div className="funnel-progress" aria-label={`Etapa ${step} de ${TOTAL_ETAPAS}`}>
          <div className="funnel-progress-meta">
            <span>
              Etapa {step} de {TOTAL_ETAPAS} · {stageLabels[step - 1]}
            </span>
            <strong>{Math.round(((step - 1) / (TOTAL_ETAPAS - 1)) * 100)}%</strong>
          </div>
          <div className="funnel-progress-track">
            <div
              className="funnel-progress-fill"
              style={{ width: `${((step - 1) / (TOTAL_ETAPAS - 1)) * 100}%` }}
            />
          </div>
        </div>
        {logoFunil ? (
          <div className="funnel-logo-wrap">
            <img
              src={logoFunil}
              alt={logoAlt}
              className={`funnel-logo${hospital?.logoQuadrada ? " funnel-logo-quadrada" : ""}`}
              width={hospital?.logoQuadrada ? 120 : 220}
              height={hospital?.logoQuadrada ? 96 : 56}
            />
          </div>
        ) : null}
        <form className="formulario" onSubmit={(e) => e.preventDefault()}>
          <h1 className="sr-only">Solicitar Atestado Médico Online — Atestado Fácil</h1>

          {step > 1 && (
            <aside className="doctor-assistant" aria-live="polite">
              <DoctorMascot
                expression={mascotExpression}
                sticker={mascotSticker}
                className="doctor-assistant-mascot"
              />
              <div className="doctor-assistant-bubble">
                <span>{mascotMessage}</span>
              </div>
            </aside>
          )}

          {erro && (
            <div className="funnel-erro" role="alert">
              {erro}
            </div>
          )}

          {step === 7 && (
            <div className="step animate-fade-up">
              <div className="hospital-wrap">
                <div className="hospital-header">
                  <h2 className="hospital-titulo">Onde você deseja ser atendido?</h2>
                  <p className="hospital-sub">Escolha um hospital ou unidade disponível.</p>
                </div>
                <div className="hospital-grid">
                  {HOSPITALS.map((h, i) => {
                    const selected = form.hospitalId === h.id;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        className={`hospital-card funnel-animate-item ${selected ? "hospital-card-selected" : ""}`}
                        style={staggerDelay(i)}
                        onClick={() => {
                          upd("hospitalId", h.id);
                          setClinicas([]);
                          setSelecionada(null);
                          setClinicasConsultadas(false);
                          setClinicasMensagem("");
                          setErro(null);
                        }}
                      >
                        <div className="hospital-card-logo">
                          <img src={h.logoPath} alt={h.name} />
                        </div>
                        <span className="hospital-card-nome">{h.name}</span>
                      </button>
                    );
                  })}
                </div>
                {hospitalUnimed && form.hospitalId && (buscando || clinicas.length > 0) && (
                  <section className="funnel-units-panel" aria-live="polite">
                    <div className="funnel-units-heading">
                      <MapPin size={18} aria-hidden />
                      <div>
                        <h3>Unidades encontradas</h3>
                        <p>As opções dependem do endereço informado.</p>
                      </div>
                    </div>
                    {buscando ? (
                      <div className="funnel-loading-line" role="status">
                        <Loader2 className="animate-spin" size={18} />
                        Buscando unidades próximas...
                      </div>
                    ) : (
                      <div className="clinica-lista">
                        {clinicas.map((c, i) => (
                          <button
                            key={c.placeId}
                            type="button"
                            className={`clinica-item funnel-animate-item ${selecionada?.placeId === c.placeId ? "clinica-item-selected" : ""}`}
                            style={staggerDelay(i)}
                            onClick={() => {
                              setSelecionada(c);
                              notificar("Unidade selecionada.");
                            }}
                          >
                            <div className="clinica-nome">{c.nome}</div>
                            <div className="clinica-endereco">
                              <span className="clinica-endereco-texto">
                                {c.endereco || c.bairro} — {c.cidade}/{c.uf}
                              </span>
                              {c.rating > 0 && (
                                <span className="clinica-estrelas">★ {c.rating.toFixed(1)}</span>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                )}
                <StepActions
                  onVoltar={voltar}
                  onProximo={proximo}
                  podeAvancar={podeAvancar()}
                  proximoLabel="Preparar prévia"
                />
              </div>
            </div>
          )}

          {step === 1 && (
            <section className="landing-atestado animate-fade-up" aria-labelledby="landing-title">
              <div className="landing-hero-art" aria-hidden="true">
                <div className="landing-art-decorations">
                  <div className="landing-art-orb landing-art-orb-one" />
                  <div className="landing-art-orb landing-art-orb-two" />
                </div>
                <DoctorMascot expression="welcome" className="landing-doctor-mascot" />
                <div className="landing-doc-chip">
                  <FileCheck2 size={20} />
                </div>
                <div className="landing-check-chip">
                  <CheckCircle2 size={23} />
                </div>
                <span className="landing-art-caption">Atendimento médico online</span>
              </div>

              <div className="landing-content">
                <div className="landing-trust-pill">
                  <BadgeCheck size={14} /> Atendimento com avaliação médica
                </div>
                <h2 id="landing-title">
                  Um bom atendimento começa por <span>escutar você.</span>
                </h2>
                <p className="landing-description">
                  Conte o que motivou sua busca. Organize seus dados e encaminhe uma solicitação
                  para avaliação profissional.
                </p>

                <div className="landing-benefits">
                  <div className="landing-benefit">
                    <span>
                      <BadgeCheck size={22} />
                    </span>
                    <strong>Análise individual</strong>
                  </div>
                  <div className="landing-benefit">
                    <span>
                      <FileCheck2 size={22} />
                    </span>
                    <strong>Decisão profissional</strong>
                  </div>
                  <div className="landing-benefit">
                    <span>
                      <QrCode size={22} />
                    </span>
                    <strong>Etapas claras</strong>
                  </div>
                </div>

                <div className="landing-how-title">COMO FUNCIONA</div>
                <div className="landing-how-list">
                  <div className="landing-how-item">
                    <span>1</span>
                    <div>
                      <strong>Explique o motivo</strong>
                      <small>Escolha o assunto que quer relatar.</small>
                    </div>
                  </div>
                  <div className="landing-how-item">
                    <span>2</span>
                    <div>
                      <strong>Revise suas informações</strong>
                      <small>Confira datas, endereço e unidade.</small>
                    </div>
                  </div>
                  <div className="landing-how-item">
                    <span>3</span>
                    <div>
                      <strong>Acompanhe a solicitação</strong>
                      <small>A conduta cabe ao profissional habilitado.</small>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  className="landing-cta"
                  onClick={() => {
                    trackFunnelEvent("funnel_started", 1);
                    notificar("Vamos iniciar sua solicitação.");
                    goToStep(2);
                  }}
                >
                  Iniciar minha solicitação <ArrowRight size={20} />
                </button>
                {resumeStep && (
                  <button
                    type="button"
                    className="landing-resume"
                    onClick={() => goToStep(resumeStep)}
                  >
                    Continuar de onde parei
                  </button>
                )}
                <div className="landing-footnotes">
                  <span>
                    <Clock3 size={14} /> Processo simples
                  </span>
                  <span>
                    <ShieldCheck size={14} /> Dados protegidos
                  </span>
                </div>
                <p className="landing-disclaimer">
                  A avaliação não garante emissão de atestado. A decisão cabe ao profissional de
                  saúde responsável.
                </p>
              </div>
            </section>
          )}

          {step === 2 && (
            <div className="step animate-fade-up">
              <div className="funnel-step-heading">
                <span className="funnel-step-kicker">Para começar</span>
                <h2>Qual é o principal motivo do atendimento?</h2>
                <p className="step-subtitle">
                  Escolha a opção que melhor representa o que deseja relatar.
                </p>
              </div>
              <div className="motivos-wrap">
                <div className="motivos-header">
                  <h3 className="motivos-titulo">Motivo principal</h3>
                  <p className="motivos-sub">
                    Essa informação não substitui a avaliação profissional.
                  </p>
                </div>
                <div className="motivos-grid">
                  {MOTIVOS_SAUDE.map((motivo, i) => {
                    const selected = form.cid === motivo.cid;
                    return (
                      <button
                        key={motivo.id}
                        type="button"
                        aria-pressed={selected}
                        className={`motivo-card funnel-animate-item ${selected ? "motivo-card-selected" : ""}`}
                        style={staggerDelay(i)}
                        onClick={() => {
                          upd("cid", motivo.cid);
                          if (motivo.id === "outro") {
                            if (
                              MOTIVOS_SAUDE.some(
                                (m) => m.id !== "outro" && m.descricao === form.doenca,
                              )
                            ) {
                              upd("doenca", "");
                            }
                            notificar("Descreva o motivo abaixo.");
                          } else {
                            upd("doenca", motivo.descricao);
                            notificar("Motivo principal selecionado.");
                          }
                        }}
                      >
                        <span
                          className={`motivo-card-icon ${selected ? "motivo-card-icon-selected" : ""}`}
                          aria-hidden
                        >
                          <span className="motivo-card-emoji">{motivo.emoji}</span>
                        </span>
                        <span
                          className={`motivo-card-label ${selected ? "motivo-card-label-selected" : ""}`}
                        >
                          {motivo.label}
                        </span>
                        <span
                          className={`motivo-card-check ${selected ? "motivo-card-check-selected" : ""}`}
                          aria-hidden
                        >
                          {selected && <Check size={12} strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {form.cid === "R69" && (
                  <div className="motivo-outro">
                    <label htmlFor="motivo-outro-input" className="motivo-outro-label">
                      Qual motivo deseja relatar?
                    </label>
                    <input
                      id="motivo-outro-input"
                      type="text"
                      maxLength={80}
                      placeholder="Ex: tontura, mal-estar, dor no ouvido..."
                      value={form.doenca}
                      onChange={(e) => upd("doenca", e.target.value)}
                      autoFocus
                    />
                  </div>
                )}
                <p className="funnel-clinical-note">
                  Você pode conversar sobre outros sintomas durante a avaliação. A seleção aqui não
                  define um diagnóstico.
                </p>
              </div>
              <StepActions
                onVoltar={voltar}
                onProximo={proximo}
                podeAvancar={podeAvancar()}
                showVoltar={false}
              />
            </div>
          )}

          {step === 4 && (
            <div className="step step-dados-pessoais">
              <h2>Como podemos identificar você?</h2>
              <p className="step-subtitle">
                Use seus dados para vincular a solicitação. Os campos são tratados nesta etapa do
                atendimento.
              </p>

              <div className="campo-grupo">
                <label htmlFor="form-cpf">CPF</label>
                <div
                  className={`campo-input-wrap ${cpfStatus === "ok" ? "campo-input-wrap-ok" : ""} ${cpfStatus === "invalid" ? "campo-input-wrap-erro" : ""}`}
                >
                  <input
                    id="form-cpf"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={14}
                    value={form.cpf}
                    onChange={(e) => onCpfChange(e.target.value)}
                    placeholder="000.000.000-00"
                    required
                    aria-describedby="cpf-feedback"
                    aria-invalid={cpfStatus === "invalid"}
                  />
                  {cpfStatus === "ok" && (
                    <CheckCircle2 className="campo-input-icone ok" size={18} aria-hidden />
                  )}
                </div>
                <p
                  id="cpf-feedback"
                  className={`cpf-feedback ${cpfStatus === "ok" ? "cpf-feedback-ok" : ""} ${cpfStatus === "invalid" ? "cpf-feedback-erro" : ""}`}
                >
                  {cpfStatus === "ok"
                    ? "Dígitos conferidos localmente. Isso não confirma a titularidade do CPF."
                    : cpfStatus === "invalid"
                      ? "CPF inválido. Confira os números digitados."
                      : "A validação é local; preencha seus dados manualmente."}
                </p>
              </div>

              <div className="campo-grupo">
                <label htmlFor="form-nome">Nome completo</label>
                <div className="campo-input-wrap">
                  <input
                    id="form-nome"
                    type="text"
                    autoComplete="name"
                    value={form.nome}
                    onChange={(e) => upd("nome", e.target.value)}
                    placeholder="Seu nome completo"
                    required
                  />
                </div>
              </div>

              <div className="campo-grupo">
                <label htmlFor="form-data-nasc">Data de nascimento</label>
                <div className="campo-input-wrap">
                  <input
                    id="form-data-nasc"
                    type="text"
                    inputMode="numeric"
                    autoComplete="bday"
                    placeholder="DD/MM/AAAA"
                    maxLength={10}
                    value={form.dataNascimento}
                    onChange={(e) => upd("dataNascimento", mascaraDataNasc(e.target.value))}
                    required
                  />
                </div>
                {form.dataNascimento.length === 10 &&
                  !dataNascimentoValida(form.dataNascimento) && (
                    <p className="funnel-field-error" role="alert">
                      Confira a data de nascimento informada.
                    </p>
                  )}
              </div>

              <div className="campo-grupo">
                <label htmlFor="form-email">E-mail</label>
                <input
                  id="form-email"
                  type="email"
                  autoComplete="email"
                  placeholder="exemplo@gmail.com"
                  value={form.email}
                  onChange={(e) => upd("email", e.target.value)}
                  required
                />
              </div>

              <div className="campo-grupo">
                <label htmlFor="form-telefone">Telefone (com DDD)</label>
                <input
                  id="form-telefone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={15}
                  placeholder="(00) 00000-0000"
                  value={form.telefone}
                  onChange={(e) => upd("telefone", mascaraTelefone(e.target.value))}
                  required
                />
              </div>

              <p className="funnel-privacy-note">
                <ShieldCheck size={16} aria-hidden />
                Dados pessoais não são enviados aos eventos de navegação.
              </p>
              <StepActions onVoltar={voltar} onProximo={proximo} podeAvancar={podeAvancar()} />
            </div>
          )}

          {step === 3 && (
            <div className="step">
              <div className="funnel-address-intro">
                <span className="funnel-address-icon">
                  <MapPin size={20} aria-hidden />
                </span>
                <div>
                  <h2>Qual endereço devemos considerar?</h2>
                  <p className="step-subtitle">
                    Informe o local relacionado à solicitação. O CEP ajuda a preencher os demais
                    campos.
                  </p>
                </div>
              </div>
              <div className="campo-grupo">
                <label htmlFor="form-cep">CEP</label>
                <input
                  id="form-cep"
                  type="text"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  placeholder="00000-000"
                  maxLength={9}
                  value={form.cep}
                  onChange={(e) => void preencherCep(e.target.value)}
                  aria-describedby="cep-feedback"
                  required
                />
                <p
                  id="cep-feedback"
                  className={`hint-text funnel-cep-feedback funnel-cep-${cepStatus}`}
                  aria-live="polite"
                >
                  {cepStatus === "loading"
                    ? "Consultando CEP..."
                    : cepStatus === "ok"
                      ? "Endereço localizado. Confira os campos."
                      : cepStatus === "error"
                        ? "Não foi possível localizar. Você pode preencher os campos manualmente."
                        : "Ao informar o CEP, tentaremos completar o endereço."}
                </p>
              </div>
              <div className="row-uf-cidade">
                <div className="col-uf">
                  <label htmlFor="form-uf">UF:</label>
                  <select
                    id="form-uf"
                    value={form.uf}
                    onChange={(e) => upd("uf", e.target.value)}
                    required
                  >
                    <option value="" disabled>
                      UF
                    </option>
                    {UFS.map((uf) => (
                      <option key={uf} value={uf}>
                        {uf}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-cidade">
                  <label htmlFor="form-cidade">Cidade:</label>
                  <input
                    id="form-cidade"
                    type="text"
                    placeholder="Ex: São João del Rei"
                    value={form.cidade}
                    onChange={(e) => upd("cidade", e.target.value)}
                    required
                  />
                </div>
              </div>
              <label htmlFor="form-rua">Rua/Logradouro:</label>
              <input
                id="form-rua"
                type="text"
                placeholder="Ex: Rua Hermílio Alves"
                value={form.rua}
                onChange={(e) => upd("rua", e.target.value)}
                required
              />
              <label htmlFor="form-numero">Número:</label>
              <input
                id="form-numero"
                type="text"
                placeholder="Ex: 210"
                value={form.numero}
                onChange={(e) => upd("numero", e.target.value)}
                required
              />
              <label htmlFor="form-bairro">Bairro:</label>
              <input
                id="form-bairro"
                type="text"
                placeholder="Ex: Centro"
                value={form.bairro}
                onChange={(e) => upd("bairro", e.target.value)}
                required
              />
              <label htmlFor="form-complemento">Complemento (opcional):</label>
              <input
                id="form-complemento"
                type="text"
                placeholder="Ex: Apto 301, Bloco B"
                value={form.complemento}
                onChange={(e) => upd("complemento", e.target.value)}
              />
              <p className="funnel-privacy-note">
                <ShieldCheck size={16} aria-hidden />O endereço é usado para organizar a solicitação
                e buscar unidades quando necessário.
              </p>
              <StepActions onVoltar={voltar} onProximo={proximo} podeAvancar={podeAvancar()} />
            </div>
          )}

          {step === 5 && (
            <div className="step">
              <h2>Que período você deseja solicitar?</h2>
              <p className="step-subtitle">
                Selecione uma opção para registrar sua preferência de afastamento.
              </p>
              <div className="dias-periodo">
                <div className="dias-opcoes">
                  {PLANOS_DIAS.map((plano, i) => {
                    const sel = form.diasAfastamento === plano.dias;
                    const melhorCustoDia = plano.dias === PLANO_MELHOR_CUSTO_DIA.dias;
                    const badgeText = melhorCustoDia
                      ? "Melhor custo-benefício"
                      : plano.dias === 3
                        ? "Mais solicitada"
                        : null;
                    return (
                      <button
                        key={plano.dias}
                        type="button"
                        className={`dias-opcao funnel-animate-item ${sel ? "dias-opcao-selected" : ""} ${badgeText ? "dias-opcao-destaque" : ""}`}
                        style={staggerDelay(i)}
                        onClick={() => onDiasSelect(plano.dias)}
                      >
                        <span className="dias-opcao-titulo">
                          {labelDias(plano.dias)}
                          {badgeText && (
                            <span
                              className="dias-opcao-badge"
                              aria-label={
                                melhorCustoDia
                                  ? "Melhor custo-benefício entre os planos predefinidos"
                                  : "Mais solicitada"
                              }
                            >
                              {badgeText}
                            </span>
                          )}
                        </span>
                        <span className="dias-opcao-preco">{formatarPreco(plano.preco)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="dias-personalizados">
                <div className="dias-personalizados-heading">
                  <div className="dias-personalizados-copy">
                    <span className="dias-personalizados-icon" aria-hidden="true">
                      <CalendarDays size={18} />
                    </span>
                    <div>
                      <label htmlFor="diasPersonalizados">Personalize seu período</label>
                      <span>Escolha de 1 a 365 dias</span>
                    </div>
                  </div>
                  <div className="dias-personalizados-stepper">
                    <button
                      type="button"
                      aria-label="Diminuir um dia"
                      disabled={form.diasAfastamento <= 1}
                      onClick={() => ajustarDiasPersonalizados(-1)}
                    >
                      <Minus size={16} aria-hidden="true" />
                    </button>
                    <input
                      id="diasPersonalizados"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={365}
                      step={1}
                      value={form.diasAfastamento || ""}
                      onChange={(e) => onDiasPersonalizadosChange(e.target.value)}
                      aria-describedby="diasPersonalizadosHint"
                    />
                    <span>dias</span>
                    <button
                      type="button"
                      aria-label="Aumentar um dia"
                      disabled={form.diasAfastamento >= 365}
                      onClick={() => ajustarDiasPersonalizados(1)}
                    >
                      <Plus size={16} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <input
                  className="dias-personalizados-range"
                  type="range"
                  min={1}
                  max={365}
                  step={1}
                  value={Math.max(1, form.diasAfastamento || 1)}
                  aria-label="Selecionar quantidade de dias"
                  aria-describedby="diasPersonalizadosHint"
                  onChange={(e) => onDiasPersonalizadosChange(e.target.value)}
                />
                <div className="dias-personalizados-range-labels" aria-hidden="true">
                  <span>1 dia</span>
                  <span>365 dias</span>
                </div>
                <p id="diasPersonalizadosHint">
                  O valor usa a mesma fórmula das opções acima e aparece no resumo. A solicitação
                  será validada no servidor.
                </p>
              </div>
              <div className="funnel-selection-summary">
                <span>Sua preferência</span>
                <strong>
                  {form.diasAfastamento ? labelDias(form.diasAfastamento) : "Selecione um período"}
                </strong>
                {form.diasAfastamento > 0 && <em>{formatarPreco(precoBase)}</em>}
              </div>
              <StepActions onVoltar={voltar} onProximo={proximo} podeAvancar={podeAvancar()} />
            </div>
          )}

          {step === 6 && (
            <div className="step">
              <h2 id="modal-datas-titulo">
                {form.diasAfastamento <= 1
                  ? "Qual data devemos registrar?"
                  : "Quais datas devemos registrar?"}
              </h2>
              <p className="step-subtitle">
                {form.diasAfastamento <= 1
                  ? `Escolha a data desejada para o atendimento (${labelDias(form.diasAfastamento)}).`
                  : `Escolha o intervalo correspondente à sua preferência de ${labelDias(form.diasAfastamento)}.`}
              </p>

              {form.diasAfastamento <= 1 ? (
                <>
                  <label htmlFor="dataAtestado">Data desejada para o atendimento:</label>
                  <DataBrInput
                    id="dataAtestado"
                    min={hojeIsoLocal()}
                    value={form.dataInicio}
                    onChange={onDataUnicaChange}
                  />
                </>
              ) : (
                <>
                  <label htmlFor="dataInicio">Data de início:</label>
                  <DataBrInput
                    id="dataInicio"
                    min={hojeIsoLocal()}
                    value={form.dataInicio}
                    onChange={onDataInicioChange}
                  />
                  <label htmlFor="dataFim" style={{ marginTop: 15 }}>
                    Data de fim (automática):
                  </label>
                  <DataBrInput
                    id="dataFim"
                    min={form.dataInicio || hojeIsoLocal()}
                    value={form.dataFim}
                    readOnly
                  />
                </>
              )}

              <label htmlFor="horaChegada" style={{ marginTop: 15 }}>
                Horário de preferência:
              </label>
              <input
                id="horaChegada"
                type="time"
                lang="pt-BR"
                value={form.horaChegada}
                onChange={(e) => upd("horaChegada", e.target.value)}
                required
              />

              <div className="funnel-selection-summary">
                <span>Período selecionado</span>
                <strong>
                  {form.dataInicio
                    ? new Date(`${form.dataInicio}T12:00:00`).toLocaleDateString("pt-BR")
                    : "Escolha a data"}
                </strong>
                {form.diasAfastamento > 1 && form.dataFim && (
                  <em>até {new Date(`${form.dataFim}T12:00:00`).toLocaleDateString("pt-BR")}</em>
                )}
              </div>
              {!podeAvancar() && (
                <p className="funnel-date-hint" role="status" style={{ marginTop: 10 }}>
                  {!form.dataInicio || form.dataInicio < hojeIsoLocal()
                    ? "Informe uma data válida a partir de hoje para continuar."
                    : !form.horaChegada
                      ? "Escolha o horário de preferência para liberar o botão Próximo."
                      : "Confira as datas informadas para continuar."}
                </p>
              )}
              <StepActions onVoltar={voltar} onProximo={proximo} podeAvancar={podeAvancar()} />
            </div>
          )}

          {step === 8 && (
            <div className="step">
              <h2>Revise a prévia antes de continuar</h2>
              <p className="step-subtitle">
                Confira os dados da solicitação. Esta visualização não é um documento médico final.
              </p>
              {previewImage ? (
                <img
                  src={previewImage}
                  alt="Prévia para conferência da solicitação"
                  className="preview-imagem"
                />
              ) : (
                <div className="funnel-preview-empty">
                  <FileCheck2 size={26} aria-hidden />
                  <p>A prévia ainda não foi gerada.</p>
                  <button type="button" className="btn-proximo" onClick={() => goToStep(7)}>
                    Voltar e preparar prévia
                  </button>
                </div>
              )}
              <div className="funnel-review-actions">
                <button type="button" onClick={() => goToStep(2)}>
                  Corrigir motivo
                </button>
                <button type="button" onClick={() => goToStep(3)}>
                  Corrigir endereço
                </button>
                <button type="button" onClick={() => goToStep(4)}>
                  Corrigir dados pessoais
                </button>
              </div>
              <p className="funnel-clinical-note">
                A prévia não confirma emissão nem afastamento. A decisão depende da avaliação do
                profissional responsável.
              </p>
              <StepActions
                onVoltar={voltar}
                onProximo={proximo}
                podeAvancar={podeAvancar()}
                proximoLabel="Continuar"
              />
            </div>
          )}

          {step === 9 && (
            <div className="step">
              <h2>Conclua pelo Pix</h2>
              <p className="step-subtitle">
                Confira o resumo e gere as instruções Pix pelo provedor.
              </p>
              <div className="pagamento-resumo funnel-animate-block" style={staggerDelay(0, 0.08)}>
                <div className="pagamento-resumo-row">
                  <span>{form.tipoAtestado}</span>
                </div>
                <div className="pagamento-resumo-row">
                  <span>{labelDias(form.diasAfastamento)} de afastamento</span>
                  <span>{formatarPreco(precoBase)}</span>
                </div>
                {form.orderBumpQr && (
                  <div className="pagamento-resumo-row">
                    <span>{ORDER_BUMP_QR.titulo}</span>
                    <span>{formatarPreco(ORDER_BUMP_QR.preco)}</span>
                  </div>
                )}
                {form.orderBumpPacote3 && (
                  <div className="pagamento-resumo-row">
                    <span>{ORDER_BUMP_PACOTE3.titulo}</span>
                    <span>{formatarPreco(ORDER_BUMP_PACOTE3.preco)}</span>
                  </div>
                )}
                <div className="pagamento-resumo-row">
                  <span>Motivo: {form.doenca}</span>
                </div>
                <div className="pagamento-resumo-row pagamento-resumo-total">
                  <span>Total</span>
                  <span>{formatarPreco(totalPedido)}</span>
                </div>
              </div>

              <div className="order-bumps funnel-animate-block" style={staggerDelay(1, 0.08)}>
                <div className="order-bumps-heading">
                  <DoctorMascot expression="explaining" className="order-bumps-mascot" />
                  <div>
                    <h4 className="order-bumps-titulo">Se fizer sentido para você</h4>
                    <p className="order-bumps-sub">
                      Estas opções são extras e nenhuma está selecionada.
                    </p>
                  </div>
                </div>
                <div className="order-bumps-lista">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={form.orderBumpQr}
                    className={`order-bump funnel-animate-item ${form.orderBumpQr ? "order-bump-selected" : ""}`}
                    style={staggerDelay(0, 0.12)}
                    onClick={() => upd("orderBumpQr", !form.orderBumpQr)}
                  >
                    <span
                      className={`order-bump-check ${form.orderBumpQr ? "order-bump-check-on" : ""}`}
                      aria-hidden
                    />
                    <div className="order-bump-conteudo">
                      <div className="order-bump-topo">
                        <p className="order-bump-nome">
                          <span className="order-bump-icon" aria-hidden>
                            <QrCode size={18} />
                          </span>
                          {ORDER_BUMP_QR.titulo}
                        </p>
                        <span className="order-bump-preco">
                          +{formatarPreco(ORDER_BUMP_QR.preco)}
                        </span>
                      </div>
                      <p className="order-bump-desc">{ORDER_BUMP_QR.descricao}</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={form.orderBumpPacote3}
                    className={`order-bump funnel-animate-item ${form.orderBumpPacote3 ? "order-bump-selected" : ""}`}
                    style={staggerDelay(1, 0.12)}
                    onClick={() => upd("orderBumpPacote3", !form.orderBumpPacote3)}
                  >
                    <span
                      className={`order-bump-check ${form.orderBumpPacote3 ? "order-bump-check-on" : ""}`}
                      aria-hidden
                    />
                    <div className="order-bump-conteudo">
                      <div className="order-bump-topo">
                        <div className="order-bump-nome-wrap">
                          <p className="order-bump-nome">
                            <span className="order-bump-icon" aria-hidden>
                              <FileCheck2 size={18} />
                            </span>
                            {ORDER_BUMP_PACOTE3.titulo}
                          </p>
                        </div>
                        <span className="order-bump-preco">
                          +{formatarPreco(ORDER_BUMP_PACOTE3.preco)}
                        </span>
                      </div>
                      <p className="order-bump-desc">{ORDER_BUMP_PACOTE3.descricao}</p>
                    </div>
                  </button>
                </div>
              </div>

              <div
                className="pagamento-checkout funnel-animate-block"
                style={staggerDelay(2, 0.08)}
              >
                <div className="pagamento-consentimentos" style={{ marginBottom: "1rem" }}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={form.aceitaCienteMedico}
                    className={`pagamento-consent pagamento-consent-info ${form.aceitaCienteMedico ? "pagamento-consent-on" : ""}`}
                    onClick={() => upd("aceitaCienteMedico", !form.aceitaCienteMedico)}
                  >
                    <span
                      className={`pagamento-consent-check pagamento-consent-check-blue ${form.aceitaCienteMedico ? "pagamento-consent-check-on" : ""}`}
                      aria-hidden
                    >
                      {form.aceitaCienteMedico && <Check size={14} strokeWidth={3} />}
                    </span>
                    <p className="pagamento-consent-texto pagamento-consent-texto-info">
                      Estou ciente de que o atendimento é realizado por Médicos brasileiros com CRM
                      ativo e que, caso o atestado não seja aceito, terei direito ao reembolso
                      integral do valor pago.
                    </p>
                  </button>
                </div>

                <div className="pagamento-forma">
                  <h4 className="pagamento-forma-titulo">Pague via Pix</h4>
                  <p className="pagamento-pix-instrucao">
                    Transfira <strong>{formatarPreco(totalPedido)}</strong> pelo Pix. A confirmação
                    é automática — assim que o pagamento cair, liberamos o PDF final sem marca
                    d&apos;água.
                  </p>

                  {!pixEmv ? (
                    <button
                      type="button"
                      className="btn-proximo"
                      style={{ width: "100%", marginBottom: "1rem" }}
                      disabled={pixLoading || !form.aceitaCienteMedico}
                      onClick={() => void gerarPix()}
                    >
                      {pixLoading ? "Gerando Pix…" : `Gerar Pix de ${formatarPreco(totalPedido)}`}
                    </button>
                  ) : (
                    <div className="pagamento-pix-box">
                      <div className="pagamento-pix-valor">
                        <span>Valor a pagar</span>
                        <strong>{formatarPreco(totalPedido)}</strong>
                      </div>

                      {pixQrImage ? (
                        <div style={{ textAlign: "center", margin: "0.75rem 0" }}>
                          <img
                            src={
                              pixQrImage.startsWith("data:") || pixQrImage.startsWith("http")
                                ? pixQrImage
                                : `data:image/png;base64,${pixQrImage}`
                            }
                            alt="QR Code Pix"
                            style={{ width: 200, height: 200, margin: "0 auto" }}
                          />
                        </div>
                      ) : null}

                      <div className="pagamento-pix-campo">
                        <span className="pagamento-pix-campo-label">Pix Copia e Cola</span>
                        <div className="pagamento-pix-chave-row">
                          <code className="pagamento-pix-chave">{pixEmv}</code>
                          <button
                            type="button"
                            className="pagamento-pix-copiar"
                            onClick={() => void copiarChavePix()}
                          >
                            <Copy size={14} />
                            {pixCopiado ? "Copiado!" : "Copiar"}
                          </button>
                        </div>
                      </div>

                      <p className="pagamento-whatsapp-hint" style={{ marginTop: "0.75rem" }}>
                        {pixStatus === "paid"
                          ? "Pagamento confirmado! Gerando liberação…"
                          : "Aguardando pagamento… esta página atualiza sozinha."}
                      </p>
                    </div>
                  )}

                  <a
                    className="pagamento-whatsapp-btn"
                    href={linkWhatsAppComprovante(
                      montarMensagemWhatsAppComprovante({
                        nome: form.nome.trim() || "Cliente",
                        valor: formatarPreco(totalPedido),
                        doenca: form.doenca || "-",
                        dias: labelDias(form.diasAfastamento || 1),
                      }),
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <MessageCircle size={18} />
                    Precisa de ajuda? WhatsApp Dra. Julia
                  </a>
                  <p className="pagamento-whatsapp-hint">
                    WhatsApp: {PIX_PAGAMENTO.whatsappDisplay} — Dra. Julia Strovit
                  </p>
                </div>

                <div className="step-actions pagamento-acoes">
                  <button type="button" className="btn-voltar" onClick={voltar}>
                    Voltar
                  </button>
                  <button
                    type="button"
                    className="btn-proximo"
                    disabled={
                      !form.aceitaCienteMedico || pixLoading || !pixEmv || pixStatus !== "paid"
                    }
                    onClick={() => {
                      if (pixStatus === "paid") goToStep(10);
                    }}
                  >
                    {pixStatus === "paid"
                      ? "Ver confirmação"
                      : pixEmv
                        ? "Aguardando confirmação"
                        : "Gere o Pix acima para continuar"}
                  </button>
                </div>

                <p className="pagamento-legal">
                  O provedor confirma o pagamento. A emissão de qualquer documento médico continua
                  sujeita à avaliação profissional.
                </p>
                <details className="funnel-faq">
                  <summary>Quando o pagamento será confirmado?</summary>
                  <p>
                    O status é consultado junto ao provedor Pix. A abertura desta tela ou o envio de
                    comprovante não são tratados como confirmação.
                  </p>
                </details>
              </div>
            </div>
          )}

          {step === 10 && (
            <div className="step">
              <div
                className={`confirmacao-box funnel-animate-block ${pixStatus === "paid" ? "confirmacao-pago" : "confirmacao-pendente"}`}
              >
                <div className="confirmacao-icon">
                  <CheckCircle2 size={32} />
                </div>
                <h2>{pixStatus === "paid" ? "Pagamento confirmado" : "Aguardando confirmação"}</h2>
                <p>
                  {pixStatus === "paid" ? (
                    <>
                      O provedor confirmou o Pix de <strong>{formatarPreco(totalPedido)}</strong>.
                      Se houver documento disponível após a avaliação necessária, você poderá
                      acessá-lo por aqui.
                    </>
                  ) : (
                    <>
                      Ainda não recebemos confirmação do provedor para o Pix de{" "}
                      <strong>{formatarPreco(totalPedido)}</strong>. Esta tela será atualizada
                      quando o status mudar.
                    </>
                  )}
                </p>
              </div>
              {pixOrderId && (
                <p className="funnel-order-reference">
                  Referência do pedido: <strong>{pixOrderId}</strong>
                </p>
              )}

              {pixStatus === "paid" ? (
                <button
                  type="button"
                  className="btn-proximo"
                  style={{ width: "100%", marginTop: "1rem" }}
                  disabled={pdfBaixando}
                  onClick={() => void baixarPdfFinalPago()}
                >
                  {pdfBaixando ? "Preparando PDF…" : "Baixar PDF final (sem marca d'água)"}
                </button>
              ) : null}

              {pixEmv && pixStatus !== "paid" ? (
                <div className="pagamento-pix-box" style={{ marginTop: "1rem" }}>
                  <div className="pagamento-pix-valor">
                    <span>Valor do Pix</span>
                    <strong>{formatarPreco(totalPedido)}</strong>
                  </div>
                  <div className="pagamento-pix-campo">
                    <span className="pagamento-pix-campo-label">Pix Copia e Cola</span>
                    <div className="pagamento-pix-chave-row">
                      <code className="pagamento-pix-chave">{pixEmv}</code>
                      <button
                        type="button"
                        className="pagamento-pix-copiar"
                        onClick={() => void copiarChavePix()}
                      >
                        <Copy size={14} />
                        {pixCopiado ? "Copiado!" : "Copiar"}
                      </button>
                    </div>
                  </div>
                  <p className="pagamento-whatsapp-hint">
                    Aguardando confirmação automática do pagamento…
                  </p>
                </div>
              ) : null}

              <a
                className="pagamento-whatsapp-btn"
                style={{ marginTop: "1rem" }}
                href={linkWhatsAppComprovante(
                  montarMensagemWhatsAppComprovante({
                    nome: form.nome.trim() || "Cliente",
                    valor: formatarPreco(totalPedido),
                    doenca: form.doenca || "-",
                    dias: labelDias(form.diasAfastamento || 1),
                  }),
                )}
                target="_blank"
                rel="noopener noreferrer"
              >
                <MessageCircle size={18} />
                Falar com Dra. Julia no WhatsApp
              </a>
              <p className="pagamento-whatsapp-hint">
                WhatsApp: {PIX_PAGAMENTO.whatsappDisplay} — Dra. Julia Strovit
              </p>
            </div>
          )}
        </form>
        {notificacao && (
          <div key={notificacao.id} className="funnel-toast" role="status" aria-live="polite">
            <span className="funnel-toast-icon">
              <CheckCircle2 size={17} aria-hidden />
            </span>
            <span>{notificacao.mensagem}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function StepActions({
  onVoltar,
  onProximo,
  podeAvancar,
  showVoltar = true,
  proximoLabel = "Próximo",
}: {
  onVoltar: () => void;
  onProximo: () => void;
  podeAvancar: boolean;
  showVoltar?: boolean;
  proximoLabel?: string;
}) {
  return (
    <div className="step-actions">
      {showVoltar && (
        <button type="button" className="btn-voltar" onClick={onVoltar}>
          Voltar
        </button>
      )}
      <button type="button" className="btn-proximo" disabled={!podeAvancar} onClick={onProximo}>
        {proximoLabel}
      </button>
    </div>
  );
}
