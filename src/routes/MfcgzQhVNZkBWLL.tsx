import { createFileRoute, Outlet, useChildMatches } from "@tanstack/react-router";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  adminAlterarGatewayAtivo,
  adminAtribuirVendedorLead,
  adminCriarManual,
  adminDashboard,
  adminEnviarNotificacaoTeste,
  adminExcluirLead,
  adminGerarPdfFinal,
  adminListarNotificacoesPix,
  adminLogin,
  adminMarcarStatus,
  adminObterCodigoValidacao,
  adminObterConfigGateway,
  adminObterPushConfig,
  adminRegistrarPushSubscription,
  adminRemoverPushSubscription,
  adminRevogarConsentimento,
  adminRevogarDocumento,
} from "@/lib/admin.functions";
import {
  ADMIN_PERIOD_OPTIONS,
  labelAdminPeriod,
  type AdminPeriodKey,
} from "@/lib/admin-period";
import { AdminSalesCenter } from "@/components/AdminSalesCenter";
import { AdminTeamGateway } from "@/components/AdminTeamGateway";
import { AdminCashClosing } from "@/components/AdminCashClosing";
import { getHospitalById, HOSPITALS } from "@/lib/hospitais";
import { MOTIVOS_SAUDE } from "@/lib/cid-categorias";
import { UFS, mascaraCep, mascaraCpf, mascaraTelefone } from "@/lib/funnel-utils";
import {
  mensagemWhatsAppConvite,
  montarUrlConviteAmigavel,
  normalizarDataNascConvite,
  sugerirSlugConvite,
} from "@/lib/funnel-invite";
import { adminListarConvites, adminSalvarConvite } from "@/lib/convite.functions";
import { adminListarCids } from "@/lib/cid.functions";
import { CID_CATALOGO_BASE, CID_GRUPOS_ADMIN } from "@/lib/cid-catalog-official";
import { AdminCidManager } from "@/components/AdminCidManager";
import { AdminFinancialDashboard } from "@/components/AdminFinancialDashboard";
import { AdminIntegrationsHealth } from "@/components/AdminIntegrationsHealth";
import { AdminLogsTab } from "@/components/AdminLogsTab";
import { AdminX1SalesManager } from "@/components/AdminX1SalesManager";
import { adminCriarLinkPagamento, adminListarLinksPagamento } from "@/lib/link-pagamento.functions";
import { pdfDataUrlToPng } from "@/lib/pdf-preview-image";
import { formatarPreco, labelDias, PLANOS_DIAS, precoPorDias } from "@/lib/precos-atestado";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const Route = createFileRoute("/MfcgzQhVNZkBWLL")({
  head: () => ({
    meta: [
      { title: "Admin — Meu Atestado" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "theme-color", content: "#00995D" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Admin MA" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
    ],
    links: [
      { rel: "manifest", href: "/admin-manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/admin-icon-192.png" },
    ],
  }),
  component: AdminPage,
});

const SESSION_KEY = "meuatestado-admin-session";
const OWNER_BACKUP_SESSION_KEY = "meuatestado-owner-backup-session";
const PIX_SEEN_IDS_KEY = "meuatestado-pix-seen-ids";
const PIX_SOUND_KEY = "meuatestado-pix-sound-enabled";

type DashData = Awaited<ReturnType<typeof adminDashboard>>;
type Lead = Extract<DashData, { success: true }>["solicitacoes"][number];
type AcessoRow = Extract<DashData, { success: true }>["acessos"][number];
type PixNotifRow = Extract<
  Awaited<ReturnType<typeof adminListarNotificacoesPix>>,
  { success: true }
>["notificacoes"][number];

function rankBadgeClass(pos: number) {
  if (pos === 1) return "border-amber-300 bg-amber-100 text-amber-900";
  if (pos === 2) return "border-slate-300 bg-slate-200 text-slate-800";
  if (pos === 3) return "border-orange-300 bg-orange-100 text-orange-900";
  return "border-slate-200 bg-slate-100 text-slate-600";
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function playPixChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(990, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Browser autoplay policy may block chime until user interaction
  }
}

function formatarData(iso: string) {
  try {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function formatarCpf(cpf: string) {
  const d = cpf.replace(/\D/g, "").padStart(11, "0").slice(-11);
  return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
}

function formatarTel(tel: string) {
  const d = tel.replace(/\D/g, "");
  if (d.length === 11) return d.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3");
  if (d.length === 10) return d.replace(/(\d{2})(\d{4})(\d{4})/, "($1) $2-$3");
  return tel || "—";
}

function statusLabel(s: string) {
  if (s === "entregue") return "Entregue";
  if (s === "pago") return "Pago";
  if (s === "cancelado") return "Cancelado";
  return "Pendente / prévia";
}

function statusClass(s: string) {
  if (s === "entregue") return "bg-emerald-100 text-emerald-800";
  if (s === "pago") return "bg-amber-100 text-amber-900";
  if (s === "cancelado") return "bg-red-100 text-red-800";
  return "bg-sky-100 text-sky-800";
}

function linkZapLead(lead: Lead) {
  if (!lead.whatsapp || !lead.recuperacaoConsentida) return null;
  const msg = [
    `Olá ${lead.paciente.split(" ")[0]}!`,
    "",
    "Aqui é da equipe Meu Atestado. Você iniciou uma solicitação e pode retomá-la quando quiser.",
    "",
    "Se precisar de ajuda, responda por aqui.",
  ].join("\n");
  return `https://wa.me/${lead.whatsapp}?text=${encodeURIComponent(msg)}`;
}

function LeadDetailModal({
  lead,
  session,
  busy,
  isOwner = true,
  vendedores,
  onAtribuirVendedor,
  onEditarDocumento,
  onClose,
  onVerPdf,
  onBaixar,
  onMarcarPendente,
  onMarcarPago,
  onMarcarEntregue,
  onMarcarCancelado,
  onRevogarDocumento,
  onExcluir,
  onRevogarConsentimento,
}: {
  lead: Lead;
  session: string;
  busy: boolean;
  isOwner?: boolean;
  vendedores?: Array<{ id: string; nome: string }>;
  onAtribuirVendedor?: (vendedorId: string) => void | Promise<void>;
  onEditarDocumento?: () => void;
  onClose: () => void;
  onVerPdf: () => void;
  onBaixar: () => void;
  onMarcarPendente: () => void;
  onMarcarPago: () => void;
  onMarcarEntregue: () => void;
  onMarcarCancelado: () => void;
  onRevogarDocumento?: () => void;
  onExcluir: () => void;
  onRevogarConsentimento: () => void;
}) {
  const zap = linkZapLead(lead);
  const [docCode, setDocCode] = useState("");
  const [copiadoVal, setCopiadoVal] = useState<"" | "code" | "link">("");

  useEffect(() => {
    let active = true;
    setDocCode("");
    if (!lead.tokenValidacao) return;
    adminObterCodigoValidacao({ data: { session, id: lead.id } })
      .then((res) => {
        if (active && res.success && res.documentCode) {
          setDocCode(res.documentCode);
        }
      })
      .catch(() => {
        /* silencioso */
      });
    return () => {
      active = false;
    };
  }, [lead.id, lead.tokenValidacao, session]);

  const verifyUrl =
    lead.validacaoUrl ||
    (lead.tokenValidacao ? `https://www.meuatestado.co/validar/${lead.tokenValidacao}` : "");

  async function copiarValor(valor: string, kind: "code" | "link") {
    try {
      await navigator.clipboard.writeText(valor);
      setCopiadoVal(kind);
      window.setTimeout(() => setCopiadoVal(""), 2000);
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lead-modal-title"
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-start justify-between gap-3 border-b border-slate-100 bg-white px-5 py-4">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
              Detalhe do cliente
            </p>
            <h2 id="lead-modal-title" className="truncate text-lg font-bold text-slate-900">
              {lead.paciente}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusClass(lead.status)}`}
              >
                {statusLabel(lead.status)}
              </span>
              <span className="text-xs text-slate-500">{formatarData(lead.criadoEm)}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
          >
            Fechar
          </button>
        </div>

        <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
          <CampoModal label="CPF" valor={formatarCpf(lead.cpf)} />
          <CampoModal label="Telefone" valor={formatarTel(lead.telefone)} />
          <CampoModal label="E-mail" valor={lead.email || "—"} />
          <CampoModal label="Hospital" valor={lead.hospitalNome} />
          <CampoModal label="CID" valor={lead.cid || "—"} />
          <CampoModal label="Motivo" valor={lead.doenca || "—"} />
          <CampoModal
            label="Período"
            valor={
              lead.dataInicio
                ? `${lead.dataInicio}${lead.dataFim && lead.dataFim !== lead.dataInicio ? ` → ${lead.dataFim}` : ""} (${lead.diasAfastamento || "—"} dia(s))`
                : "—"
            }
          />
          <CampoModal label="Valor" valor={lead.valorFormatado} />
          <div className="sm:col-span-2">
            <CampoModal
              label="Parou em"
              valor={
                lead.ultimaEtapaLabel
                  ? `${lead.ultimaEtapaLabel}${lead.ultimaEtapaDescricao ? ` — ${lead.ultimaEtapaDescricao}` : ""}`
                  : "Não registrado"
              }
            />
            {lead.ultimaEtapaEm ? (
              <p className="mt-1 text-xs text-slate-500">Em {formatarData(lead.ultimaEtapaEm)}</p>
            ) : null}
          </div>
          <CampoModal
            label="Contato de recuperação"
            valor={lead.recuperacaoConsentida ? "Autorizado" : "Não autorizado"}
          />
          {lead.tokenValidacao ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 sm:col-span-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#007A4A]">
                Verificação do documento
              </p>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span className="text-slate-500">Código: </span>
                  <code className="font-mono font-bold text-slate-900">
                    {docCode || "Consultando…"}
                  </code>
                </div>
                {docCode ? (
                  <button
                    type="button"
                    onClick={() => void copiarValor(docCode, "code")}
                    className="rounded-md border border-emerald-300 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    {copiadoVal === "code" ? "Copiado!" : "Copiar código"}
                  </button>
                ) : null}
              </div>
              {verifyUrl ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <a
                    href={verifyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-md bg-[#007A4A] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                  >
                    Abrir verificação ↗
                  </a>
                  <button
                    type="button"
                    onClick={() => void copiarValor(verifyUrl, "link")}
                    className="rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    {copiadoVal === "link" ? "Link copiado!" : "Copiar link QR"}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
          <CampoModal label="Responsável" valor={lead.criadoPorNome || "Site / Admin"} />
          <CampoModal label="ID" valor={lead.id} mono />
          {isOwner && vendedores && onAtribuirVendedor ? (
            <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Atribuir vendedor responsável
              </label>
              <select
                value={lead.criadoPorId || "owner"}
                disabled={busy}
                onChange={(e) => void onAtribuirVendedor(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-800 outline-none focus:border-[#00995D] disabled:opacity-50"
              >
                <option value="owner">Site / Admin (sem vendedor)</option>
                {vendedores.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.nome}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2 border-t border-slate-100 px-5 py-4">
          <button
            type="button"
            disabled={!lead.temPdf}
            onClick={onVerPdf}
            className="rounded-lg bg-[#00995D] px-3 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40"
          >
            Visualizar PDF
          </button>
          <button
            type="button"
            disabled={busy || !lead.temPdf}
            onClick={onBaixar}
            className="rounded-lg border border-[#00995D]/40 bg-emerald-50 px-3 py-2 text-sm font-semibold text-[#00995D] disabled:opacity-40"
          >
            {busy ? "Gerando…" : "Baixar PDF"}
          </button>
          {onEditarDocumento ? (
            <button
              type="button"
              onClick={onEditarDocumento}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              Editar documento
            </button>
          ) : null}
          {zap ? (
            <a
              href={zap}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg bg-[#25D366] px-3 py-2 text-sm font-semibold text-white"
            >
              WhatsApp
            </a>
          ) : null}
          {isOwner && lead.recuperacaoConsentida ? (
            <button
              type="button"
              onClick={onRevogarConsentimento}
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100"
            >
              Revogar autorização
            </button>
          ) : null}
          {lead.status !== "preview" ? (
            <button
              type="button"
              disabled={busy}
              onClick={onMarcarPendente}
              className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm font-medium text-sky-800 hover:bg-sky-100"
            >
              Marcar pendente
            </button>
          ) : null}
          {lead.status !== "pago" ? (
            <button
              type="button"
              disabled={busy}
              onClick={onMarcarPago}
              className="rounded-lg border bg-white px-3 py-2 text-sm font-medium"
            >
              Marcar pago
            </button>
          ) : null}
          {lead.status !== "entregue" ? (
            <button
              type="button"
              disabled={busy}
              onClick={onMarcarEntregue}
              className="rounded-lg border bg-white px-3 py-2 text-sm font-medium"
            >
              Marcar entregue
            </button>
          ) : null}
          {lead.status !== "cancelado" ? (
            <button
              type="button"
              disabled={busy}
              onClick={onMarcarCancelado}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancelar solicitação
            </button>
          ) : null}
          {isOwner && lead.tokenValidacao && onRevogarDocumento ? (
            <button
              type="button"
              disabled={busy}
              onClick={onRevogarDocumento}
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100"
            >
              Revogar documento
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={onExcluir}
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700"
          >
            Excluir
          </button>
        </div>
      </div>
    </div>
  );
}

function CampoModal({ label, valor, mono }: { label: string; valor: string; mono?: boolean }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className={`mt-0.5 text-sm text-slate-800 ${mono ? "break-all font-mono text-xs" : ""}`}>
        {valor}
      </p>
    </div>
  );
}

function AdminPage() {
  const childMatches = useChildMatches();
  if (childMatches.length > 0) {
    return <Outlet />;
  }
  return <AdminDashboard />;
}

function AdminDashboard() {
  const [session, setSession] = useState<string | null>(null);
  const [ownerBackupSession, setOwnerBackupSession] = useState<string | null>(null);
  const [periodo, setPeriodo] = useState<AdminPeriodKey>("all");
  const [loginEmail, setLoginEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erroLogin, setErroLogin] = useState("");
  const [loadingLogin, setLoadingLogin] = useState(false);
  const [dash, setDash] = useState<DashData | null>(null);
  const [loadingDash, setLoadingDash] = useState(false);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [filtroStatus, setFiltroStatus] = useState<
    "todos" | "preview" | "pago" | "entregue" | "cancelado"
  >("todos");
  const [tab, setTab] = useState<
    | "leads"
    | "equipe"
    | "caixa"
    | "x1"
    | "financeiro"
    | "link"
    | "pagamento"
    | "manual"
    | "cid"
    | "vendas"
    | "integracoes"
    | "logs"
    | "acessos"
  >("leads");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState("");
  const [leadModal, setLeadModal] = useState<Lead | null>(null);
  const [editingLead, setEditingLead] = useState<Lead | null>(null);
  const [acessoAberto, setAcessoAberto] = useState<string | null>(null);

  const [notificacoesPix, setNotificacoesPix] = useState<PixNotifRow[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifUnread, setNotifUnread] = useState(0);
  const [notifToast, setNotifToast] = useState<PixNotifRow | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | "unsupported">(
    "unsupported",
  );
  const [notifSound, setNotifSound] = useState(true);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushDevicesCount, setPushDevicesCount] = useState(0);
  const [pushFeedback, setPushFeedback] = useState("");
  const pixInitRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved) setSession(saved);
    const backup = sessionStorage.getItem(OWNER_BACKUP_SESSION_KEY);
    if (backup) setOwnerBackupSession(backup);
    if (typeof window !== "undefined") {
      if ("Notification" in window) {
        setNotifPermission(Notification.permission);
      }
      const soundPref = localStorage.getItem(PIX_SOUND_KEY);
      if (soundPref === "0") setNotifSound(false);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker
          .register("/admin-sw.js", { scope: "/MfcgzQhVNZkBWLL" })
          .catch(() => {
            /* registro opcional */
          });
      }
    }
  }, []);

  const carregar = useCallback(
    async (sess: string, targetPeriodo?: AdminPeriodKey) => {
      setLoadingDash(true);
      setErro("");
      try {
        const data = await adminDashboard({
          data: { session: sess, periodo: targetPeriodo ?? periodo },
        });
        if (!data.success) {
          setErroLogin(data.message || "Sessão expirada — entre de novo");
          setSession(null);
          sessionStorage.removeItem(SESSION_KEY);
          setDash(null);
          return;
        }
        setDash(data);
        if (data.role === "vendedor") {
          setTab((current) =>
            current === "leads" ||
            current === "pagamento" ||
            current === "link" ||
            current === "manual"
              ? current
              : "leads",
          );
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Erro ao carregar painel";
        if (msg.includes("AUTH_REQUIRED") || /sess[aã]o admin inválida/i.test(msg)) {
          setErroLogin("Sessão inválida ou expirada — entre de novo");
          setSession(null);
          sessionStorage.removeItem(SESSION_KEY);
          setDash(null);
        } else {
          setErro(msg);
        }
      } finally {
        setLoadingDash(false);
      }
    },
    [periodo],
  );

  useEffect(() => {
    if (session) void carregar(session, periodo);
  }, [session, periodo, carregar]);

  const isAuthenticated = Boolean(dash && dash.success);

  useEffect(() => {
    if (!session || !isAuthenticated) return;
    let cancelled = false;

    const loadSeen = (): Set<string> => {
      try {
        const raw = localStorage.getItem(PIX_SEEN_IDS_KEY);
        if (!raw) return new Set();
        const parsed = JSON.parse(raw) as unknown;
        return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
      } catch {
        return new Set();
      }
    };

    const saveSeen = (set: Set<string>) => {
      try {
        localStorage.setItem(PIX_SEEN_IDS_KEY, JSON.stringify(Array.from(set).slice(-200)));
      } catch {
        // ignore storage quota errors
      }
    };

    const pollPix = async () => {
      if (cancelled || document.visibilityState !== "visible") return;
      try {
        const res = await adminListarNotificacoesPix({ data: { session } });
        if (cancelled || !res.success) return;
        const list = res.notificacoes;
        setNotificacoesPix(list);

        const seen = loadSeen();
        if (!pixInitRef.current) {
          for (const item of list) seen.add(item.id);
          saveSeen(seen);
          pixInitRef.current = true;
          return;
        }

        const novidades = list.filter((item) => !seen.has(item.id));
        if (novidades.length > 0) {
          for (const item of novidades) seen.add(item.id);
          saveSeen(seen);
          const maisRecente = novidades[0]!;
          setNotifUnread((c) => c + novidades.length);
          setNotifToast(maisRecente);
          if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = window.setTimeout(() => setNotifToast(null), 7000);

          if (notifSound) playPixChime();
          if (
            typeof window !== "undefined" &&
            "Notification" in window &&
            Notification.permission === "granted"
          ) {
            try {
              new Notification("Pix aprovado · Meu Atestado", {
                body: maisRecente.resumo,
                tag: maisRecente.id,
              });
            } catch {
              // ignore notification error on unsupported mobile browsers
            }
          }
          // Atualiza os cards automaticamente ao confirmar um Pix
          void carregar(session, periodo);
        }
      } catch {
        // polling errors stay silent
      }
    };

    void pollPix();
    const timer = window.setInterval(() => {
      void pollPix();
    }, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [session, isAuthenticated, notifSound, carregar, periodo]);

  useEffect(() => {
    if (!session || !isAuthenticated || typeof window === "undefined") return;
    let active = true;
    adminObterPushConfig({ data: { session } })
      .then((res) => {
        if (active && res.success) setPushDevicesCount(res.subscriptionsCount);
      })
      .catch(() => {
        /* silencioso */
      });

    if ("serviceWorker" in navigator && "PushManager" in window) {
      navigator.serviceWorker
        .getRegistration("/MfcgzQhVNZkBWLL")
        .then((reg) => reg?.pushManager.getSubscription())
        .then((sub) => {
          if (active) setPushSubscribed(Boolean(sub));
        })
        .catch(() => {
          /* silencioso */
        });
    }
    return () => {
      active = false;
    };
  }, [session, isAuthenticated]);

  async function ativarPushBrowser() {
    if (!session || typeof window === "undefined") return;
    setPushBusy(true);
    setPushFeedback("");
    try {
      const isStandalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        Boolean((window.navigator as unknown as { standalone?: boolean }).standalone);
      const isIos = /iPad|iPhone|iPod/i.test(navigator.userAgent);
      if (isIos && !isStandalone) {
        setPushFeedback(
          "No iPhone, toque em Compartilhar → Adicionar à Tela de Início e abra pelo ícone para ativar push.",
        );
        return;
      }

      if (!("Notification" in window) || !("serviceWorker" in navigator)) {
        setNotifPermission("unsupported");
        setPushFeedback("Este navegador não suporta notificações push.");
        return;
      }

      const result = await Notification.requestPermission();
      setNotifPermission(result);
      if (result !== "granted") {
        setPushFeedback("Permissão negada no navegador. Libere notificações nos Ajustes.");
        return;
      }

      const reg = await navigator.serviceWorker.register("/admin-sw.js", {
        scope: "/MfcgzQhVNZkBWLL",
      });
      await navigator.serviceWorker.ready;

      if (!("PushManager" in window) || !reg.pushManager) {
        setPushFeedback("Notificação local ativada (Push em 2º plano indisponível aqui).");
        return;
      }

      const cfg = await adminObterPushConfig({ data: { session } });
      if (!cfg.success || !cfg.publicKey) {
        setPushFeedback("Não foi possível obter a chave pública Push do servidor.");
        return;
      }

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
        });
      }

      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        setPushFeedback("Assinatura push incompleta neste dispositivo.");
        return;
      }

      const saved = await adminRegistrarPushSubscription({
        data: {
          session,
          subscription: {
            endpoint: json.endpoint,
            expirationTime: json.expirationTime ?? null,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          },
          userAgent: navigator.userAgent,
        },
      });
      if (saved.success) {
        setPushSubscribed(true);
        setPushDevicesCount(saved.subscriptionsCount);
        setPushFeedback("Push ativado neste dispositivo! Clique em Testar notificação.");
        setOkMsg("Notificações push ativadas para este dispositivo.");
      }
    } catch (err) {
      setPushFeedback(
        err instanceof Error ? err.message : "Erro ao ativar notificações push.",
      );
    } finally {
      setPushBusy(false);
    }
  }

  async function desativarPushBrowser() {
    if (!session || typeof window === "undefined") return;
    setPushBusy(true);
    setPushFeedback("");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/MfcgzQhVNZkBWLL");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe();
        const res = await adminRemoverPushSubscription({ data: { session, endpoint } });
        if (res.success) setPushDevicesCount(res.subscriptionsCount);
      }
      setPushSubscribed(false);
      setPushFeedback("Push desativado neste dispositivo.");
    } catch {
      setPushFeedback("Não foi possível desativar o push.");
    } finally {
      setPushBusy(false);
    }
  }

  async function testarNotificacaoPush() {
    if (!session) return;
    setPushBusy(true);
    setPushFeedback("");
    try {
      if (notifSound) playPixChime();
      const testeToast: PixNotifRow = {
        id: `test-${Date.now()}`,
        orderId: "teste",
        amount: 29.9,
        amountFormatted: "R$ 29,90",
        vendedorNome: "Teste do painel",
        clienteNome: "Simulação Pix",
        paidAt: new Date().toISOString(),
        resumo: "Venda aprovada! (teste) — R$ 29,90",
      };
      setNotifToast(testeToast);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setNotifToast(null), 6000);

      const res = await adminEnviarNotificacaoTeste({ data: { session } });
      if (res.success) {
        setPushDevicesCount(res.total);
        if (res.sent > 0) {
          setPushFeedback(`Notificação teste enviada para ${res.sent} dispositivo(s)!`);
        } else {
          setPushFeedback(
            "Toast local exibido. Para chegar na tela bloqueada, clique antes em Ativar Push.",
          );
        }
      }
    } catch (err) {
      setPushFeedback(err instanceof Error ? err.message : "Erro ao enviar teste.");
    } finally {
      setPushBusy(false);
    }
  }

  function alternarSomPix() {
    setNotifSound((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PIX_SOUND_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }

  function entrarComoVendedor(sellerSession: string, sellerNome: string) {
    if (!session) return;
    sessionStorage.setItem(OWNER_BACKUP_SESSION_KEY, session);
    setOwnerBackupSession(session);
    sessionStorage.setItem(SESSION_KEY, sellerSession);
    setSession(sellerSession);
    setTab("leads");
    setLeadModal(null);
    setNotifOpen(false);
    setOkMsg(`Você entrou no painel de ${sellerNome}.`);
  }

  function voltarAoMeuAdmin() {
    const backup = ownerBackupSession || sessionStorage.getItem(OWNER_BACKUP_SESSION_KEY);
    sessionStorage.removeItem(OWNER_BACKUP_SESSION_KEY);
    setOwnerBackupSession(null);
    if (!backup) return;
    sessionStorage.setItem(SESSION_KEY, backup);
    setSession(backup);
    setTab("equipe");
    setLeadModal(null);
    setOkMsg("Você voltou para o seu painel de administrador.");
  }

  useEffect(() => {
    if (!leadModal || !dash || !dash.success) return;
    const updated = dash.solicitacoes.find((s) => s.id === leadModal.id);
    if (updated) setLeadModal(updated);
    else setLeadModal(null);
  }, [dash]); // eslint-disable-line react-hooks/exhaustive-deps -- sync modal após reload

  const leads = useMemo(() => {
    if (!dash || !("success" in dash) || !dash.success) return [] as Lead[];
    const q = busca.trim().toLowerCase();
    return dash.solicitacoes.filter((s) => {
      if (filtroStatus !== "todos" && s.status !== filtroStatus) return false;
      if (!q) return true;
      return (
        s.paciente.toLowerCase().includes(q) ||
        s.cpf.includes(q.replace(/\D/g, "")) ||
        s.telefone.includes(q.replace(/\D/g, "")) ||
        s.email.toLowerCase().includes(q) ||
        s.cid.toLowerCase().includes(q) ||
        s.hospitalNome.toLowerCase().includes(q) ||
        (s.ultimaEtapaLabel || "").toLowerCase().includes(q)
      );
    });
  }, [dash, busca, filtroStatus]);

  async function onLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoadingLogin(true);
    setErroLogin("");
    try {
      const r = await adminLogin({ data: { email: loginEmail.trim(), senha } });
      if (!r.success) {
        setErroLogin(r.message);
        return;
      }
      sessionStorage.setItem(SESSION_KEY, r.session);
      setSession(r.session);
      setSenha("");
    } catch (err) {
      setErroLogin(err instanceof Error ? err.message : "Falha no login");
    } finally {
      setLoadingLogin(false);
    }
  }

  function logout() {
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(OWNER_BACKUP_SESSION_KEY);
    pixInitRef.current = false;
    setOwnerBackupSession(null);
    setSession(null);
    setDash(null);
    setNotificacoesPix([]);
    setNotifUnread(0);
    setNotifToast(null);
  }

  async function baixarPdfFinal(id: string) {
    if (!session) return;
    setBusyId(id);
    setErro("");
    try {
      const r = await adminGerarPdfFinal({ data: { session, id, somenteVisualizar: false } });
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
      await carregar(session);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao gerar PDF");
    } finally {
      setBusyId(null);
    }
  }

  function abrirPdfViewer(id: string) {
    window.open(`/MfcgzQhVNZkBWLL/pdf/${id}`, "_blank", "noopener,noreferrer");
  }

  async function marcar(id: string, status: "pago" | "entregue" | "preview" | "cancelado") {
    if (!session) return;
    setBusyId(id);
    try {
      await adminMarcarStatus({ data: { session, id, status } });
      await carregar(session);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao atualizar status");
    } finally {
      setBusyId(null);
    }
  }

  async function atribuirVendedorLead(id: string, vendedorId: string) {
    if (!session) return;
    setBusyId(id);
    setErro("");
    try {
      const r = await adminAtribuirVendedorLead({ data: { session, id, vendedorId } });
      if (!r.success) {
        setErro(r.message);
        return;
      }
      setOkMsg("Vendedor responsável atualizado.");
      setLeadModal((prev) =>
        prev && prev.id === id
          ? {
              ...prev,
              criadoPorId: vendedorId,
              criadoPorNome:
                vendedorId === "owner"
                  ? "Admin"
                  : rankingVendedores.find((v) => v.id === vendedorId)?.nome || prev.criadoPorNome,
            }
          : prev,
      );
      await carregar(session);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao atribuir vendedor");
    } finally {
      setBusyId(null);
    }
  }

  async function excluirLead(id: string, nome: string) {
    if (!session) return;
    const ok = window.confirm(
      `Excluir o lead de ${nome || "este cliente"}?\nEssa ação não pode ser desfeita.`,
    );
    if (!ok) return;
    setBusyId(id);
    setErro("");
    try {
      const r = await adminExcluirLead({ data: { session, id } });
      if (!r.success) {
        setErro(r.message);
        return;
      }
      if (leadModal?.id === id) setLeadModal(null);
      setOkMsg(`Lead ${nome || id} excluído.`);
      await carregar(session);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao excluir lead");
    } finally {
      setBusyId(null);
    }
  }

  async function revogarConsentimento(id: string, nome: string) {
    if (!session) return;
    const ok = window.confirm(
      `Revogar a autorização de contato de recuperação de ${nome || "este cliente"}?`,
    );
    if (!ok) return;
    setBusyId(id);
    setErro("");
    try {
      const result = await adminRevogarConsentimento({ data: { session, id } });
      if (!result.success) {
        setErro(result.message);
        return;
      }
      setOkMsg("Autorização de recuperação revogada.");
      await carregar(session);
      setLeadModal((current) =>
        current?.id === id ? { ...current, recuperacaoConsentida: false } : current,
      );
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao revogar autorização");
    } finally {
      setBusyId(null);
    }
  }

  async function revogarDocumentoLead(lead: Lead) {
    if (!session || !lead.tokenValidacao) return;
    const motivo = window.prompt(
      `Motivo da revogação do documento de ${lead.paciente}:`,
      "Revogado administrativamente",
    );
    if (!motivo || !motivo.trim()) return;
    setBusyId(lead.id);
    setErro("");
    try {
      const res = await adminRevogarDocumento({
        data: { session, tokenOrCode: lead.tokenValidacao, motivo: motivo.trim() },
      });
      if (!res.success) {
        setErro(res.message);
        return;
      }
      setOkMsg(`Documento ${res.documentCode} revogado no portal de verificação.`);
      await carregar(session);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao revogar documento");
    } finally {
      setBusyId(null);
    }
  }

  if (!session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0f172a] px-4">
        <form
          onSubmit={onLogin}
          className="w-full max-w-sm rounded-2xl border border-white/10 bg-white p-8 shadow-2xl"
        >
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
            Meu Atestado
          </p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">Painel admin</h1>
          <p className="mt-2 text-sm text-slate-500">
            Clientes, faturamento, triagem e entrega de PDF.
          </p>
          <label className="mt-6 block text-sm font-medium text-slate-700">
            E-mail (para vendedores)
            <input
              type="email"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-slate-900 outline-none focus:ring-2 focus:ring-[#00995D]/30"
              placeholder="Deixe vazio se for administrador"
            />
          </label>
          <label className="mt-4 block text-sm font-medium text-slate-700">
            Senha
            <input
              type="password"
              autoFocus
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-slate-900 outline-none focus:ring-2 focus:ring-[#00995D]/30"
              placeholder="••••••••"
            />
          </label>
          {erroLogin ? <p className="mt-3 text-sm text-red-600">{erroLogin}</p> : null}
          <button
            type="submit"
            disabled={loadingLogin || !senha}
            className="mt-6 w-full rounded-lg bg-[#00995D] py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {loadingLogin ? "Entrando…" : "Entrar"}
          </button>
        </form>
      </div>
    );
  }

  const isOwner = !dash || !dash.success || dash.role !== "vendedor";
  const currentUser = dash && dash.success ? dash.user : null;
  const comissaoLabelCurto =
    currentUser?.comissaoTipo === "fixo_por_venda"
      ? `${formatarPreco(currentUser.comissaoFixaPorVenda ?? 0)}/venda`
      : currentUser?.comissaoTipo === "percentual_liquido"
        ? `${currentUser.comissaoPct}% líq.`
        : `${currentUser?.comissaoPct ?? 0}%`;
  const stats = dash && "stats" in dash && dash.success ? dash.stats : null;
  const charts = dash && "charts" in dash && dash.success ? dash.charts : null;
  const alertas = dash && "alertas" in dash && dash.success ? dash.alertas : [];
  const eventosRecentes =
    dash && "eventosRecentes" in dash && dash.success ? dash.eventosRecentes : [];
  const rankingVendedores =
    dash && "rankingVendedores" in dash && dash.success ? dash.rankingVendedores : [];

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {notifToast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-3 right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 rounded-2xl border border-emerald-200 bg-white p-3.5 shadow-2xl ring-1 ring-emerald-500/20 sm:left-auto sm:right-4 sm:top-4 sm:w-[340px] sm:p-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#00995D]">
                Pix confirmado agora
              </p>
              <p className="mt-0.5 text-sm font-bold text-slate-900">{notifToast.resumo}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Cliente: {notifToast.clienteNome} · {formatarData(notifToast.paidAt)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNotifToast(null)}
              className="rounded-md px-1.5 py-0.5 text-xs font-semibold text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              ✕
            </button>
          </div>
        </div>
      ) : null}

      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-col gap-2.5 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-4 sm:py-4">
          <div className="flex items-center justify-between gap-2 sm:block">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
                Meu Atestado {isOwner ? "" : "· Área do vendedor"}
              </p>
              <h1 className="truncate text-base font-bold sm:text-lg">
                {isOwner ? "Painel operacional" : `Olá, ${currentUser?.nome || "Vendedor"}`}
              </h1>
              {!isOwner && currentUser ? (
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 sm:text-xs">
                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-700">
                    Perfil: Vendedor
                  </span>
                  <span className="truncate">
                    {currentUser.email}
                    {currentUser.comissaoPct > 0 || (currentUser.comissaoFixaPorVenda ?? 0) > 0
                      ? ` · Ganho ${comissaoLabelCurto}`
                      : ""}
                  </span>
                </div>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setNotifUnread(0);
                }}
                className="relative rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 sm:px-3 sm:py-2 sm:text-sm"
              >
                Notificações
                {notifUnread > 0 ? (
                  <span className="ml-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-[#00995D] px-1 text-[10px] font-bold text-white sm:min-w-[20px] sm:px-1.5 sm:text-[11px]">
                    {notifUnread}
                  </span>
                ) : null}
              </button>
              {notifOpen ? (
                <div className="fixed left-3 right-3 top-[max(5.5rem,calc(env(safe-area-inset-top)+5.5rem))] z-50 rounded-xl border border-slate-200 bg-white p-3 shadow-2xl sm:absolute sm:left-auto sm:right-0 sm:top-12 sm:w-[360px]">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wide text-slate-700">
                        Pix confirmados
                      </span>
                      <span className="ml-1.5 text-[10px] font-medium text-slate-400">
                        ({pushDevicesCount} disp.)
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={alternarSomPix}
                        className="rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                      >
                        Som: {notifSound ? "On" : "Off"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="rounded-md px-1.5 py-0.5 text-xs text-slate-400 hover:bg-slate-100 sm:hidden"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {!pushSubscribed ? (
                      <button
                        type="button"
                        disabled={pushBusy}
                        onClick={() => void ativarPushBrowser()}
                        className="flex-1 rounded-lg bg-[#00995D] px-2.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                      >
                        {pushBusy ? "Ativando…" : "Ativar Push no aparelho"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={pushBusy}
                        onClick={() => void desativarPushBrowser()}
                        className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                      >
                        Push ativo ✓
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={() => void testarNotificacaoPush()}
                      className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {pushBusy ? "Enviando…" : "Testar notificação"}
                    </button>
                  </div>

                  {pushFeedback ? (
                    <p className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] leading-snug text-emerald-900">
                      {pushFeedback}
                    </p>
                  ) : null}

                  {notificacoesPix.length === 0 ? (
                    <p className="py-5 text-center text-xs text-slate-400">
                      Nenhum Pix confirmado ainda.
                    </p>
                  ) : (
                    <ul className="mt-2 max-h-64 space-y-1.5 overflow-y-auto text-xs sm:max-h-72">
                      {notificacoesPix.map((n) => (
                        <li
                          key={n.id}
                          className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2"
                        >
                          <p className="font-semibold text-slate-900">{n.resumo}</p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {n.clienteNome} · {formatarData(n.paidAt)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              disabled={pushBusy}
              onClick={() => void testarNotificacaoPush()}
              className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 sm:px-3 sm:py-2 sm:text-sm"
            >
              {pushBusy ? "Enviando…" : "Testar notificação"}
            </button>
            {isOwner ? (
              <a
                href={
                  typeof window !== "undefined" && window.location.hostname === "localhost"
                    ? "http://localhost:8082/"
                    : (import.meta.env.VITE_CRM_URL || "/crm")
                }
                target="_blank"
                rel="noreferrer"
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 sm:px-3 sm:py-2 sm:text-sm"
              >
                CRM ↗
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => session && carregar(session, periodo)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 sm:px-3 sm:py-2 sm:text-sm"
            >
              Atualizar
            </button>
            <button
              type="button"
              onClick={logout}
              className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:opacity-90 sm:px-3 sm:py-2 sm:text-sm"
            >
              Sair
            </button>
          </div>
        </div>
      </header>

      {ownerBackupSession && !isOwner ? (
        <div className="border-b border-indigo-200 bg-indigo-600 text-white">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
            <span>
              Modo visualização · Você está no painel de{" "}
              <strong>{currentUser?.nome || "Vendedor"}</strong> ({currentUser?.email})
            </span>
            <button
              type="button"
              onClick={voltarAoMeuAdmin}
              className="rounded-lg bg-white px-3 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-50"
            >
              Voltar ao meu Admin
            </button>
          </div>
        </div>
      ) : null}

      <main className="mx-auto max-w-7xl px-3 py-4 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-4 sm:py-6">
        <div className="mb-4 flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-3 shadow-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 sm:text-xs">
              Período das operações ({labelAdminPeriod(periodo)})
            </p>
            <p className="text-[11px] text-slate-400">
              Apenas pagamentos Pix confirmados (horário de Brasília).
            </p>
          </div>
          <div className="flex w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-0.5 sm:w-auto">
            {ADMIN_PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setPeriodo(opt.key)}
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition sm:px-3 ${
                  periodo === opt.key
                    ? "bg-[#00995D] text-white shadow-sm"
                    : "text-slate-600 hover:bg-white hover:text-slate-900"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        {erro ? (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {erro}
          </div>
        ) : null}

        {isOwner && dash && "durableStorage" in dash && dash.durableStorage === false ? (
          <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <strong>Atenção:</strong> Redis ainda não foi detectado neste deploy.
            <p className="mt-1 text-xs leading-relaxed">
              Em produção, o Redis mantém dados compartilhados entre instâncias da Vercel. Sem ele,
              links e registros podem não persistir; limites de login e confirmação de pagamentos
              também dependem desse armazenamento.
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
              <li>
                Nomes exatos: <code>UPSTASH_REDIS_REST_URL</code> e{" "}
                <code>UPSTASH_REDIS_REST_TOKEN</code>
              </li>
              <li>Ambiente: Production (não só Preview)</li>
              <li>Depois de salvar as vars, faça Redeploy</li>
            </ul>
          </div>
        ) : null}

        {okMsg ? (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {okMsg}
          </div>
        ) : null}

        {isOwner ? (
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4 2xl:grid-cols-8">
            {[
              {
                l: "Vendido bruto hoje",
                v: stats ? formatarPreco(stats.vendidoBrutoHoje ?? stats.faturamentoHoje) : "—",
                sub: `${stats?.vendasPagasHojeQtd ?? 0} Pix confirmado(s)`,
                accent: "text-[#00995D]",
              },
              {
                l: `Faturamento (${labelAdminPeriod(periodo)})`,
                v: stats ? formatarPreco(stats.faturamentoBruto) : "—",
                sub: `${stats?.pedidosPixPagos ?? 0} Pix pago(s)`,
              },
              {
                l: "Comissão equipe",
                v: stats ? formatarPreco(stats.comissaoValor ?? 0) : "—",
                sub: stats ? `Hoje ${formatarPreco(stats.comissaoHojeValor ?? 0)}` : "",
                accent: "text-amber-700",
              },
              {
                l: "Seu líquido",
                v: stats ? formatarPreco(stats.faturamentoLiquido) : "—",
                sub: stats ? `Hoje ${formatarPreco(stats.liquidoHoje ?? 0)}` : "",
                accent: "text-emerald-800",
              },
              {
                l: "Solicitações",
                v: stats?.totalPreviews ?? "—",
                sub: `${stats?.previewsHoje ?? 0} hoje`,
              },
              {
                l: "Pendentes",
                v: stats?.pendentes ?? "—",
                sub: `${stats?.pagamentosPendentes ?? 0} Pix pend.`,
              },
              {
                l: "Pagos (Pix)",
                v: stats?.pagos ?? "—",
                sub: `${stats?.conversaoPct ?? 0}% conv.`,
              },
              {
                l: "Ticket médio",
                v: stats ? formatarPreco(stats.ticketMedio) : "—",
                sub: `${stats?.cancelados ?? 0} cancel. / ${stats?.pagamentosFalhos ?? 0} falha`,
              },
            ].map((c) => (
              <div key={c.l} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 sm:text-[11px]">
                  {c.l}
                </p>
                <p
                  className={`mt-1 text-lg font-bold tabular-nums tracking-tight sm:text-2xl ${c.accent ?? "text-slate-900"}`}
                >
                  {loadingDash ? "…" : c.v}
                </p>
                {c.sub ? <p className="mt-0.5 truncate text-[11px] text-slate-500 sm:text-xs">{c.sub}</p> : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-3 xl:grid-cols-6">
            {[
              {
                l: "Vendido bruto hoje",
                v: stats ? formatarPreco(stats.vendidoBrutoHoje ?? stats.faturamentoHoje) : "—",
                sub: `${stats?.vendasPagasHojeQtd ?? 0} Pix confirmado(s)`,
                accent: "text-[#00995D]",
              },
              {
                l: `Sua comissão (${comissaoLabelCurto})`,
                v: stats ? formatarPreco(stats.comissaoValor ?? 0) : "—",
                sub: stats ? `Hoje ${formatarPreco(stats.comissaoHojeValor ?? 0)}` : "",
                accent: "text-amber-700",
              },
              {
                l: `Vendido (${labelAdminPeriod(periodo)})`,
                v: stats ? formatarPreco(stats.faturamentoBruto) : "—",
                sub: `${stats?.pagos ?? 0} Pix pago(s)`,
              },
              {
                l: "Pendentes",
                v: (stats?.pendentes ?? 0) + (stats?.pagamentosPendentes ?? 0),
                sub: `${stats?.pagamentosPendentes ?? 0} Pix aguard.`,
              },
              {
                l: "Meus clientes",
                v: stats?.totalPreviews ?? "—",
                sub: `${stats?.previewsHoje ?? 0} hoje`,
              },
              {
                l: "Links pagos",
                v: stats ? `${stats.linksPagos ?? 0}/${stats.linksGerados ?? 0}` : "—",
                sub: stats ? `Ticket ${formatarPreco(stats.ticketMedio)}` : "",
              },
            ].map((c) => (
              <div key={c.l} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 sm:text-[11px]">
                  {c.l}
                </p>
                <p
                  className={`mt-1 text-lg font-bold tabular-nums tracking-tight sm:text-2xl ${c.accent ?? "text-slate-900"}`}
                >
                  {loadingDash ? "…" : c.v}
                </p>
                {c.sub ? <p className="mt-0.5 truncate text-[11px] text-slate-500 sm:text-xs">{c.sub}</p> : null}
              </div>
            ))}
          </div>
        )}

        <section className="mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Ranking dos vendedores</h2>
              <p className="text-xs text-slate-500">
                Classificação baseada apenas em pagamentos Pix confirmados ({labelAdminPeriod(periodo)}).
              </p>
            </div>
          </div>
          {rankingVendedores.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">Nenhum vendedor cadastrado ainda.</p>
          ) : (
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {rankingVendedores.map((row) => (
                <div
                  key={row.id}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 ${
                    row.isCurrentUser
                      ? "border-[#00995D]/50 bg-emerald-50/70"
                      : "border-slate-200 bg-slate-50/60"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold tabular-nums ${rankBadgeClass(row.posicao)}`}
                    >
                      #{row.posicao}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {row.nome}
                        {row.isCurrentUser ? (
                          <span className="ml-1.5 rounded-full bg-[#00995D] px-1.5 py-0.5 text-[10px] font-bold text-white">
                            Você
                          </span>
                        ) : null}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {row.vendasPagasQtd} Pix pago(s) · Hoje{" "}
                        <strong>{formatarPreco(row.vendidoBrutoHoje)}</strong>
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <p className="text-sm font-bold text-[#00995D]">
                      {formatarPreco(row.vendasPagasTotal)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {charts ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-3">
                <h2 className="text-sm font-bold text-slate-900">Faturamento (14 dias)</h2>
                <p className="text-xs text-slate-500">Receita bruta por dia</p>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={charts.receitaPorDia}
                    margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="fillFat" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#00995D" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="#00995D" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                    <YAxis tick={{ fontSize: 11 }} stroke="#94a3b8" width={48} />
                    <Tooltip
                      formatter={(v: number) => [formatarPreco(Number(v) || 0), "Receita"]}
                      contentStyle={{ borderRadius: 8, borderColor: "#e2e8f0", fontSize: 12 }}
                    />
                    <Area
                      type="monotone"
                      dataKey="bruto"
                      stroke="#00995D"
                      strokeWidth={2}
                      fill="url(#fillFat)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-3">
                <h2 className="text-sm font-bold text-slate-900">Triagem do funil</h2>
                <p className="text-xs text-slate-500">
                  Sessões únicas por etapa, após consentimento
                </p>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.funil} margin={{ top: 8, right: 8, left: 0, bottom: 24 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="etapa" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                    <YAxis tick={{ fontSize: 11 }} stroke="#94a3b8" width={36} />
                    <Tooltip
                      formatter={(v: number) => [v, "Acessos"]}
                      labelFormatter={(_, payload) => {
                        const row = payload?.[0]?.payload as
                          { label?: string; descricao?: string } | undefined;
                        return row?.label
                          ? `${row.label}${row.descricao ? ` — ${row.descricao}` : ""}`
                          : "";
                      }}
                      contentStyle={{ borderRadius: 8, borderColor: "#e2e8f0", fontSize: 12 }}
                    />
                    <Bar dataKey="acessos" fill="#0f766e" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                Passe o mouse na barra para ver o nome da etapa. Sessões inativas aguardam 30 min.
              </p>
            </div>
          </div>
        ) : null}

        {charts ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900">Origem das sessões</h2>
              <p className="mt-1 text-xs text-slate-500">
                UTM ou domínio de referência, sem URL completa
              </p>
              {charts.origens.length ? (
                <ul className="mt-3 space-y-2">
                  {charts.origens.map((origem) => (
                    <li
                      key={origem.origem}
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      <span className="truncate text-slate-700">{origem.origem}</span>
                      <strong className="tabular-nums text-slate-900">{origem.sessoes}</strong>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-sm text-slate-400">
                  Sem sessões consentidas neste período.
                </p>
              )}
            </section>
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900">
                Última etapa das sessões inativas
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Estimativa baseada em 30 minutos sem atividade; não representa abandono confirmado.
              </p>
              {charts.sessoesInativasPorEtapa.length ? (
                <ul className="mt-3 space-y-2">
                  {charts.sessoesInativasPorEtapa.map((etapa) => (
                    <li
                      key={etapa.etapa}
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      <span className="truncate text-slate-700">{etapa.label}</span>
                      <strong className="tabular-nums text-slate-900">{etapa.qtd}</strong>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-sm text-slate-400">Nenhuma sessão inativa registrada.</p>
              )}
            </section>
          </div>
        ) : null}

        {isOwner && dash && dash.success ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900">Alertas operacionais</h2>
              {alertas.length > 0 ? (
                <ul className="mt-2.5 space-y-2">
                  {alertas.map((alerta) => (
                    <li
                      key={alerta.id}
                      className={`rounded-lg border px-3 py-2 text-xs ${
                        alerta.nivel === "critical"
                          ? "border-red-200 bg-red-50 text-red-900"
                          : alerta.nivel === "warning"
                            ? "border-amber-200 bg-amber-50 text-amber-900"
                            : "border-sky-200 bg-sky-50 text-sky-900"
                      }`}
                    >
                      <strong className="block">{alerta.titulo}</strong>
                      <span className="mt-0.5 block opacity-90">{alerta.descricao}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-slate-400">Nenhum alerta operacional no momento.</p>
              )}
            </section>
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900">Eventos recentes</h2>
              {eventosRecentes.length > 0 ? (
                <ul className="mt-2.5 max-h-40 space-y-1.5 overflow-y-auto text-xs">
                  {eventosRecentes.slice(0, 10).map((ev) => (
                    <li
                      key={ev.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50 px-2.5 py-1.5"
                    >
                      <span className="truncate text-slate-700">{ev.resumo}</span>
                      <span className="shrink-0 text-[11px] text-slate-400">
                        {formatarData(ev.em)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-slate-400">
                  Eventos operacionais recentes aparecerão aqui.
                </p>
              )}
            </section>
          </div>
        ) : null}

        <div className="mt-5 flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 sm:mt-6 sm:flex-wrap sm:overflow-visible sm:pb-0">
          {(isOwner
            ? ([
                ["leads", `Clientes (${leads.length})`],
                ["equipe", "Equipe / Acessos"],
                ["caixa", "Fechamento de Caixa"],
                ["x1", "Vendas X1"],
                ["financeiro", "Financeiro"],
                ["link", "Link cliente"],
                ["pagamento", "Link pagar"],
                ["manual", "Criar manual"],
                ["cid", "Classificação CID"],
                ["vendas", "Central de Vendas X1"],
                ["integracoes", "Integrações & WhatsApp"],
                ["logs", "Logs"],
                ["acessos", `Triagem (${stats?.totalAcessos ?? 0})`],
              ] as const)
            : ([
                ["leads", `Meus clientes (${leads.length})`],
                ["pagamento", "Link pagar"],
                ["link", "Link cliente"],
                ["manual", "Criar manual"],
              ] as const)
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`shrink-0 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold sm:px-4 sm:text-sm ${
                tab === id ? "bg-[#00995D] text-white" : "border bg-white text-slate-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "link" && session ? <FormularioLinkCliente session={session} /> : null}

        {tab === "pagamento" && session ? (
          <FormularioLinkPagamento session={session} isOwner={isOwner} />
        ) : null}

        {isOwner && tab === "equipe" && session ? (
          <AdminTeamGateway
            session={session}
            periodo={periodo}
            onPeriodoChange={setPeriodo}
            onEntrarComoVendedor={entrarComoVendedor}
          />
        ) : null}

        {isOwner && tab === "caixa" && session ? <AdminCashClosing session={session} /> : null}

        {isOwner && tab === "cid" && session ? <AdminCidManager session={session} /> : null}

        {isOwner && tab === "vendas" && session ? <AdminSalesCenter session={session} /> : null}

        {isOwner && tab === "x1" && session ? <AdminX1SalesManager session={session} /> : null}

        {isOwner && tab === "financeiro" && session ? (
          <AdminFinancialDashboard session={session} />
        ) : null}

        {isOwner && tab === "integracoes" && session ? (
          <AdminIntegrationsHealth session={session} />
        ) : null}

        {isOwner && tab === "logs" && session ? <AdminLogsTab session={session} /> : null}

        {tab === "manual" && session ? (
          <FormularioManual
            session={session}
            editingLead={editingLead}
            onCancelEdit={() => {
              setEditingLead(null);
              setTab("leads");
            }}
            onDone={async (msg) => {
              setOkMsg(msg);
              setErro("");
              setEditingLead(null);
              setTab("leads");
              await carregar(session);
            }}
            onError={(msg) => {
              setOkMsg("");
              setErro(msg);
            }}
          />
        ) : null}

        {tab === "leads" ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar nome, CPF, telefone, etapa…"
                className="min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
              />
              <select
                value={filtroStatus}
                onChange={(e) => setFiltroStatus(e.target.value as typeof filtroStatus)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
              >
                <option value="todos">Todos os status</option>
                <option value="preview">Pendente / prévia</option>
                <option value="pago">Pago</option>
                <option value="entregue">Entregue</option>
                <option value="cancelado">Cancelado</option>
              </select>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-3 font-semibold">Quando</th>
                      <th className="px-3 py-3 font-semibold">Cliente</th>
                      <th className="px-3 py-3 font-semibold">Hospital</th>
                      <th className="px-3 py-3 font-semibold">Dias</th>
                      <th className="px-3 py-3 font-semibold">Valor</th>
                      <th className="px-3 py-3 font-semibold">Status</th>
                      <th className="px-3 py-3 font-semibold">Parou em</th>
                      <th className="px-3 py-3 font-semibold">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leads.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-12 text-center text-slate-400">
                          Nenhum cliente encontrado.
                        </td>
                      </tr>
                    ) : (
                      leads.map((s) => {
                        const zap = linkZapLead(s);
                        return (
                          <tr
                            key={s.id}
                            className="cursor-pointer border-t border-slate-100 hover:bg-slate-50/80"
                            onClick={() => setLeadModal(s)}
                          >
                            <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
                              {formatarData(s.criadoEm)}
                            </td>
                            <td className="px-3 py-3">
                              <div className="font-semibold text-slate-900">{s.paciente}</div>
                              <div className="text-xs text-slate-500">{s.cpfMascarado}</div>
                              {isOwner && s.criadoPorId && s.criadoPorId !== "owner" ? (
                                <span className="mt-0.5 inline-flex rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                                  Vendedor: {s.criadoPorNome}
                                </span>
                              ) : null}
                            </td>
                            <td className="px-3 py-3 text-slate-700">
                              <div>{s.hospitalNome}</div>
                              {s.temPdf ? (
                                <div className="text-xs text-emerald-700">Prévia pronta</div>
                              ) : (
                                <div className="text-xs text-amber-600">Sem prévia</div>
                              )}
                            </td>
                            <td className="px-3 py-3 tabular-nums text-slate-700">
                              {s.diasAfastamento || "—"}
                            </td>
                            <td className="px-3 py-3 font-semibold tabular-nums text-[#00995D]">
                              {s.temPdf || s.diasAfastamento ? s.valorFormatado : "—"}
                            </td>
                            <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                              <select
                                aria-label={`Status de ${s.paciente}`}
                                disabled={busyId === s.id}
                                value={s.status}
                                onChange={(e) =>
                                  void marcar(
                                    s.id,
                                    e.target.value as "preview" | "pago" | "entregue" | "cancelado",
                                  )
                                }
                                className={`cursor-pointer rounded-full border-0 px-2.5 py-1 text-[11px] font-semibold outline-none ${statusClass(s.status)}`}
                              >
                                <option value="preview">Pendente / prévia</option>
                                <option value="pago">Pago</option>
                                <option value="entregue">Entregue</option>
                                <option value="cancelado">Cancelado</option>
                              </select>
                            </td>
                            <td className="px-3 py-3">
                              <div className="font-medium text-slate-800">
                                {s.ultimaEtapaLabel || "—"}
                              </div>
                              {s.ultimaEtapaDescricao ? (
                                <div className="max-w-[160px] truncate text-[11px] text-slate-400">
                                  {s.ultimaEtapaDescricao}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                              <div className="flex flex-wrap gap-1">
                                <button
                                  type="button"
                                  disabled={!s.temPdf}
                                  onClick={() => abrirPdfViewer(s.id)}
                                  title={s.temPdf ? "Visualizar PDF" : "Sem prévia"}
                                  className="rounded-md bg-[#00995D] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
                                >
                                  Ver PDF
                                </button>
                                {zap ? (
                                  <a
                                    href={zap}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="rounded-md bg-[#25D366] px-2 py-1 text-[11px] font-semibold text-white"
                                  >
                                    Zap
                                  </a>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={busyId === s.id}
                                  onClick={() => excluirLead(s.id, s.paciente)}
                                  className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-40"
                                >
                                  Excluir
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {leadModal ? (
              <LeadDetailModal
                lead={leadModal}
                session={session!}
                busy={busyId === leadModal.id}
                isOwner={isOwner}
                vendedores={rankingVendedores.map((r) => ({ id: r.id, nome: r.nome }))}
                onAtribuirVendedor={(vendedorId) => atribuirVendedorLead(leadModal.id, vendedorId)}
                onEditarDocumento={() => {
                  setEditingLead(leadModal);
                  setLeadModal(null);
                  setTab("manual");
                }}
                onClose={() => setLeadModal(null)}
                onVerPdf={() => abrirPdfViewer(leadModal.id)}
                onBaixar={() => baixarPdfFinal(leadModal.id)}
                onMarcarPendente={() => marcar(leadModal.id, "preview")}
                onMarcarPago={() => marcar(leadModal.id, "pago")}
                onMarcarEntregue={() => marcar(leadModal.id, "entregue")}
                onMarcarCancelado={() => marcar(leadModal.id, "cancelado")}
                onRevogarDocumento={() => void revogarDocumentoLead(leadModal)}
                onExcluir={() => excluirLead(leadModal.id, leadModal.paciente)}
                onRevogarConsentimento={() =>
                  revogarConsentimento(leadModal.id, leadModal.paciente)
                }
              />
            ) : null}
          </div>
        ) : null}

        {tab === "acessos" ? (
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-bold">Caminho da triagem</h2>
              <p className="text-xs text-slate-500">
                Eventos pseudônimos registrados após consentimento e removidos após 60 dias.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Quando</th>
                    <th className="px-4 py-3 font-semibold">Página / etapa</th>
                    <th className="px-4 py-3 font-semibold">Rota</th>
                    <th className="px-4 py-3 font-semibold">Sessão anônima</th>
                    <th className="px-4 py-3 font-semibold">Origem</th>
                  </tr>
                </thead>
                <tbody>
                  {dash && dash.success && dash.acessos.length > 0 ? (
                    dash.acessos.map((a: AcessoRow) => {
                      const aberto = acessoAberto === a.id;
                      return (
                        <Fragment key={a.id}>
                          <tr
                            className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${aberto ? "bg-teal-50/50" : ""}`}
                            onClick={() => setAcessoAberto(aberto ? null : a.id)}
                          >
                            <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                              {formatarData(a.em)}
                            </td>
                            <td className="px-4 py-3 font-medium text-slate-900">{a.etapaLabel}</td>
                            <td className="px-4 py-3 font-mono text-xs text-slate-500">{a.path}</td>
                            <td className="px-4 py-3 font-mono text-xs text-slate-500">
                              {a.sessionHash.slice(0, 10)}
                            </td>
                            <td className="px-4 py-3 text-slate-500">{a.origem}</td>
                          </tr>
                          {aberto ? (
                            <tr className="border-t border-teal-100 bg-slate-50">
                              <td colSpan={5} className="px-4 py-3 text-sm text-slate-700">
                                <strong>{a.etapaLabel}</strong>
                                {a.etapaDescricao ? ` — ${a.etapaDescricao}` : ""}
                                <span className="mt-1 block text-xs text-slate-500">
                                  Rota técnica: {a.path}
                                  {a.step ? ` · step=${a.step}` : ""}
                                </span>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                        Nenhum acesso registrado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}

const LINK_INICIAL = {
  hospitalId: HOSPITALS.find((h) => h.name === "Unimed")?.id ?? HOSPITALS[0]?.id ?? "",
  nome: "",
  cpf: "",
  dataNascimento: "",
  cidade: "",
  uf: "SP",
  telefone: "",
  email: "",
  slug: "",
  colar: "",
};

/** Tenta extrair nome / CPF / nasc / cidade de texto colado do WhatsApp */
function parseColaCliente(texto: string) {
  const linhas = texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let nome = "";
  let cpf = "";
  let dataNascimento = "";
  let cidade = "";
  let telefone = "";

  for (const linha of linhas) {
    const soDigitos = linha.replace(/\D/g, "");
    if (!cpf && soDigitos.length === 11 && !linha.includes("@")) {
      if (/^[\d.\-\s]+$/.test(linha) && soDigitos.length === 11) {
        cpf = soDigitos;
        continue;
      }
    }
    if (!dataNascimento) {
      const dataMatch = linha.match(/(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{2}-\d{2})/);
      if (dataMatch) {
        dataNascimento = normalizarDataNascConvite(dataMatch[1]!);
        continue;
      }
    }
    if (!telefone && soDigitos.length >= 10 && soDigitos.length <= 13) {
      if (cpf && soDigitos.length >= 10 && soDigitos !== cpf) {
        telefone = soDigitos.slice(-11);
        continue;
      }
    }
    if (!nome && /[a-zA-ZÀ-ÿ]{2,}/.test(linha) && !/^\d/.test(linha) && soDigitos.length < 8) {
      if (linha.split(/\s+/).length >= 2 && !cidade) {
        nome = linha;
        continue;
      }
      if (!cidade && linha.split(/\s+/).length <= 4) {
        cidade = linha;
        continue;
      }
    }
    if (nome && !cidade && /[a-zA-ZÀ-ÿ]/.test(linha) && soDigitos.length < 5) {
      cidade = linha;
    }
  }

  if (!cidade) {
    for (const linha of linhas) {
      if (linha === nome) continue;
      const soDigitos = linha.replace(/\D/g, "");
      if (/[a-zA-ZÀ-ÿ]/.test(linha) && soDigitos.length < 5 && linha.split(/\s+/).length <= 3) {
        cidade = linha;
        break;
      }
    }
  }

  return { nome, cpf, dataNascimento, cidade, telefone };
}

function FormularioLinkCliente({ session }: { session: string }) {
  const [form, setForm] = useState(LINK_INICIAL);
  const [url, setUrl] = useState("");
  const [msgZap, setMsgZap] = useState("");
  const [copiado, setCopiado] = useState<"link" | "msg" | "">("");
  const [erroLocal, setErroLocal] = useState("");
  const [busy, setBusy] = useState(false);
  const [lista, setLista] = useState<Array<{ slug: string; atualizadoEm: string; nome?: string }>>(
    [],
  );

  function set<K extends keyof typeof LINK_INICIAL>(k: K, v: (typeof LINK_INICIAL)[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function carregarLista() {
    try {
      const r = await adminListarConvites({ data: { session } });
      if (r.success) {
        setLista(
          r.items.map((it) => ({
            slug: it.slug,
            atualizadoEm: it.atualizadoEm,
            nome: it.convite.nome,
          })),
        );
      }
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    void carregarLista();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  function aplicarCola() {
    const p = parseColaCliente(form.colar);
    const hosp = getHospitalById(form.hospitalId)?.name;
    setForm((f) => {
      const nome = p.nome || f.nome;
      const slug = f.slug.trim() || sugerirSlugConvite(nome, hosp);
      return {
        ...f,
        nome,
        cpf: p.cpf ? mascaraCpf(p.cpf) : f.cpf,
        dataNascimento: p.dataNascimento || f.dataNascimento,
        cidade: p.cidade || f.cidade,
        uf: p.cidade?.toLowerCase().includes("paulo") ? "SP" : f.uf,
        telefone: p.telefone ? mascaraTelefone(p.telefone) : f.telefone,
        slug,
      };
    });
  }

  function onNomeBlur() {
    if (form.slug.trim()) return;
    const hosp = getHospitalById(form.hospitalId)?.name;
    set("slug", sugerirSlugConvite(form.nome, hosp));
  }

  async function gerar(e: React.FormEvent) {
    e.preventDefault();
    setErroLocal("");
    setCopiado("");
    if (!form.hospitalId) {
      setErroLocal("Selecione o hospital.");
      return;
    }
    if (!form.nome.trim() && !form.cpf.replace(/\D/g, "")) {
      setErroLocal("Informe pelo menos nome ou CPF.");
      return;
    }
    const slug =
      form.slug.trim() || sugerirSlugConvite(form.nome, getHospitalById(form.hospitalId)?.name);
    if (!slug) {
      setErroLocal("Defina o link amigável (ex: gabriela-teste-upa).");
      return;
    }

    setBusy(true);
    try {
      const r = await adminSalvarConvite({
        data: {
          session,
          slug,
          convite: {
            hospitalId: form.hospitalId,
            nome: form.nome,
            cpf: form.cpf,
            dataNascimento: form.dataNascimento,
            cidade: form.cidade,
            uf: form.uf,
            telefone: form.telefone,
            email: form.email,
          },
        },
      });
      if (!r.success) {
        setErroLocal(r.message);
        return;
      }
      const base =
        typeof window !== "undefined" ? window.location.origin : "https://www.meuatestado.co";
      const link = montarUrlConviteAmigavel(base, r.slug);
      const zap = mensagemWhatsAppConvite(form.nome, link);
      setForm((f) => ({ ...f, slug: r.slug }));
      setUrl(link);
      setMsgZap(zap);
      await carregarLista();
    } catch (err) {
      setErroLocal(err instanceof Error ? err.message : "Falha ao salvar o link");
    } finally {
      setBusy(false);
    }
  }

  async function copiar(texto: string, tipo: "link" | "msg") {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(tipo);
      setTimeout(() => setCopiado(""), 2000);
    } catch {
      setErroLocal("Não foi possível copiar. Selecione o texto manualmente.");
    }
  }

  function abrirWhatsApp() {
    const tel = form.telefone.replace(/\D/g, "");
    const wa = tel.length >= 10 ? (tel.startsWith("55") ? tel : `55${tel}`) : "";
    const text = encodeURIComponent(msgZap || mensagemWhatsAppConvite(form.nome, url));
    window.open(
      wa ? `https://wa.me/${wa}?text=${text}` : `https://wa.me/?text=${text}`,
      "_blank",
      "noopener,noreferrer",
    );
  }

  return (
    <form
      onSubmit={(e) => void gerar(e)}
      className="mt-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
    >
      <h2 className="text-lg font-bold text-slate-900">Link personalizado pro cliente</h2>
      <p className="mt-1 text-sm text-slate-500">
        Defina um endereço curto (ex:{" "}
        <span className="font-mono text-slate-700">gabriela-teste-upa</span>) com hospital e dados
        já preenchidos.
      </p>

      <label className="mt-5 block text-sm font-medium text-slate-700">
        Colar mensagem do WhatsApp (opcional)
        <textarea
          className={`${fieldClass()} min-h-[88px] font-mono text-xs`}
          placeholder={"Gabriela Carvalho de Andrade\n01720651868\n19/05/2006\nSão Paulo"}
          value={form.colar}
          onChange={(e) => set("colar", e.target.value)}
        />
      </label>
      <button
        type="button"
        onClick={aplicarCola}
        disabled={!form.colar.trim()}
        className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
      >
        Extrair dados do texto
      </button>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
          Hospital / unidade
          <select
            className={fieldClass()}
            value={form.hospitalId}
            onChange={(e) => set("hospitalId", e.target.value)}
            required
          >
            {HOSPITALS.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
          Nome completo
          <input
            className={fieldClass()}
            value={form.nome}
            onChange={(e) => set("nome", e.target.value)}
            onBlur={onNomeBlur}
          />
        </label>

        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
          Link amigável
          <div className="mt-1 flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
            <span className="shrink-0 text-slate-400">meuatestado.co/c/</span>
            <input
              className="min-w-0 flex-1 bg-transparent font-mono text-slate-900 outline-none"
              value={form.slug}
              onChange={(e) =>
                set(
                  "slug",
                  e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9-]/g, "-")
                    .replace(/-{2,}/g, "-"),
                )
              }
              placeholder="gabriela-teste-upa"
              required
            />
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Só letras, números e hífen. Pode reusar o mesmo nome pra atualizar.
          </p>
        </label>

        <label className="text-sm font-medium text-slate-700">
          CPF
          <input
            className={fieldClass()}
            value={form.cpf}
            onChange={(e) => set("cpf", mascaraCpf(e.target.value))}
            inputMode="numeric"
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          Nascimento
          <input
            className={fieldClass()}
            value={form.dataNascimento}
            onChange={(e) => set("dataNascimento", normalizarDataNascConvite(e.target.value))}
            placeholder="19/05/2006"
            inputMode="numeric"
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          Cidade
          <input
            className={fieldClass()}
            value={form.cidade}
            onChange={(e) => set("cidade", e.target.value)}
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          UF
          <select
            className={fieldClass()}
            value={form.uf}
            onChange={(e) => set("uf", e.target.value)}
          >
            {UFS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm font-medium text-slate-700">
          WhatsApp do cliente (pra abrir conversa)
          <input
            className={fieldClass()}
            value={form.telefone}
            onChange={(e) => set("telefone", mascaraTelefone(e.target.value))}
            inputMode="tel"
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          E-mail (opcional)
          <input
            type="email"
            className={fieldClass()}
            value={form.email}
            onChange={(e) => set("email", e.target.value)}
          />
        </label>
      </div>

      {erroLocal ? <p className="mt-3 text-sm text-red-600">{erroLocal}</p> : null}

      <button
        type="submit"
        disabled={busy}
        className="mt-5 rounded-lg bg-[#00995D] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
      >
        {busy ? "Salvando…" : "Salvar e gerar link"}
      </button>

      {url ? (
        <div className="mt-5 space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Link</p>
            <p className="mt-1 break-all font-mono text-sm text-slate-800">{url}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copiar(url, "link")}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
              >
                {copiado === "link" ? "Copiado!" : "Copiar link"}
              </button>
              <button
                type="button"
                onClick={() => void copiar(msgZap, "msg")}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
              >
                {copiado === "msg" ? "Copiado!" : "Copiar mensagem"}
              </button>
              <button
                type="button"
                onClick={abrirWhatsApp}
                className="rounded-lg bg-[#25D366] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                Abrir WhatsApp
              </button>
            </div>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
              Mensagem
            </p>
            <pre className="mt-1 whitespace-pre-wrap rounded-md bg-white/80 p-3 text-xs text-slate-700">
              {msgZap}
            </pre>
          </div>
        </div>
      ) : null}

      {lista.length > 0 ? (
        <div className="mt-6 border-t border-slate-100 pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Links recentes
          </p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {lista.slice(0, 12).map((it) => (
              <li key={it.slug} className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  className="font-mono text-[#00995D] hover:underline"
                  onClick={() => {
                    const base =
                      typeof window !== "undefined"
                        ? window.location.origin
                        : "https://www.meuatestado.co";
                    const link = montarUrlConviteAmigavel(base, it.slug);
                    setUrl(link);
                    setMsgZap(mensagemWhatsAppConvite(it.nome, link));
                    set("slug", it.slug);
                  }}
                >
                  /c/{it.slug}
                </button>
                <span className="text-xs text-slate-400">{it.nome || "—"}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </form>
  );
}

type LinkPagamentoResumo = {
  code: string;
  createdAt: string;
  name: string;
  days: number;
  amount: number;
  uf?: string;
  whatsapp?: string;
  paymentStatus: "pending" | "paid";
  paidAt?: string;
  criadoPorNome?: string;
};

const LINK_PAGAMENTO_INICIAL = {
  nome: "",
  cpf: "",
  whatsapp: "",
  diasSelect: "1",
  diasCustom: "1",
  valor: "",
  uf: "SP",
};

function whatsappLinkX1(whatsapp: string, nome: string, url: string, amount: number, days: number) {
  let digits = whatsapp.replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  const primeiroNome = nome.trim().split(/\s+/)[0] || "Olá";
  const texto = [
    `Olá, ${primeiroNome}! Segue o link seguro para pagamento via Pix (${labelDias(days)} · ${formatarPreco(amount)}):`,
    url,
    "",
    "Assim que finalizar, a confirmação é automática aqui no sistema.",
  ].join("\n");
  return `https://wa.me/${digits}?text=${encodeURIComponent(texto)}`;
}

function FormularioLinkPagamento({
  session,
  isOwner = true,
}: {
  session: string;
  isOwner?: boolean;
}) {
  const [form, setForm] = useState(LINK_PAGAMENTO_INICIAL);
  const [lista, setLista] = useState<LinkPagamentoResumo[]>([]);
  const [linkPronto, setLinkPronto] = useState<LinkPagamentoResumo | null>(null);
  const [erroLocal, setErroLocal] = useState("");
  const [copiado, setCopiado] = useState("");
  const [busy, setBusy] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [gatewayAtivo, setGatewayAtivo] = useState<"ryzehub" | "cyberhub">("ryzehub");
  const [trocandoGateway, setTrocandoGateway] = useState(false);

  const diasBruto =
    form.diasSelect === "custom" ? Number(form.diasCustom) : Number(form.diasSelect);
  const dias = Math.min(365, Math.max(1, Math.floor(diasBruto || 1)));
  const valorInformado = Number(form.valor.replace(",", "."));
  const valor =
    form.valor.trim() && Number.isFinite(valorInformado) && valorInformado > 0
      ? valorInformado
      : precoPorDias(dias);

  const carregarLinks = useCallback(async () => {
    setReloading(true);
    try {
      const result = await adminListarLinksPagamento({ data: { session } });
      if (result.success) setLista(result.items);
      else setErroLocal(result.message);
    } catch (error) {
      setErroLocal(error instanceof Error ? error.message : "Não foi possível carregar os links.");
    } finally {
      setReloading(false);
    }
  }, [session]);

  useEffect(() => {
    void carregarLinks();
    void adminObterConfigGateway({ data: { session } })
      .then((gw) => {
        if (gw.success) setGatewayAtivo(gw.activeProvider);
      })
      .catch(() => {});
  }, [carregarLinks, session]);

  async function trocarGateway(provider: "ryzehub" | "cyberhub") {
    setTrocandoGateway(true);
    setErroLocal("");
    try {
      const gw = await adminAlterarGatewayAtivo({ data: { session, provider } });
      if (gw.success) setGatewayAtivo(gw.activeProvider);
    } catch (error) {
      setErroLocal(error instanceof Error ? error.message : "Erro ao alterar gateway.");
    } finally {
      setTrocandoGateway(false);
    }
  }

  async function copiar(text: string, code: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiado(code);
      window.setTimeout(() => setCopiado(""), 2000);
    } catch {
      setErroLocal("Não foi possível copiar. Selecione o endereço e copie manualmente.");
    }
  }

  async function gerar(e: React.FormEvent) {
    e.preventDefault();
    setErroLocal("");
    setLinkPronto(null);
    const valorOverride = form.valor.trim() ? Number(form.valor.replace(",", ".")) : undefined;
    if (valorOverride !== undefined && (!Number.isFinite(valorOverride) || valorOverride <= 0)) {
      setErroLocal(
        "Informe um valor válido ou deixe o campo em branco para usar o cálculo por dias.",
      );
      return;
    }

    setBusy(true);
    try {
      const result = await adminCriarLinkPagamento({
        data: {
          session,
          nome: form.nome,
          cpf: form.cpf,
          whatsapp: form.whatsapp,
          dias,
          ...(valorOverride !== undefined ? { valor: valorOverride } : {}),
          uf: form.uf,
        },
      });
      if (!result.success) {
        setErroLocal(result.message);
        return;
      }

      setLinkPronto(result.record);
      await carregarLinks();
      setForm((current) => ({
        ...LINK_PAGAMENTO_INICIAL,
        diasSelect: current.diasSelect,
        diasCustom: current.diasCustom,
        uf: current.uf,
      }));
    } catch (error) {
      setErroLocal(error instanceof Error ? error.message : "Não foi possível gerar o link.");
    } finally {
      setBusy(false);
    }
  }

  function urlCurta(code: string) {
    return `${window.location.origin}/pagar/${code}`;
  }

  return (
    <div className="mt-4 space-y-4">
      <form
        onSubmit={(e) => void gerar(e)}
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
      >
        <h2 className="text-lg font-bold text-slate-900">Link de pagamento</h2>
        <p className="mt-1 text-sm text-slate-500">
          Gera um link curto pra mandar no WhatsApp. O cliente só gera o Pix e paga.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-slate-700 sm:col-span-2">
            Nome
            <input
              className={fieldClass()}
              value={form.nome}
              onChange={(e) => setForm((current) => ({ ...current, nome: e.target.value }))}
              autoComplete="name"
              placeholder="Nome do cliente"
              required
            />
          </label>

          <label className="text-sm font-medium text-slate-700">
            CPF
            <input
              className={fieldClass()}
              value={form.cpf}
              onChange={(e) =>
                setForm((current) => ({ ...current, cpf: mascaraCpf(e.target.value) }))
              }
              inputMode="numeric"
              autoComplete="off"
              placeholder="000.000.000-00"
              required
            />
          </label>

          <label className="text-sm font-medium text-slate-700">
            WhatsApp (opcional)
            <input
              className={fieldClass()}
              value={form.whatsapp}
              onChange={(e) =>
                setForm((current) => ({ ...current, whatsapp: mascaraTelefone(e.target.value) }))
              }
              inputMode="tel"
              autoComplete="tel"
              placeholder="(11) 99999-9999"
            />
          </label>

          <div className="space-y-2">
            <label className="block text-sm font-medium text-slate-700">
              Dias
              <select
                className={fieldClass()}
                value={form.diasSelect}
                onChange={(e) => setForm((current) => ({ ...current, diasSelect: e.target.value }))}
              >
                {PLANOS_DIAS.map((plano) => (
                  <option key={plano.dias} value={String(plano.dias)}>
                    {labelDias(plano.dias)} — {formatarPreco(plano.preco)}
                  </option>
                ))}
                <option value="custom">Outro número de dias…</option>
              </select>
            </label>
            {form.diasSelect === "custom" ? (
              <input
                className={fieldClass()}
                type="number"
                min={1}
                max={365}
                step={1}
                value={form.diasCustom}
                onChange={(e) => setForm((current) => ({ ...current, diasCustom: e.target.value }))}
                placeholder="Quantidade de dias (1 a 365)"
                required
              />
            ) : null}
          </div>

          <label className="text-sm font-medium text-slate-700">
            Valor (R$) — opcional
            <input
              className={fieldClass()}
              type="number"
              min={0.01}
              step={0.01}
              value={form.valor}
              onChange={(e) => setForm((current) => ({ ...current, valor: e.target.value }))}
              placeholder={precoPorDias(dias).toFixed(2)}
            />
          </label>

          <label className="text-sm font-medium text-slate-700">
            UF
            <select
              className={fieldClass()}
              value={form.uf}
              onChange={(e) => setForm((current) => ({ ...current, uf: e.target.value }))}
            >
              {UFS.map((uf) => (
                <option key={uf} value={uf}>
                  {uf}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm font-medium text-slate-700">
            Gateway PIX ativa
            {isOwner ? (
              <select
                className={fieldClass()}
                value={gatewayAtivo}
                disabled={trocandoGateway}
                onChange={(e) => void trocarGateway(e.target.value as "ryzehub" | "cyberhub")}
              >
                <option value="ryzehub">RyzeHub (PIX)</option>
                <option value="cyberhub">CyberHub (PIX)</option>
              </select>
            ) : (
              <input
                className={fieldClass()}
                value={gatewayAtivo === "ryzehub" ? "RyzeHub (PIX)" : "CyberHub (PIX)"}
                readOnly
              />
            )}
          </label>
        </div>

        <div className="mt-4 rounded-xl border border-emerald-100 bg-emerald-50/70 px-3 py-3 text-sm text-slate-700">
          Resumo: <strong>{labelDias(dias)}</strong> · <strong>{formatarPreco(valor)}</strong> ·{" "}
          {gatewayAtivo === "ryzehub" ? "RyzeHub (PIX)" : "CyberHub (PIX)"}
        </div>

        {erroLocal ? (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {erroLocal}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={busy}
          className="mt-4 rounded-lg bg-[#00995D] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Gerando link…" : "Gerar link curto"}
        </button>

        {linkPronto ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
              Link pronto
            </p>
            <p className="mt-1 break-all font-mono text-sm text-slate-800">
              {urlCurta(linkPronto.code)}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              {linkPronto.name} · {labelDias(linkPronto.days)} · {formatarPreco(linkPronto.amount)}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copiar(urlCurta(linkPronto.code), "novo")}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
              >
                {copiado === "novo" ? "Copiado!" : "Copiar link"}
              </button>
              <a
                href={urlCurta(linkPronto.code)}
                target="_blank"
                rel="noreferrer"
                className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-50"
              >
                Abrir página
              </a>
              {linkPronto.whatsapp ? (
                <a
                  href={whatsappLinkX1(
                    linkPronto.whatsapp,
                    linkPronto.name,
                    urlCurta(linkPronto.code),
                    linkPronto.amount,
                    linkPronto.days,
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg bg-[#00995D] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
                >
                  Enviar no WhatsApp
                </a>
              ) : null}
            </div>
          </div>
        ) : null}
      </form>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900">Links recentes</h3>
          <button
            type="button"
            disabled={reloading}
            onClick={() => void carregarLinks()}
            className="text-xs font-semibold text-emerald-700 hover:underline disabled:opacity-50"
          >
            {reloading ? "Atualizando…" : "Atualizar"}
          </button>
        </div>

        {lista.length > 0 ? (
          <ul className="mt-3 divide-y divide-slate-100">
            {lista.map((item) => (
              <li
                key={item.code}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium text-slate-800">{item.name}</p>
                    <span
                      className={
                        item.paymentStatus === "paid"
                          ? "rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"
                          : "rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
                      }
                    >
                      {item.paymentStatus === "paid" ? "Pago" : "Aguardando"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {item.days}d · {formatarPreco(item.amount)} · /pagar/{item.code}
                    {isOwner && item.criadoPorNome ? ` · por ${item.criadoPorNome}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void copiar(urlCurta(item.code), item.code)}
                  className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                >
                  {copiado === item.code ? "Copiado!" : "Copiar"}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-slate-400">Nenhum link gerado ainda.</p>
        )}
      </section>
    </div>
  );
}

type ModeloPdfManual = "hospital" | "meuatestado";

const MANUAL_INICIAL: {
  modeloPdf: ModeloPdfManual;
  hospitalId: string;
  nome: string;
  cpf: string;
  telefone: string;
  email: string;
  dataNascimento: string;
  motivoId: string;
  dataInicio: string;
  diasAfastamento: number;
  horaChegada: string;
  rua: string;
  numero: string;
  cep: string;
  cidade: string;
  uf: string;
  clinicaNome: string;
  clinicaEndereco: string;
} = {
  modeloPdf: "hospital",
  hospitalId: HOSPITALS[0]?.id ?? "",
  nome: "",
  cpf: "",
  telefone: "",
  email: "",
  dataNascimento: "",
  motivoId: MOTIVOS_SAUDE[1]?.id ?? MOTIVOS_SAUDE[0]?.id ?? "",
  dataInicio: new Date().toISOString().slice(0, 10),
  diasAfastamento: 1,
  horaChegada: "09:00",
  rua: "",
  numero: "",
  cep: "",
  cidade: "",
  uf: "SP",
  clinicaNome: "",
  clinicaEndereco: "",
};

const MODELOS_PDF_MANUAL: {
  id: ModeloPdfManual;
  title: string;
  description: string;
}[] = [
  {
    id: "hospital",
    title: "Modelo 1 — Hospital",
    description: "Mantém o fundo e a identidade visual atuais.",
  },
  {
    id: "meuatestado",
    title: "Modelo 2 — Meu Atestado",
    description: "Mesmo conteúdo, com fundo personalizado da nossa marca.",
  },
];

function fieldClass() {
  return "mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30";
}

function FormularioManual({
  session,
  editingLead,
  onCancelEdit,
  onDone,
  onError,
}: {
  session: string;
  editingLead?: Lead | null;
  onCancelEdit?: () => void;
  onDone: (msg: string) => void | Promise<void>;
  onError: (msg: string) => void;
}) {
  const [form, setForm] = useState(MANUAL_INICIAL);
  const [busy, setBusy] = useState(false);
  const [erroForm, setErroForm] = useState("");
  const [ultimoDownload, setUltimoDownload] = useState<{ href: string; filename: string } | null>(
    null,
  );
  const [incluirQrCode, setIncluirQrCode] = useState(true);
  const [gerarComMarcaDagua, setGerarComMarcaDagua] = useState(false);
  const [cidOptions, setCidOptions] = useState<
    Array<{ codigo: string; grupoAdmin: string; nomeCurto: string; descricao: string }>
  >(() =>
    CID_CATALOGO_BASE.filter((c) => c.ativo).map((c) => ({
      codigo: c.codigo,
      grupoAdmin: c.grupoAdmin,
      nomeCurto: c.nomeCurto,
      descricao: c.descricaoOficial,
    })),
  );
  const [cidSelecionado, setCidSelecionado] = useState<string>("");

  useEffect(() => {
    if (!editingLead) return;
    setErroForm("");
    setForm({
      ...MANUAL_INICIAL,
      modeloPdf: (editingLead.modeloPdf === "meuatestado" ? "meuatestado" : "hospital") as ModeloPdfManual,
      hospitalId: editingLead.hospitalId || MANUAL_INICIAL.hospitalId,
      nome: editingLead.paciente || "",
      cpf: mascaraCpf(editingLead.cpf || ""),
      telefone: mascaraTelefone(editingLead.telefone || ""),
      email: editingLead.email || "",
      dataNascimento: editingLead.dataNascimento || "",
      dataInicio: editingLead.dataInicio || MANUAL_INICIAL.dataInicio,
      diasAfastamento: editingLead.diasAfastamento || 1,
      horaChegada: editingLead.horaChegada || "09:00",
      rua: editingLead.rua || "",
      numero: editingLead.numero || "",
      cep: mascaraCep(editingLead.cep || ""),
      cidade: editingLead.cidade || "",
      uf: editingLead.uf || "SP",
      clinicaNome: editingLead.clinicaNome || "",
      clinicaEndereco: editingLead.clinicaEndereco || "",
    });
    if (editingLead.cid) {
      setCidSelecionado(editingLead.cid);
    }
    setIncluirQrCode(Boolean(editingLead.tokenValidacao || true));
  }, [editingLead]);

  useEffect(() => {
    let active = true;
    void adminListarCids({ data: { session, status: "ativos" } })
      .then((res) => {
        if (!active || !res.success || res.items.length === 0) return;
        setCidOptions(
          res.items.map((item) => ({
            codigo: item.codigo,
            grupoAdmin: item.grupoAdmin || "Outros / Clínico geral",
            nomeCurto: item.nomeCurto || item.descricaoOficial,
            descricao: item.descricaoOficial,
          })),
        );
      })
      .catch(() => {
        /* fallback para CID_CATALOGO_BASE */
      });
    return () => {
      active = false;
    };
  }, [session]);

  const gruposCid = useMemo(() => {
    const porGrupo = new Map<string, typeof cidOptions>();
    for (const g of CID_GRUPOS_ADMIN) {
      porGrupo.set(g, []);
    }
    for (const opt of cidOptions) {
      const lista = porGrupo.get(opt.grupoAdmin);
      if (lista) lista.push(opt);
      else porGrupo.set(opt.grupoAdmin, [opt]);
    }
    return Array.from(porGrupo.entries()).filter(([, itens]) => itens.length > 0);
  }, [cidOptions]);

  const motivo = cidOptions.find((c) => c.codigo === cidSelecionado);

  function set<K extends keyof typeof MANUAL_INICIAL>(k: K, v: (typeof MANUAL_INICIAL)[K]) {
    setErroForm("");
    setForm((f) => ({ ...f, [k]: v }));
  }

  function baixarArquivoBlob(dataUrl: string, filename: string) {
    try {
      const [header, b64] = dataUrl.split(",");
      if (header && b64 && header.includes(";base64")) {
        const mime = header.slice(5, header.indexOf(";")) || "application/octet-stream";
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
        setUltimoDownload({ href: blobUrl, filename });
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
    } catch {
      /* fallback direto */
    }
    setUltimoDownload({ href: dataUrl, filename });
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErroForm("");
    if (form.nome.trim().length < 2) {
      const msg = "Informe o nome completo do paciente.";
      setErroForm(msg);
      onError(msg);
      return;
    }
    const cpfDigits = form.cpf.replace(/\D/g, "");
    if (cpfDigits.length !== 11 || /^(\d)\1{10}$/.test(cpfDigits)) {
      const msg = "CPF inválido. Confira os 11 dígitos antes de gerar.";
      setErroForm(msg);
      onError(msg);
      return;
    }
    if (!motivo) {
      const msg = "Selecione o CID antes de gerar o documento.";
      setErroForm(msg);
      onError(msg);
      return;
    }
    if (!form.cidade.trim()) {
      const msg = "Informe a cidade antes de gerar o documento.";
      setErroForm(msg);
      onError(msg);
      return;
    }
    setBusy(true);
    try {
      const r = await adminCriarManual({
        data: {
          session,
          modeloPdf: form.modeloPdf,
          hospitalId: form.hospitalId,
          nome: form.nome,
          cpf: form.cpf,
          telefone: form.telefone,
          email: form.email,
          dataNascimento: form.dataNascimento,
          cid: motivo.codigo,
          doenca: motivo.descricao,
          dataInicio: form.dataInicio,
          diasAfastamento: Number(form.diasAfastamento) || 1,
          horaChegada: form.horaChegada,
          rua: form.rua,
          numero: form.numero,
          cep: form.cep,
          cidade: form.cidade,
          uf: form.uf,
          clinicaNome: form.clinicaNome,
          clinicaEndereco: form.clinicaEndereco,
          incluirQrCode,
          gerarComMarcaDagua,
          baixarPdf: true,
          ...(editingLead ? { editarLeadId: editingLead.id } : {}),
        },
      });
      if (!r.success) {
        const msg = "message" in r ? r.message : "Falha ao criar";
        setErroForm(msg);
        onError(msg);
        return;
      }
      const nomeSalvo = form.nome;
      if (r.pdf && r.filename) {
        let downloadHref = r.pdf;
        let filenameFinal = r.filename;
        if (gerarComMarcaDagua) {
          try {
            downloadHref = await pdfDataUrlToPng(r.pdf, 2);
          } catch {
            filenameFinal = r.filename.replace(/\.png$/i, ".pdf");
          }
        }
        baixarArquivoBlob(downloadHref, filenameFinal);
      }
      setForm({ ...MANUAL_INICIAL, hospitalId: form.hospitalId, uf: form.uf, cidade: form.cidade });
      await onDone(
        editingLead
          ? `Documento de ${nomeSalvo} atualizado com sucesso.`
          : gerarComMarcaDagua
            ? `Prévia de ${nomeSalvo} gerada com marca d'água.`
            : `Cliente ${nomeSalvo} criado. PDF final baixado.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao criar atestado";
      setErroForm(msg);
      onError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="mt-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
    >
      {editingLead ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
          <span>
            Editando documento de <strong>{editingLead.paciente}</strong>
          </span>
          {onCancelEdit ? (
            <button
              type="button"
              onClick={onCancelEdit}
              className="rounded-lg border border-indigo-300 bg-white px-3 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              Cancelar edição
            </button>
          ) : null}
        </div>
      ) : null}
      <h2 className="text-lg font-bold text-slate-900">
        {editingLead ? "Editar documento do cliente" : "Criar atestado manual"}
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        {editingLead
          ? "Altere as informações desejadas e salve para atualizar o documento e baixar novamente."
          : "Para cliente de fora do site. Preencha e baixe o PDF final na hora."}
      </p>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-semibold text-slate-700">Modelo do documento</legend>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            {MODELOS_PDF_MANUAL.map((modelo) => (
              <label
                key={modelo.id}
                className={`flex cursor-pointer gap-3 rounded-xl border p-3 transition ${
                  form.modeloPdf === modelo.id
                    ? "border-[#00995D] bg-emerald-50"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <input
                  type="radio"
                  name="modeloPdf"
                  value={modelo.id}
                  checked={form.modeloPdf === modelo.id}
                  onChange={() => set("modeloPdf", modelo.id)}
                  className="mt-1 accent-[#00995D]"
                />
                <span>
                  <strong className="block text-sm text-slate-800">{modelo.title}</strong>
                  <span className="mt-1 block text-xs leading-relaxed text-slate-500">
                    {modelo.description}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
          Hospital / unidade
          <select
            className={fieldClass()}
            value={form.hospitalId}
            onChange={(e) => set("hospitalId", e.target.value)}
            required
          >
            {HOSPITALS.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
          Nome completo
          <input
            className={fieldClass()}
            value={form.nome}
            onChange={(e) => set("nome", e.target.value)}
            required
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          CPF
          <input
            className={fieldClass()}
            value={form.cpf}
            onChange={(e) => set("cpf", mascaraCpf(e.target.value))}
            required
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          Telefone / WhatsApp
          <input
            className={fieldClass()}
            value={form.telefone}
            onChange={(e) => set("telefone", mascaraTelefone(e.target.value))}
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          E-mail
          <input
            type="email"
            className={fieldClass()}
            value={form.email}
            onChange={(e) => set("email", e.target.value)}
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          Nascimento (AAAA-MM-DD)
          <input
            type="date"
            className={fieldClass()}
            value={form.dataNascimento}
            onChange={(e) => set("dataNascimento", e.target.value)}
          />
        </label>

        <div className="text-sm font-medium text-slate-700 sm:col-span-2">
          <label className="mb-1 block text-sm font-medium text-slate-700">CID</label>
          <Select value={cidSelecionado} onValueChange={setCidSelecionado}>
            <SelectTrigger className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 shadow-none focus:ring-2 focus:ring-[#00995D]/30">
              <SelectValue placeholder="Selecione o CID" />
            </SelectTrigger>
            <SelectContent className="z-50 max-h-80 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
              {gruposCid.map(([grupoNome, itens]) => (
                <SelectGroup key={grupoNome}>
                  <SelectLabel className="px-3 py-2 text-sm font-bold text-slate-900">
                    {grupoNome}
                  </SelectLabel>
                  {itens.map((c) => (
                    <SelectItem
                      key={c.codigo}
                      value={c.codigo}
                      className="cursor-pointer rounded-lg px-3 py-2 text-sm text-slate-700 focus:bg-[#d8f3dc] focus:text-[#116434] data-[state=checked]:bg-[#d8f3dc]/80 data-[state=checked]:text-[#116434]"
                    >
                      {c.codigo} — {c.nomeCurto}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </div>

        <label className="text-sm font-medium text-slate-700">
          Data início
          <input
            type="date"
            className={fieldClass()}
            value={form.dataInicio}
            onChange={(e) => set("dataInicio", e.target.value)}
            required
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          Dias de afastamento
          <input
            type="number"
            min={1}
            max={30}
            className={fieldClass()}
            value={form.diasAfastamento}
            onChange={(e) => set("diasAfastamento", Number(e.target.value) || 1)}
            required
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          Horário
          <input
            type="time"
            className={fieldClass()}
            value={form.horaChegada}
            onChange={(e) => set("horaChegada", e.target.value)}
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          CEP
          <input
            className={fieldClass()}
            value={form.cep}
            onChange={(e) => set("cep", mascaraCep(e.target.value))}
          />
        </label>

        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
          Rua
          <input
            className={fieldClass()}
            value={form.rua}
            onChange={(e) => set("rua", e.target.value)}
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          Número
          <input
            className={fieldClass()}
            value={form.numero}
            onChange={(e) => set("numero", e.target.value)}
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          Cidade
          <input
            className={fieldClass()}
            value={form.cidade}
            onChange={(e) => set("cidade", e.target.value)}
            required
          />
        </label>

        <label className="text-sm font-medium text-slate-700">
          UF
          <select
            className={fieldClass()}
            value={form.uf}
            onChange={(e) => set("uf", e.target.value)}
            required
          >
            {UFS.map((uf) => (
              <option key={uf} value={uf}>
                {uf}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
          Nome da clínica (opcional)
          <input
            className={fieldClass()}
            value={form.clinicaNome}
            onChange={(e) => set("clinicaNome", e.target.value)}
            placeholder="Deixe vazio para usar o hospital + cidade"
          />
        </label>

        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
          Endereço da clínica (opcional)
          <input
            className={fieldClass()}
            value={form.clinicaEndereco}
            onChange={(e) => set("clinicaEndereco", e.target.value)}
          />
        </label>

        <div className="space-y-2.5 pt-2 sm:col-span-2">
          <button
            type="button"
            role="switch"
            aria-checked={incluirQrCode}
            onClick={() => setIncluirQrCode((v) => !v)}
            className={`flex w-full cursor-pointer items-start gap-3 rounded-xl border px-4 py-3.5 text-left transition ${
              incluirQrCode
                ? "border-[#00995D]/40 bg-[#f4fbf6]"
                : "border-slate-200 bg-white hover:bg-slate-50"
            }`}
          >
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                incluirQrCode ? "border-[#00995D]" : "border-slate-400"
              }`}
            >
              {incluirQrCode ? <span className="h-2 w-2 rounded-full bg-[#00995D]" /> : null}
            </span>
            <span>
              <strong className="block text-sm font-semibold text-slate-900">
                QR Code de validação
              </strong>
              <span className="mt-0.5 block text-xs text-slate-600">
                Canto superior direito. Ao escanear, abre a página de validação do atestado.
              </span>
            </span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={gerarComMarcaDagua}
            onClick={() => setGerarComMarcaDagua((v) => !v)}
            className={`flex w-full cursor-pointer items-start gap-3 rounded-xl border px-4 py-3.5 text-left transition ${
              gerarComMarcaDagua
                ? "border-[#00995D]/40 bg-[#f4fbf6]"
                : "border-slate-200 bg-white hover:bg-slate-50"
            }`}
          >
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                gerarComMarcaDagua ? "border-[#00995D]" : "border-slate-400"
              }`}
            >
              {gerarComMarcaDagua ? <span className="h-2 w-2 rounded-full bg-[#00995D]" /> : null}
            </span>
            <span>
              <strong className="block text-sm font-semibold text-slate-900">
                Gerar com marca d'água (prévia)
              </strong>
              <span className="mt-0.5 block text-xs text-slate-600">
                Marcado: baixa PNG com “Prévia · Não válido”. Desmarcado: PDF entregável. Em ambos os
                casos, o cliente fica como <strong>Pendente</strong> até o Pix ser confirmado.
              </span>
            </span>
          </button>
        </div>
      </div>

      {erroForm ? (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {erroForm}
        </div>
      ) : null}

      {ultimoDownload ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <span>Documento pronto: <strong>{ultimoDownload.filename}</strong></span>
          <a
            href={ultimoDownload.href}
            download={ultimoDownload.filename}
            className="rounded-lg bg-[#00995D] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
          >
            Baixar novamente
          </a>
        </div>
      ) : null}

      <button
        type="submit"
        disabled={busy}
        className="mt-6 w-full rounded-lg bg-[#00995D] py-3 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50 sm:w-auto sm:px-8"
      >
        {busy
          ? "Gerando…"
          : editingLead
            ? gerarComMarcaDagua
              ? "Salvar alterações e baixar prévia PNG"
              : "Salvar alterações e baixar PDF"
            : gerarComMarcaDagua
              ? "Criar e baixar prévia PNG"
              : "Criar e baixar PDF final"}
      </button>
    </form>
  );
}
