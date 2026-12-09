import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  Activity,
  Baby,
  Brain,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  Loader2,
  MapPin,
  MessageCircle,
  Thermometer,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { gerarPreview } from "@/lib/atestado.functions";
import { adminRegistrarAcesso, adminCapturarLead } from "@/lib/admin.functions";
import { buscarClinicas, type Clinica } from "@/lib/clinicas.functions";
import { consultarCpf } from "@/lib/cpf.functions";
import { MOTIVOS_SAUDE, type MotivoSaude } from "@/lib/cid-categorias";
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
import { criarPagamentoPix, consultarPagamentoPix, baixarPdfAposPagamento } from "@/lib/pagamento.functions";
import { carregarUtms, capturarUtmsDaUrl } from "@/lib/utm";
import { trackCheckoutEvent, trackGoogleLeadConversion } from "@/lib/tracking-pixels";
import { calcularTotalPedido, formatarPreco, labelDias, ORDER_BUMP_PACOTE3, ORDER_BUMP_QR, PLANOS_DIAS, precoPorDias } from "@/lib/precos-atestado";
import { pdfDataUrlToPreviewImage } from "@/lib/pdf-preview-image";
import {
  loadFunnelPreviewImage,
  loadFunnelState,
  saveFunnelPreviewImage,
  saveFunnelState,
  type FunnelFormData,
} from "@/lib/funnel-persist";
import { aplicarConviteNoForm, decodificarConvite } from "@/lib/funnel-invite";

const TIPO_ATESTADO_PADRAO = "Atestado para Trabalho";
const URL_OFERTA_PUBLICA = "https://www.meuatestado.co/solicitar-atestado/1";
const TITULO_OFERTA_PUBLICA = "Atestado Médico Online com Avaliação Médica | Meu Atestado";
const DESCRICAO_OFERTA_PUBLICA =
  "Solicite atendimento médico online para avaliação individual. A emissão do atestado depende da análise do profissional e não é garantida.";

export const Route = createFileRoute("/solicitar-atestado/$step")({
  validateSearch: (search: Record<string, unknown>): { i?: string } => {
    const raw = search.i;
    if (typeof raw === "string" && raw.trim()) return { i: raw.trim() };
    return {};
  },
  head: ({ params }) => {
    const paginaOferta = params.step === "1";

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
  dataInicio: new Date().toISOString().slice(0, 10),
  dataFim: new Date().toISOString().slice(0, 10),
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

const MOTIVO_ICONS: Record<MotivoSaude["icon"], typeof Thermometer> = {
  thermometer: Thermometer,
  activity: Activity,
  zap: Zap,
  brain: Brain,
  baby: Baby,
};

function staggerDelay(index: number, base = 0.05, step = 0.04) {
  return { animationDelay: `${base + index * step}s` };
}

function esperar(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

const FASES_GERACAO = [
  "Emitindo atestado…",
  "Emitindo certificado…",
  "Gerando prévia…",
] as const;

const FASE_MS = 2600;

function Page() {
  const { step: stepParam } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const stepParsed = Number(stepParam);
  const step = stepParsed >= 1 && stepParsed <= TOTAL_ETAPAS ? stepParsed : 1;

  const [form, setForm] = useState<FormData>(FORM_INICIAL);
  const [persistReady, setPersistReady] = useState(false);
  const [clinicas, setClinicas] = useState<Clinica[]>([]);
  const [selecionada, setSelecionada] = useState<Clinica | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [gerandoFase, setGerandoFase] = useState(0);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [cpfStatus, setCpfStatus] = useState<"idle" | "loading" | "ok" | "error" | "invalid">("idle");
  const [cpfMensagem, setCpfMensagem] = useState("");
  const [camposAuto, setCamposAuto] = useState({ nome: false, nascimento: false });
  const [pixCopiado, setPixCopiado] = useState(false);
  const [pixLoading, setPixLoading] = useState(false);
  const [pixOrderId, setPixOrderId] = useState<string | null>(null);
  const [pixEmv, setPixEmv] = useState<string | null>(null);
  const [pixQrImage, setPixQrImage] = useState<string | null>(null);
  const [pixStatus, setPixStatus] = useState<"idle" | "pending" | "paid">("idle");
  const [pdfBaixando, setPdfBaixando] = useState(false);
  const ultimoCpfConsultado = useRef("");
  const bootstrapFeito = useRef(false);
  const pixPaidFired = useRef(false);
  useEffect(() => {
    void adminRegistrarAcesso({
      data: {
        path: `/solicitar-atestado/${step}`,
        step: String(step),
        cpf: form.cpf.replace(/\D/g, "").length === 11 ? form.cpf : undefined,
      },
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só re-registra ao mudar etapa
  }, [step]);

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

  function onDataUnicaChange(val: string) {
    setForm((f) => ({ ...f, dataInicio: val, dataFim: val }));
  }

  function onDataInicioChange(val: string) {
    setForm((f) => {
      const dias = f.diasAfastamento || 1;
      const dataFim = dias <= 1 ? val : addDiasIso(val, dias - 1);
      return { ...f, dataInicio: val, dataFim };
    });
  }

  function onDataFimChange(val: string) {
    setForm((f) => {
      if (!f.dataInicio || val < f.dataInicio) {
        return { ...f, dataFim: addDiasIso(f.dataInicio, Math.max(f.diasAfastamento - 1, 0)) };
      }
      return { ...f, dataFim: val };
    });
  }

  function onDiasSelect(dias: number) {
    upd("diasAfastamento", dias);
  }

  function goToStep(n: number) {
    const next = Math.min(TOTAL_ETAPAS, Math.max(1, n));
    navigate({
      to: "/solicitar-atestado/$step",
      params: { step: String(next) },
      search: {},
    });
  }

  useEffect(() => {
    if (stepParam !== String(step)) {
      navigate({
        to: "/solicitar-atestado/$step",
        params: { step: String(step) },
        search: (prev) => prev,
        replace: true,
      });
    }
  }, [stepParam, step, navigate]);

  useEffect(() => {
    if (bootstrapFeito.current) return;
    bootstrapFeito.current = true;

    const convite = decodificarConvite(search.i);
    const saved = loadFunnelState();

    if (convite) {
      // Link personalizado do admin: sobrescreve rascunho anterior
      const base = { ...FORM_INICIAL, tipoAtestado: TIPO_ATESTADO_PADRAO, aceitaCienteMedico: true };
      const next = aplicarConviteNoForm(base, convite);
      setForm(next);
      setClinicas([]);
      setSelecionada(null);
      if (next.nome && next.dataNascimento) {
        setCamposAuto({ nome: true, nascimento: true });
        const dig = next.cpf.replace(/\D/g, "");
        if (dig.length === 11) ultimoCpfConsultado.current = dig;
      }
      navigate({
        to: "/solicitar-atestado/$step",
        params: { step: String(step) },
        search: {},
        replace: true,
      });
    } else if (saved) {
      setForm({
        ...FORM_INICIAL,
        ...saved.form,
        tipoAtestado: TIPO_ATESTADO_PADRAO,
        aceitaCienteMedico: true,
      });
      setClinicas(saved.clinicas);
      setSelecionada(saved.selecionada);
    }

    const img = loadFunnelPreviewImage();
    if (img && !convite) setPreviewImage(img);
    setPersistReady(true);
  }, [search.i, step, navigate]);

  useEffect(() => {
    if (!persistReady) return;
    saveFunnelState({ form, selecionada, clinicas });
  }, [form, selecionada, clinicas, persistReady]);

  useEffect(() => {
    if (!persistReady || !previewImage) return;
    saveFunnelPreviewImage(previewImage);
  }, [previewImage, persistReady]);

  async function buscarDadosCpf(cpfMasked: string) {
    const digits = cpfMasked.replace(/\D/g, "");
    if (digits.length !== 11) {
      setCpfStatus("idle");
      setCpfMensagem("");
      return;
    }

    if (!cpfValido(cpfMasked)) {
      // CPF com dígitos inválidos: não trava — só não auto-preenche
      setCpfStatus("idle");
      setCpfMensagem("");
      setCamposAuto({ nome: false, nascimento: false });
      ultimoCpfConsultado.current = "";
      return;
    }

    if (ultimoCpfConsultado.current === digits) return;

    setCpfStatus("loading");
    setCpfMensagem("");

    try {
      const r = await consultarCpf({ data: { cpf: cpfMasked } });
      ultimoCpfConsultado.current = digits;

      if (r.success) {
        setForm((f) => ({
          ...f,
          cpf: mascaraCpf(r.dados.cpf),
          nome: r.dados.nome,
          dataNascimento: isoParaDataBr(r.dados.dataNascimento),
        }));
        setCamposAuto({ nome: true, nascimento: true });
        setCpfStatus("ok");
        setCpfMensagem("Dados encontrados e preenchidos automaticamente.");
        return;
      }

      // Consulta falhou: sem erro vermelho, usuário preenche manual
      setCamposAuto({ nome: false, nascimento: false });
      setCpfStatus("idle");
      setCpfMensagem("");
    } catch {
      ultimoCpfConsultado.current = digits;
      setCamposAuto({ nome: false, nascimento: false });
      setCpfStatus("idle");
      setCpfMensagem("");
    }
  }

  useEffect(() => {
    if (step !== 3) return;

    const digits = form.cpf.replace(/\D/g, "");
    if (digits.length < 11) {
      setCpfStatus("idle");
      setCpfMensagem("");
      ultimoCpfConsultado.current = "";
      return;
    }

    const timer = setTimeout(() => {
      buscarDadosCpf(form.cpf);
    }, 500);

    return () => clearTimeout(timer);
  }, [form.cpf, step]);

  function onCpfChange(value: string) {
    const masked = mascaraCpf(value);
    if (masked.replace(/\D/g, "").length < 11) {
      ultimoCpfConsultado.current = "";
      setCamposAuto({ nome: false, nascimento: false });
    }
    upd("cpf", masked);
  }

  async function preencherCep(cep: string) {
    const masked = mascaraCep(cep);
    upd("cep", masked);
    const digits = masked.replace(/\D/g, "");
    if (digits.length !== 8) return;
    try {
      const r = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      const j = await r.json();
      if (j.erro) return;
      setForm((f) => ({
        ...f,
        rua: j.logradouro || f.rua,
        bairro: j.bairro || f.bairro,
        cidade: j.localidade || f.cidade,
        uf: j.uf || f.uf,
      }));
    } catch {}
  }

  async function buscarClinicasProximas() {
    setErro(null);
    setBuscando(true);
    try {
      const r = await buscarClinicas({
        data: {
          cep: form.cep,
          rua: form.rua,
          numero: form.numero,
          bairro: form.bairro,
          cidade: form.cidade,
          uf: form.uf,
        },
      });
      setClinicas(r.unidades);
      if (!r.unidades.length) {
        setErro("Nenhuma unidade Unimed encontrada perto desse endereço.");
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao buscar clínicas");
    } finally {
      setBuscando(false);
    }
  }

  async function gerarPdf(unidade?: Clinica | null) {
    const clinica =
      unidade ??
      selecionada ??
      ({
        nome: hospital?.name ?? "Unidade",
        endereco: "",
        bairro: form.bairro,
        cidade: form.cidade,
        uf: form.uf,
        cep: form.cep,
        telefone: "",
        placeId: "synthetic",
        rating: 0,
        location: { lat: 0, lng: 0 },
      } satisfies Clinica);

    setPreviewImage(null);
    setGerando(true);
    setGerandoFase(0);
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

      await esperar(FASE_MS);
      setGerandoFase(1);
      await esperar(FASE_MS);
      setGerandoFase(2);

      const r = await previewPromise;
      const img = await pdfDataUrlToPreviewImage(r.pdf);
      await esperar(FASE_MS);
      setPreviewImage(img);
      goToStep(8);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao gerar prévia");
    } finally {
      setGerando(false);
      setGerandoFase(0);
    }
  }

  async function proximo() {
    setErro(null);
    // 1 sintomas → 2 dados → 3 endereço → 4 dias → 5 datas → 6 hospital → 7 clínica(Unimed) → 8 prévia → 9 pagamento → 10 ok
    if (step === 7 && hospitalUnimed && selecionada) {
      await gerarPdf(selecionada);
      return;
    }
    if (step === 6) {
      // Hospital escolhido → clínica Unimed ou gera prévia
      if (hospitalUnimed) {
        goToStep(7);
        await buscarClinicasProximas();
      } else {
        await gerarPdf(null);
      }
      return;
    }
    if (step === 5) {
      setForm((f) => ({
        ...f,
        dataFim:
          f.diasAfastamento <= 1
            ? f.dataInicio
            : addDiasIso(f.dataInicio, f.diasAfastamento - 1),
      }));
      goToStep(6);
      return;
    }
    if (step === 2) {
      void adminCapturarLead({
        data: {
          nome: form.nome,
          cpf: form.cpf,
          telefone: form.telefone,
          email: form.email,
          hospitalId: form.hospitalId,
        },
      }).catch(() => {});
      trackGoogleLeadConversion();
      goToStep(3);
      return;
    }
    if (step < TOTAL_ETAPAS) goToStep(step + 1);
  }
  function podeAvancar() {
    switch (step) {
      case 1:
        return !!form.cid && !!form.doenca;
      case 2:
        return (
          form.cpf.replace(/\D/g, "").length === 11 &&
          !!form.nome.trim() &&
          form.dataNascimento.length === 10 &&
          emailValido(form.email) &&
          form.telefone.replace(/\D/g, "").length >= 10
        );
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
        return form.diasAfastamento > 0;
      case 5:
        if (form.diasAfastamento <= 1) {
          return !!form.dataInicio && !!form.horaChegada;
        }
        return (
          !!form.dataInicio &&
          !!form.dataFim &&
          !!form.horaChegada &&
          form.dataFim >= form.dataInicio &&
          diasEntreDatasIso(form.dataInicio, form.dataFim) === form.diasAfastamento
        );
      case 6:
        return !!form.hospitalId;
      case 7:
        return hospitalUnimed ? !!selecionada : true;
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
    // Prévia sem Unimed → volta pro hospital (6)
    if (step === 8 && !hospitalUnimed) {
      goToStep(6);
      return;
    }
    if (step === 7) {
      goToStep(6);
      return;
    }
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
    if (!form.nome.trim() || !form.email.trim() || !form.cpf.replace(/\D/g, "") || !form.telefone.replace(/\D/g, "")) {
      setErro("Preencha nome, e-mail, CPF e telefone antes de pagar.");
      return;
    }
    setPixLoading(true);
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
          hospitalId: form.hospitalId || undefined,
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
        /cyberhub|usecyberhub|utmify|gateway/i.test(msg)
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
  }, [pixOrderId, pixStatus, step]);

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

  return (
    <div className={`funnel-page funnel-theme-${temaFunil}`}>
      {gerando && (
        <div className="funnel-overlay" role="status" aria-live="polite" aria-busy="true">
          <div className="funnel-overlay-panel">
            <Loader2 className="funnel-overlay-spinner" size={48} aria-hidden />
            <p key={gerandoFase} className="funnel-overlay-msg">
              {FASES_GERACAO[gerandoFase]}
            </p>
          </div>
        </div>
      )}
      <div className="funnel-page-inner">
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

        {erro && <div className="funnel-erro">{erro}</div>}

        {step === 6 && (
          <div className="step animate-fade-up">
            <div className="hospital-wrap">
              <div className="hospital-header">
                <h2 className="hospital-titulo">Selecione o hospital do atestado</h2>
                <p className="hospital-sub">Hospital de Preferência</p>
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
                      onClick={() => upd("hospitalId", h.id)}
                    >
                      <div className="hospital-card-logo">
                        <img src={h.logoPath} alt={h.name} />
                      </div>
                      <span className="hospital-card-nome">{h.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <StepActions onVoltar={voltar} onProximo={proximo} podeAvancar={podeAvancar()} />
          </div>
        )}

        {step === 1 && (
          <div className="step animate-fade-up">
            <div className="motivos-wrap">
              <div className="motivos-header">
                <h3 className="motivos-titulo">Qual seu problema de saúde?</h3>
                <p className="motivos-sub">Causas comuns</p>
              </div>
              <div className="motivos-grid">
                {MOTIVOS_SAUDE.map((motivo, i) => {
                  const Icon = MOTIVO_ICONS[motivo.icon];
                  const selected = form.cid === motivo.cid;
                  return (
                    <button
                      key={motivo.id}
                      type="button"
                      className={`motivo-card funnel-animate-item ${selected ? "motivo-card-selected" : ""}`}
                      style={staggerDelay(i)}
                      onClick={() => {
                        setForm((f) => ({
                          ...f,
                          cid: motivo.cid,
                          doenca: motivo.descricao,
                        }));
                      }}
                    >
                      <span
                        className={`motivo-card-icon ${selected ? "motivo-card-icon-selected" : ""}`}
                      >
                        <Icon size={18} />
                      </span>
                      <span className={`motivo-card-label ${selected ? "motivo-card-label-selected" : ""}`}>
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
            </div>
            <StepActions
              onVoltar={voltar}
              onProximo={proximo}
              podeAvancar={podeAvancar()}
              showVoltar={false}
            />
          </div>
        )}

        {step === 2 && (
          <div className="step step-dados-pessoais">
            <h2>Dados Pessoais</h2>
            <p className="step-subtitle">Digite seu CPF para preencher nome e nascimento automaticamente.</p>

            <div className="campo-grupo">
              <label htmlFor="form-cpf">CPF</label>
              <div className={`campo-input-wrap ${cpfStatus === "ok" ? "campo-input-wrap-ok" : ""}`}>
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
                />
                {cpfStatus === "loading" && <Loader2 className="campo-input-icone spin" size={18} aria-hidden />}
                {cpfStatus === "ok" && <CheckCircle2 className="campo-input-icone ok" size={18} aria-hidden />}
              </div>
              <p
                id="cpf-feedback"
                className={`cpf-feedback ${cpfStatus === "loading" ? "cpf-feedback-loading" : ""} ${cpfStatus === "ok" ? "cpf-feedback-ok" : ""}`}
              >
                {cpfStatus === "loading"
                  ? "Consultando…"
                  : cpfMensagem || "Complete os 11 dígitos para buscar seus dados."}
              </p>
            </div>

            {cpfStatus === "ok" && form.nome && (
              <div className="cpf-encontrado-card">
                <div className="cpf-encontrado-avatar" aria-hidden>
                  {form.nome.trim().charAt(0).toUpperCase()}
                </div>
                <div className="cpf-encontrado-info">
                  <strong>{form.nome}</strong>
                  {form.dataNascimento && <span>Nascimento: {form.dataNascimento}</span>}
                </div>
              </div>
            )}

            <div className="campo-grupo">
              <label htmlFor="form-nome">Nome completo</label>
              <div className={`campo-input-wrap ${camposAuto.nome ? "campo-input-wrap-auto" : ""}`}>
                <input
                  id="form-nome"
                  type="text"
                  autoComplete="name"
                  value={form.nome}
                  onChange={(e) => {
                    setCamposAuto((c) => ({ ...c, nome: false }));
                    upd("nome", e.target.value);
                  }}
                  placeholder="Seu nome completo"
                  required
                />
                {camposAuto.nome && <CheckCircle2 className="campo-input-icone auto" size={16} aria-hidden />}
              </div>
            </div>

            <div className="campo-grupo">
              <label htmlFor="form-data-nasc">Data de nascimento</label>
              <div className={`campo-input-wrap ${camposAuto.nascimento ? "campo-input-wrap-auto" : ""}`}>
                <input
                  id="form-data-nasc"
                  type="text"
                  inputMode="numeric"
                  autoComplete="bday"
                  placeholder="DD/MM/AAAA"
                  maxLength={10}
                  value={form.dataNascimento}
                  onChange={(e) => {
                    setCamposAuto((c) => ({ ...c, nascimento: false }));
                    upd("dataNascimento", mascaraDataNasc(e.target.value));
                  }}
                  required
                />
                {camposAuto.nascimento && <CheckCircle2 className="campo-input-icone auto" size={16} aria-hidden />}
              </div>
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

            <StepActions onVoltar={voltar} onProximo={proximo} podeAvancar={podeAvancar()} />
          </div>
        )}

        {step === 3 && (
          <div className="step">
            <p className="info-box-unimed">
              <MapPin size={16} />
              Informe seu endereço completo que constará no atestado
            </p>
            <label htmlFor="form-cep">CEP:</label>
            <input
              id="form-cep"
              type="text"
              placeholder="00000-000"
              maxLength={9}
              value={form.cep}
              onChange={(e) => preencherCep(e.target.value)}
              required
            />
            <p className="hint-text">Digite o CEP para preencher automaticamente</p>
            <div className="row-uf-cidade">
              <div className="col-uf">
                <label htmlFor="form-uf">UF:</label>
                <select id="form-uf" value={form.uf} onChange={(e) => upd("uf", e.target.value)} required>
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
            <StepActions onVoltar={voltar} onProximo={proximo} podeAvancar={podeAvancar()} />
          </div>
        )}

        {step === 4 && (
          <div className="step">
            <h2>Período do atestado</h2>
            <p className="step-subtitle">Por quantos dias você precisa do atestado?</p>
            <div className="dias-periodo">
              <div className="dias-opcoes">
                {PLANOS_DIAS.map((plano, i) => {
                  const sel = form.diasAfastamento === plano.dias;
                  return (
                    <button
                      key={plano.dias}
                      type="button"
                      className={`dias-opcao funnel-animate-item ${sel ? "dias-opcao-selected" : ""} ${plano.desconto ? "dias-opcao-desconto" : ""}`}
                      style={staggerDelay(i)}
                      onClick={() => onDiasSelect(plano.dias)}
                    >
                      <span className="dias-opcao-titulo">
                        {labelDias(plano.dias)}
                        {plano.desconto && <span className="dias-opcao-badge">Desconto</span>}
                      </span>
                      <span className="dias-opcao-preco">{formatarPreco(plano.preco)}</span>
                    </button>
                  );
                })}
              </div>
              <div className="dias-periodo-aviso funnel-animate-block" style={staggerDelay(PLANOS_DIAS.length, 0.08)}>
                <CircleAlert size={20} className="dias-periodo-aviso-icone" aria-hidden />
                <p>
                  O período final de afastamento será definido pelo médico após a avaliação do seu caso clínico.
                </p>
              </div>
            </div>
            <StepActions onVoltar={voltar} onProximo={proximo} podeAvancar={podeAvancar()} />
          </div>
        )}

        {step === 5 && (
          <div className="step">
            <h2 id="modal-datas-titulo">
              {form.diasAfastamento <= 1 ? "Data do atestado" : "Datas do atestado"}
            </h2>
            <p className="step-subtitle">
              {form.diasAfastamento <= 1
                ? `Informe a data e o horário da consulta (${labelDias(form.diasAfastamento)}):`
                : `Informe o período e o horário da consulta (${labelDias(form.diasAfastamento)}):`}
            </p>

            {form.diasAfastamento <= 1 ? (
              <>
                <label htmlFor="dataAtestado">Digite a data do atestado:</label>
                <input
                  id="dataAtestado"
                  type="date"
                  min="2026-01-01"
                  value={form.dataInicio}
                  onChange={(e) => onDataUnicaChange(e.target.value)}
                  required
                />
              </>
            ) : (
              <>
                <label htmlFor="dataInicio">Digite a data de início do atestado:</label>
                <input
                  id="dataInicio"
                  type="date"
                  min="2026-01-01"
                  value={form.dataInicio}
                  onChange={(e) => onDataInicioChange(e.target.value)}
                  required
                />
                <label htmlFor="dataFim" style={{ marginTop: 15 }}>
                  Digite a data de fim do atestado:
                </label>
                <input
                  id="dataFim"
                  type="date"
                  min={form.dataInicio || "2026-01-01"}
                  value={form.dataFim}
                  onChange={(e) => onDataFimChange(e.target.value)}
                  required
                />
              </>
            )}

            <label htmlFor="horaChegada" style={{ marginTop: 15 }}>
              Horário de chegada ao consultório:
            </label>
            <input
              id="horaChegada"
              type="time"
              value={form.horaChegada}
              onChange={(e) => upd("horaChegada", e.target.value)}
              required
            />

            <StepActions onVoltar={voltar} onProximo={proximo} podeAvancar={podeAvancar()} />
          </div>
        )}

        {step === 7 && (
          <div className="step">
            <h2>Unidade Unimed</h2>
            <p className="step-subtitle">Selecione a unidade Unimed:</p>
            {buscando ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
                <Loader2 className="animate-spin" size={18} />
                Buscando clínicas…
              </div>
            ) : (
              <div className="clinica-lista">
                {clinicas.map((c, i) => (
                  <button
                    key={c.placeId}
                    type="button"
                    className={`clinica-item funnel-animate-item ${selecionada?.placeId === c.placeId ? "clinica-item-selected" : ""}`}
                    style={staggerDelay(i)}
                    onClick={() => setSelecionada(c)}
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
            <StepActions
              onVoltar={voltar}
              onProximo={proximo}
              podeAvancar={podeAvancar() && !gerando}
              proximoLabel="Gerar prévia"
            />
          </div>
        )}

        {step === 8 && previewImage && (
          <div className="step">
            <h2>Prévia do Atestado</h2>
            <p className="step-subtitle">Prévia em baixa qualidade, confira que os dados estão corretos.</p>
            <img src={previewImage} alt="Prévia do atestado médico" className="preview-imagem" />
            <StepActions onVoltar={voltar} onProximo={proximo} podeAvancar={podeAvancar()} proximoLabel="Continuar" />
          </div>
        )}

        {step === 9 && (
          <div className="step">
            <h2>Pagamento</h2>
            <p className="step-subtitle">Revise o valor e finalize seu pedido:</p>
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
              <h4 className="order-bumps-titulo">Turbine seu pedido</h4>
              <p className="order-bumps-sub">Toque para adicionar — opcional, liberação imediata junto com o atestado.</p>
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
                        <span className="order-bump-emoji" aria-hidden>{ORDER_BUMP_QR.emoji}</span>
                        {ORDER_BUMP_QR.titulo}
                      </p>
                      <span className="order-bump-preco">+{formatarPreco(ORDER_BUMP_QR.preco)}</span>
                    </div>
                    <p className="order-bump-desc">{ORDER_BUMP_QR.descricao}</p>
                  </div>
                </button>

                <button
                  type="button"
                  role="checkbox"
                  aria-checked={form.orderBumpPacote3}
                  className={`order-bump order-bump-destaque funnel-animate-item ${form.orderBumpPacote3 ? "order-bump-selected" : ""}`}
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
                          <span className="order-bump-emoji" aria-hidden>{ORDER_BUMP_PACOTE3.emoji}</span>
                          {ORDER_BUMP_PACOTE3.titulo}
                        </p>
                        <span className="order-bump-badge">Mais vendido · Economize R$ {ORDER_BUMP_PACOTE3.economia}</span>
                      </div>
                      <span className="order-bump-preco">+{formatarPreco(ORDER_BUMP_PACOTE3.preco)}</span>
                    </div>
                    <p className="order-bump-desc">{ORDER_BUMP_PACOTE3.descricao}</p>
                  </div>
                </button>
              </div>
            </div>

            <div className="pagamento-checkout funnel-animate-block" style={staggerDelay(2, 0.08)}>
              <div className="pagamento-consentimentos" style={{ marginBottom: "1rem" }}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={form.aceitaCienteMedico}
                  className={`pagamento-consent pagamento-consent-info ${form.aceitaCienteMedico ? "pagamento-consent-on" : ""}`}
                  onClick={() => upd("aceitaCienteMedico", !form.aceitaCienteMedico)}
                >
                  <span className={`pagamento-consent-check pagamento-consent-check-blue ${form.aceitaCienteMedico ? "pagamento-consent-check-on" : ""}`} aria-hidden>
                    {form.aceitaCienteMedico && <Check size={14} strokeWidth={3} />}
                  </span>
                  <p className="pagamento-consent-texto pagamento-consent-texto-info">
                    Estou ciente de que o atendimento é realizado por Médicos brasileiros com CRM ativo e que, caso o
                    atestado não seja aceito, terei direito ao reembolso integral do valor pago.
                  </p>
                </button>
              </div>

              <div className="pagamento-forma">
                <h4 className="pagamento-forma-titulo">Pague via Pix</h4>
                <p className="pagamento-pix-instrucao">
                  Transfira <strong>{formatarPreco(totalPedido)}</strong> pelo Pix. A confirmação é automática —
                  assim que o pagamento cair, liberamos o PDF final sem marca d&apos;água.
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
                        <button type="button" className="pagamento-pix-copiar" onClick={() => void copiarChavePix()}>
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
                  disabled={!form.aceitaCienteMedico || (!pixEmv && !pixLoading)}
                  onClick={() => {
                    if (!pixEmv) void gerarPix();
                    else if (pixStatus === "paid") goToStep(10);
                    else setErro("Aguardando a confirmação do Pix…");
                  }}
                >
                  {pixStatus === "paid" ? "Continuar" : pixEmv ? "Aguardando Pix…" : "Gerar Pix"}
                </button>
              </div>

              <p className="pagamento-legal">
                Após a confirmação automática do Pix de {formatarPreco(totalPedido)}, você baixa o PDF final do atestado
                sem marca d&apos;água nesta mesma tela.
              </p>
            </div>
          </div>
        )}

        {step === 10 && (
          <div className="step">
            <div className="confirmacao-box funnel-animate-block">
              <div className="confirmacao-icon">
                <CheckCircle2 size={32} />
              </div>
              <h2>{pixStatus === "paid" ? "Pagamento confirmado!" : "Quase lá!"}</h2>
              <p>
                {pixStatus === "paid" ? (
                  <>
                    Recebemos o Pix de <strong>{formatarPreco(totalPedido)}</strong>. Seu atestado final (sem marca
                    d&apos;água) está pronto para baixar.
                  </>
                ) : (
                  <>
                    Assim que confirmarmos o Pix de <strong>{formatarPreco(totalPedido)}</strong>, você poderá baixar o
                    PDF final do atestado (sem marca d&apos;água) nesta tela.
                  </>
                )}
              </p>
            </div>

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
                    <button type="button" className="pagamento-pix-copiar" onClick={() => void copiarChavePix()}>
                      <Copy size={14} />
                      {pixCopiado ? "Copiado!" : "Copiar"}
                    </button>
                  </div>
                </div>
                <p className="pagamento-whatsapp-hint">Aguardando confirmação automática do pagamento…</p>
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
