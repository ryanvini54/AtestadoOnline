import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  CheckCircle2,
  Copy,
  Database,
  ExternalLink,
  FileCode2,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  MessageSquareText,
  PhoneCall,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  Workflow,
  Zap,
} from "lucide-react";
import { ConversionFunnelChart, LeadAcquisitionChart } from "./components/Charts";
import {
  AnimatedCounter,
  CrmBadge,
  CrmButton,
  CrmCard,
  CrmDrawer,
  CrmEmptyState,
  CrmModal,
  CrmSkeleton,
  StatusPulse,
} from "./components/ui";

type CrmUser = {
  id: string;
  email: string;
  name: string;
  role: "super_admin" | "manager" | "sales_agent" | "support_agent" | "auditor";
  teamId: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
};

type AnalyticsData = {
  range: "today" | "yesterday" | "last_7d" | "last_30d" | "current_month" | "custom" | "daily" | "weekly" | "monthly" | "all";
  uniqueLeads: number;
  newLeads: number;
  activeLeads: number;
  convertedLeads: number;
  leadsBySource: Array<{ source: string; count: number }>;
  leadsByCampaign: Array<{ campaign: string; count: number }>;
  formStarts: number;
  formCompletions: number;
  abandonedForms: number;
  abandonmentRatePct: number;
  checkoutStarts: number;
  confirmedPayments: number;
  confirmedSales: number;
  grossRevenueCents: number;
  netRevenueCents: number;
  avgOrderValueCents: number;
  completedRequests: number;
  conversionRatePct: number;
  remarketingRecovery: {
    attributionModel: string;
    eligibleLeads: number;
    messagesScheduled: number;
    messagesSent: number;
    messagesDelivered: number;
    responsesReceived: number;
    requestsResumed: number;
    completedRequests: number;
    conversionAttributedToRemarketingPct: number;
    optOutRatePct: number;
    failedMessages: number;
  };
  whatsappConversations: number;
  pendingConversations: number;
  whatsappResponseRatePct: number;
  avgResponseTimeSeconds: number | null;
  representativePerformance: Array<{
    repId: string;
    repName: string;
    role: string;
    assignedLeads: number;
    confirmedSales: number;
    grossRevenueCents: number;
  }>;
  x1Performance: {
    totalX1Sales: number;
    confirmedX1Sales: number;
    pendingX1Payments: number;
    grossX1RevenueCents: number;
    netX1RevenueCents: number;
    avgX1OrderValueCents: number;
    x1ConversionRatePct: number;
  };
  acquisitionSeries: Array<{ label: string; leads: number; abandoned: number; confirmed: number }>;
  conversionFunnel: Array<{ stage: string; count: number }>;
  activityTimeline: Array<{
    id: string;
    eventId: string;
    leadId: string;
    eventType: string;
    source: string;
    occurredAt: string;
  }>;
  operationalAlerts: Array<{
    id: string;
    severity: "info" | "warning" | "critical";
    title: string;
    detail: string;
  }>;
  metricDefinitions: Record<string, string>;
};

type IntegrationHealth = {
  checkedAt: string;
  coreSync: {
    status: string;
    lastSyncedAt: string | null;
    receivedEvents: number;
    failedEvents: number;
    pendingEvents: number;
  };
  whatsappCloud: {
    mode?: string;
    provider: string;
    status: string;
    apiVersion: string;
    phoneNumberIdMasked: string | null;
    businessNumberMasked?: string | null;
    accessTokenConfigured: boolean;
    webhookConfigured: boolean;
    lastActivityAt: string | null;
    conversationsCount: number;
    deliveryStats: {
      queued: number;
      sent: number;
      delivered: number;
      read: number;
      failed: number;
    };
    optOutCount: number;
  };
};

type PipelineStage = {
  id: string;
  slug: string;
  name: string;
  position: number;
  isTerminal: boolean;
};

type LeadItem = {
  id: string;
  leadCode: string;
  name: string | null;
  whatsappE164: string | null;
  email: string | null;
  source: string;
  acquisitionCampaign: string | null;
  currentStageId: string;
  assignedUserId: string | null;
  communicationPermission: boolean;
  communicationPreference: string;
  customerStatus: string;
  lastCompletedStep?: number | null;
  lastCompletedStepLabel?: string | null;
  lastInteractionAt: string | null;
  createdAt: string;
};

type ConversationItem = {
  id: string;
  leadId: string;
  externalPhoneE164: string;
  status: string;
  assignedUserId: string | null;
  aiPaused: boolean;
  aiPausedReason: string | null;
  labels?: string[];
  unreadCount?: number;
  lastMessageAt: string | null;
};

type MessageItem = {
  id: string;
  conversationId: string;
  direction: "inbound" | "outbound";
  senderType: string;
  contentText: string;
  templateName: string | null;
  deliveryStatus: string;
  failureReason: string | null;
  createdAt: string;
};

type KbArticle = {
  id: string;
  slug: string;
  category: "services" | "pricing" | "plans" | "policies" | "faq" | "instructions" | "refunds" | "support";
  title: string;
  keywords: string[];
  contentMd: string;
  isApproved: boolean;
  version: number;
  updatedAt: string;
};

type AutomationItem = {
  id: string;
  name: string;
  description: string;
  triggerEvent: string;
  waitMinutes: number;
  maxRunsPerLead: number;
  cooldownHours: number;
  isActive: boolean;
};

type TemplateItem = {
  id: string;
  name: string;
  category: "utility" | "marketing" | "support" | "remarketing";
  metaTemplateName: string | null;
  metaStatus: string;
  bodyText: string;
  isActive: boolean;
};

type SalesScriptItem = {
  id: string;
  categoria: string;
  titulo: string;
  conteudo: string;
  variaveis: string[];
  favorito: boolean;
};

type NavKey =
  | "overview"
  | "leads"
  | "conversations"
  | "remarketing"
  | "integrations"
  | "settings";

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{ id: NavKey; label: string; icon: typeof LayoutDashboard; perm?: string }>;
}> = [
  {
    title: "Operação",
    items: [
      { id: "overview", label: "Visão Geral", icon: LayoutDashboard },
      { id: "leads", label: "Leads", icon: Users },
      { id: "conversations", label: "WhatsApp", icon: MessageSquare },
      { id: "remarketing", label: "Remarketing", icon: Zap },
    ],
  },
  {
    title: "Sistema",
    items: [
      { id: "integrations", label: "Integrações", icon: Database },
      { id: "settings", label: "Configurações", icon: SettingsIcon, perm: "audit.read" },
    ],
  },
];

function buildWaMeClientUrl(phone: string | null | undefined, text?: string | null): string | null {
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  const cleanText = text?.trim();
  if (digits.length >= 10 && digits.length <= 15) {
    return cleanText
      ? `https://wa.me/${digits}?text=${encodeURIComponent(cleanText)}`
      : `https://wa.me/${digits}`;
  }
  return cleanText ? `https://wa.me/?text=${encodeURIComponent(cleanText)}` : null;
}

export function App() {
  const [user, setUser] = useState<CrmUser | null>(null);
  const [csrfToken, setCsrfToken] = useState("");
  const [permissions, setPermissions] = useState<string[]>([]);
  const [authChecking, setAuthChecking] = useState(true);
  const [loginEmail, setLoginEmail] = useState("admin@meuatestado.co");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");

  const [tab, setTab] = useState<NavKey>("overview");
  const [leadsView, setLeadsView] = useState<"list" | "pipeline">("list");
  const [waView, setWaView] = useState<"inbox" | "scripts" | "kb">("inbox");
  const [rmkView, setRmkView] = useState<"automations" | "templates">("automations");
  const [settingsView, setSettingsView] = useState<"team" | "audit">("team");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");
  const [showNotif, setShowNotif] = useState(false);
  const [showNewLeadModal, setShowNewLeadModal] = useState(false);
  const [dateRange, setDateRange] = useState<
    "today" | "yesterday" | "last_7d" | "last_30d" | "current_month" | "custom"
  >("last_30d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [labelDraft, setLabelDraft] = useState("");
  const [loadingTab, setLoadingTab] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const [dashData, setDashData] = useState<{
    analytics: AnalyticsData;
    health: IntegrationHealth;
    recentConversations: ConversationItem[];
    automationRuns: Array<{ id: string; automationId: string; leadId: string; status: string; scheduledFor: string }>;
  } | null>(null);

  const [leadsData, setLeadsData] = useState<{
    leads: LeadItem[];
    stages: PipelineStage[];
    users: CrmUser[];
  }>({ leads: [], stages: [], users: [] });
  const [stageFilter, setStageFilter] = useState("");
  const [selectedLeadHistory, setSelectedLeadHistory] = useState<{
    lead: LeadItem;
    events: Array<{ id: string; eventType: string; source: string; occurredAt: string }>;
    assignments: Array<{ id: string; toUserId: string; reason: string; createdAt: string }>;
  } | null>(null);
  const [newLeadForm, setNewLeadForm] = useState({
    name: "",
    whatsapp: "",
    email: "",
    source: "whatsapp_direct",
    communicationPermission: true,
  });

  const [inboxData, setInboxData] = useState<{
    conversations: ConversationItem[];
    messages: MessageItem[];
    notes: Array<{ id: string; leadId: string; conversationId: string | null; noteText: string; createdAt: string }>;
    leads: LeadItem[];
    users: CrmUser[];
  }>({ conversations: [], messages: [], notes: [], leads: [], users: [] });
  const [selectedConvId, setSelectedConvId] = useState("");
  const [replyText, setReplyText] = useState("");
  const [lastClickToChatUrl, setLastClickToChatUrl] = useState<string | null>(null);
  const [noteInput, setNoteInput] = useState("");
  const [aiSuggestion, setAiSuggestion] = useState<{
    intent: string;
    suggestedReply: string;
    disclaimer: string;
  } | null>(null);

  const [kbArticles, setKbArticles] = useState<KbArticle[]>([]);
  const [kbForm, setKbForm] = useState({
    slug: "",
    category: "faq" as KbArticle["category"],
    title: "",
    keywords: "",
    contentMd: "",
  });

  const [autoData, setAutoData] = useState<{
    automations: AutomationItem[];
    runs: Array<{ id: string; automationId: string; leadId: string; status: string; scheduledFor: string; cancelReason: string | null }>;
    templates: TemplateItem[];
    analytics: AnalyticsData["remarketingRecovery"] | null;
  }>({ automations: [], runs: [], templates: [], analytics: null });

  const [newAutoForm, setNewAutoForm] = useState({
    name: "",
    description: "",
    triggerEvent: "form.abandoned",
    waitMinutes: 30,
    templateName: "retomada_atendimento_discreto",
  });
  const [newTplForm, setNewTplForm] = useState({
    name: "",
    category: "remarketing" as TemplateItem["category"],
    bodyText: "",
  });

  const [salesScripts, setSalesScripts] = useState<{
    categories: Array<{ id: string; label: string }>;
    templates: SalesScriptItem[];
  }>({ categories: [], templates: [] });
  const [scriptVars, setScriptVars] = useState({ primeiro_nome: "Maria", valor: "R$ 28,90" });
  const [scriptLeadPhone, setScriptLeadPhone] = useState("");

  const [healthData, setHealthData] = useState<IntegrationHealth | null>(null);
  const [auditData, setAuditData] = useState<{
    auditLogs: Array<{ id: string; action: string; resourceType: string; resourceId: string; actorType: string; createdAt: string }>;
    suppressionList: Array<{ id: string; channel: string; identifierHash: string; reason: string; createdAt: string }>;
    users: CrmUser[];
  }>({ auditLogs: [], suppressionList: [], users: [] });

  const [newUserForm, setNewUserForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "sales_agent" as CrmUser["role"],
  });

  const can = useCallback((perm?: string) => !perm || permissions.includes(perm), [permissions]);

  const notify = (kind: "ok" | "error", text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const apiFetch = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const method = (init?.method || "GET").toUpperCase();
      const headers = new Headers(init?.headers || {});
      if (method !== "GET" && csrfToken) headers.set("X-CRM-CSRF", csrfToken);
      if (init?.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      const res = await fetch(url, { ...init, headers, credentials: "include" });
      const json = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error || json.message || `Erro HTTP ${res.status}`);
      return json;
    },
    [csrfToken],
  );

  const checkMe = useCallback(async () => {
    setAuthChecking(true);
    try {
      const res = await fetch("/api/v1/crm/auth/me", { credentials: "include" });
      if (res.ok) {
        const parsed = (await res.json()) as {
          user: CrmUser;
          csrfToken: string;
          permissions: string[];
        };
        setUser(parsed.user);
        setCsrfToken(parsed.csrfToken);
        setPermissions(parsed.permissions);
      } else {
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkMe();
  }, [checkMe]);

  const loadDataForTab = useCallback(async () => {
    if (!user) return;
    setLoadingTab(true);
    try {
      if (tab === "overview") {
        const rangeQs = new URLSearchParams({ range: dateRange });
        if (dateRange === "custom" && customFrom && customTo) {
          rangeQs.set("from", customFrom);
          rangeQs.set("to", customTo);
        }
        const data = await apiFetch<{
          metrics: { recentConversations: ConversationItem[]; automationActivity: { recentRuns: Array<{ id: string; automationId: string; leadId: string; status: string; scheduledFor: string }> } };
          analytics: AnalyticsData;
          health: IntegrationHealth;
        }>(`/api/v1/crm/dashboard?${rangeQs.toString()}`);
        setDashData({
          analytics: data.analytics,
          health: data.health,
          recentConversations: data.metrics.recentConversations,
          automationRuns: data.metrics.automationActivity.recentRuns,
        });
        setHealthData(data.health);
      }
      if (tab === "leads") {
        const qs = new URLSearchParams();
        if (stageFilter && leadsView === "list") qs.set("stage", stageFilter);
        if (globalSearch.trim()) qs.set("q", globalSearch.trim());
        const data = await apiFetch<typeof leadsData>(`/api/v1/crm/leads?${qs.toString()}`);
        setLeadsData(data);
      }
      if (tab === "conversations") {
        const [inbox, kb, scripts, health] = await Promise.all([
          apiFetch<typeof inboxData>("/api/v1/crm/inbox"),
          apiFetch<{ articles: KbArticle[] }>("/api/v1/crm/kb"),
          apiFetch<typeof salesScripts>("/api/v1/crm/sales-templates"),
          apiFetch<IntegrationHealth>("/api/v1/crm/integrations/health"),
        ]);
        setInboxData(inbox);
        setKbArticles(kb.articles);
        setSalesScripts(scripts);
        setHealthData(health);
        if (!selectedConvId && inbox.conversations.length > 0) {
          setSelectedConvId(inbox.conversations[0]!.id);
        }
      }
      if (tab === "remarketing") {
        const data = await apiFetch<typeof autoData>("/api/v1/crm/automations");
        setAutoData(data);
      }
      if (tab === "integrations") {
        const health = await apiFetch<IntegrationHealth>("/api/v1/crm/integrations/health");
        setHealthData(health);
      }
      if (tab === "settings") {
        const data = await apiFetch<typeof auditData>("/api/v1/crm/audit");
        setAuditData(data);
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Erro ao sincronizar dados.");
    } finally {
      setLoadingTab(false);
    }
  }, [apiFetch, customFrom, customTo, dateRange, globalSearch, leadsView, selectedConvId, stageFilter, tab, user]);

  useEffect(() => {
    void loadDataForTab();
  }, [loadDataForTab]);

  const fmtBrl = (cents: number) =>
    (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoginError("");
    try {
      const res = await fetch("/api/v1/crm/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const json = (await res.json()) as {
        user?: CrmUser;
        csrfToken?: string;
        permissions?: string[];
        error?: string;
      };
      if (!res.ok || !json.user) {
        setLoginError(json.error || "Credenciais inválidas.");
        return;
      }
      setUser(json.user);
      setCsrfToken(json.csrfToken || "");
      setPermissions(json.permissions || []);
      setLoginPassword("");
    } catch {
      setLoginError("API do CRM indisponível na porta 8083.");
    }
  }

  async function handleLogout() {
    await fetch("/api/v1/crm/auth/logout", { method: "POST", credentials: "include" });
    setUser(null);
    setCsrfToken("");
  }

  const filteredConversations = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return inboxData.conversations;
    return inboxData.conversations.filter((c) => {
      const lead = inboxData.leads.find((l) => l.id === c.leadId);
      return `${c.externalPhoneE164} ${lead?.name || ""}`.toLowerCase().includes(q);
    });
  }, [globalSearch, inboxData.conversations, inboxData.leads]);

  const selectedConversation = useMemo(
    () => inboxData.conversations.find((c) => c.id === selectedConvId) || null,
    [inboxData.conversations, selectedConvId],
  );

  const selectedConvMessages = useMemo(
    () => inboxData.messages.filter((m) => m.conversationId === selectedConvId),
    [inboxData.messages, selectedConvId],
  );

  if (authChecking) {
    return (
      <div className="nx-login-shell">
        <div className="nx-login-card">
          <CrmSkeleton rows={4} />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="nx-login-shell">
        <form className="nx-login-card" onSubmit={handleLogin}>
          <div className="nx-logo-mark">
            <Sparkles size={14} /> Meu Atestado CRM • v2.0
          </div>
          <h1 style={{ fontSize: 24, fontWeight: 800, margin: "16px 0 6px" }}>
            Central de Operações
          </h1>
          <p style={{ fontSize: 13, color: "var(--nx-text-secondary)", margin: "0 0 22px" }}>
            Use a mesma senha do Painel Admin do Meu Atestado (ou sua conta de equipe).
          </p>

          {loginError && (
            <div style={{ marginBottom: 14 }}>
              <CrmBadge tone="red">{loginError}</CrmBadge>
            </div>
          )}

          <label style={{ display: "block", marginBottom: 14 }}>
            <span className="nx-kpi-label">E-mail ou usuário</span>
            <input
              className="nx-input"
              type="text"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              placeholder="admin@meuatestado.co"
              style={{ marginTop: 6 }}
            />
          </label>

          <label style={{ display: "block", marginBottom: 20 }}>
            <span className="nx-kpi-label">Senha</span>
            <input
              className="nx-input"
              type="password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              placeholder="Mesma senha do Painel Admin"
              required
              style={{ marginTop: 6 }}
            />
          </label>

          <CrmButton type="submit" variant="primary" style={{ width: "100%", padding: "11px 16px" }}>
            Acessar Plataforma CRM
          </CrmButton>
        </form>
      </div>
    );
  }

  const alerts = dashData?.analytics.operationalAlerts ?? [];
  const coreConnected = healthData?.coreSync.status === "connected" || healthData?.coreSync.status === "ready";
  const waConnected = healthData?.whatsappCloud.status === "connected";
  const waClickToChat = healthData?.whatsappCloud.status === "click_to_chat_active";
  const waReady = waConnected || waClickToChat;

  async function openLeadInWhatsApp(lead: LeadItem) {
    if (!lead.whatsappE164) return;
    try {
      const res = await apiFetch<{
        success: boolean;
        conversation: ConversationItem;
        clickToChatUrl: string | null;
      }>("/api/v1/crm/inbox/open-for-lead", {
        method: "POST",
        body: JSON.stringify({ leadId: lead.id }),
      });
      setSelectedConvId(res.conversation.id);
      setLastClickToChatUrl(res.clickToChatUrl);
      setTab("conversations");
      setWaView("inbox");
      notify("ok", `Conversa X1 aberta para ${lead.name || lead.whatsappE164}.`);
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Erro ao abrir conversa WhatsApp.");
    }
  }

  return (
    <div className="nx-canvas">
      <div className="nx-shell">
        <div
          className={`nx-sidebar-backdrop ${sidebarOpen ? "open" : ""}`}
          onClick={() => setSidebarOpen(false)}
        />

        <aside className={`nx-sidebar ${sidebarOpen ? "open" : ""}`}>
          <div>
            <div className="nx-sidebar-brand">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="nx-brand-orb">MA</div>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: "#fff" }}>Meu Atestado</div>
                  <div style={{ fontSize: 11, color: "var(--nx-mint)" }}>CRM Control Plane</div>
                </div>
              </div>
              <StatusPulse status={coreConnected ? "online" : "warn"} />
            </div>

            {NAV_GROUPS.map((group) => {
              const visibleItems = group.items.filter((it) => can(it.perm));
              if (visibleItems.length === 0) return null;
              return (
                <div key={group.title}>
                  <div className="nx-nav-group-label">{group.title}</div>
                  <nav className="nx-nav">
                    {visibleItems.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setTab(item.id);
                            setSidebarOpen(false);
                          }}
                          className={`nx-nav-item ${tab === item.id ? "active" : ""}`}
                        >
                          <span className="nx-nav-item-left">
                            <Icon size={16} />
                            <span>{item.label}</span>
                          </span>
                          {item.id === "conversations" &&
                          (dashData?.recentConversations.some((c) => c.status === "waiting_human") ?? false) ? (
                            <CrmBadge tone="amber">Escalado</CrmBadge>
                          ) : null}
                        </button>
                      );
                    })}
                  </nav>
                </div>
              );
            })}
          </div>

          <div
            style={{
              marginTop: 18,
              paddingTop: 14,
              borderTop: "1px solid var(--nx-border)",
              display: "grid",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#fff" }}>{user.name}</div>
                <div style={{ fontSize: 11, color: "var(--nx-text-muted)" }}>{user.role}</div>
              </div>
              <CrmButton
                type="button"
                onClick={() => void handleLogout()}
                style={{ padding: "6px 10px" }}
                title="Sair"
              >
                <LogOut size={14} />
              </CrmButton>
            </div>
          </div>
        </aside>

        <div className="nx-main-wrap">
          <header className="nx-topbar">
            <div style={{ display: "flex", alignItems: "center", gap: 10, flex: "1 1 280px" }}>
              <CrmButton
                type="button"
                className="nx-mobile-toggle"
                onClick={() => setSidebarOpen((v) => !v)}
                aria-label="Abrir menu"
                style={{ padding: "8px 10px" }}
              >
                <Menu size={16} />
              </CrmButton>

              <div className="nx-search-box">
                <Search size={15} />
                <input
                  className="nx-search-input"
                  placeholder="Busca global de leads, telefone, origem..."
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                />
              </div>
            </div>

            <div className="nx-topbar-actions">
              <div
                style={{ cursor: "pointer" }}
                onClick={() => setTab("integrations")}
                title="Ver saúde das integrações"
              >
                <CrmBadge tone={waReady ? "mint" : "blue"}>
                  <StatusPulse status={coreConnected ? "online" : "warn"} />
                  Core {coreConnected ? "Sync" : "Idle"} • WA{" "}
                  {waConnected ? "Cloud" : waClickToChat ? "Click-to-Chat" : "Local"}
                </CrmBadge>
              </div>

              <div style={{ position: "relative" }}>
                <CrmButton
                  type="button"
                  onClick={() => setShowNotif((v) => !v)}
                  aria-label="Notificações operacionais"
                  style={{ padding: "8px 11px" }}
                >
                  <Bell size={15} />
                  {alerts.length > 0 && <span className="nx-tabular">{alerts.length}</span>}
                </CrmButton>
                {showNotif && (
                  <div className="nx-popover">
                    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10 }}>
                      Alertas Operacionais Reais
                    </div>
                    {alerts.length === 0 ? (
                      <p style={{ fontSize: 12, color: "var(--nx-text-muted)", margin: 0 }}>
                        Nenhum alerta ativo no momento.
                      </p>
                    ) : (
                      <div style={{ display: "grid", gap: 8 }}>
                        {alerts.map((al) => (
                          <div
                            key={al.id}
                            style={{
                              padding: 10,
                              borderRadius: 10,
                              background: "rgba(15, 23, 42, 0.7)",
                              border: "1px solid var(--nx-border)",
                            }}
                          >
                            <div style={{ fontSize: 12, fontWeight: 600 }}>{al.title}</div>
                            <div style={{ fontSize: 11.5, color: "var(--nx-text-secondary)", marginTop: 3 }}>
                              {al.detail}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {can("leads.write") && (
                <CrmButton type="button" variant="primary" onClick={() => setShowNewLeadModal(true)}>
                  <Plus size={15} /> Novo Lead
                </CrmButton>
              )}

              <CrmButton type="button" onClick={() => void loadDataForTab()} title="Sincronizar">
                <RefreshCw size={14} />
              </CrmButton>
            </div>
          </header>

          <main className="nx-content nx-enter" key={tab}>
            {toast && (
              <div style={{ marginBottom: 16 }}>
                <CrmBadge tone={toast.kind === "ok" ? "mint" : "red"}>{toast.text}</CrmBadge>
              </div>
            )}

            {tab === "overview" && (
              <div style={{ display: "grid", gap: 18 }}>
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                  <div>
                    <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>
                      Visão Geral em Tempo Real
                    </h1>
                    <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--nx-text-secondary)" }}>
                      100% dados reais sincronizados com o Meu Atestado — zero números simulados.
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    {(
                      [
                        ["today", "Hoje"],
                        ["yesterday", "Ontem"],
                        ["last_7d", "7 dias"],
                        ["last_30d", "30 dias"],
                        ["current_month", "Mês atual"],
                        ["custom", "Customizado"],
                      ] as const
                    ).map(([key, label]) => (
                      <CrmButton
                        key={key}
                        type="button"
                        variant={dateRange === key ? "primary" : "default"}
                        onClick={() => setDateRange(key)}
                      >
                        {label}
                      </CrmButton>
                    ))}
                    {dateRange === "custom" ? (
                      <>
                        <input
                          type="date"
                          className="nx-input"
                          style={{ width: 145 }}
                          value={customFrom}
                          onChange={(e) => setCustomFrom(e.target.value)}
                        />
                        <input
                          type="date"
                          className="nx-input"
                          style={{ width: 145 }}
                          value={customTo}
                          onChange={(e) => setCustomTo(e.target.value)}
                        />
                      </>
                    ) : null}
                  </div>
                </div>

                {loadingTab && !dashData ? (
                  <CrmCard>
                    <CrmSkeleton rows={5} />
                  </CrmCard>
                ) : dashData ? (
                  <>
                    <div className="nx-kpi-grid">
                      <CrmCard interactive>
                        <div className="nx-kpi-top">
                          <span className="nx-kpi-label">Total de Leads</span>
                          <span className="nx-kpi-icon">
                            <Users size={16} />
                          </span>
                        </div>
                        <div className="nx-kpi-value">
                          <AnimatedCounter value={dashData.analytics.uniqueLeads} />
                        </div>
                        <div className="nx-kpi-sub">Novos: {dashData.analytics.newLeads} • Convertidos: {dashData.analytics.convertedLeads}</div>
                      </CrmCard>

                      <CrmCard interactive>
                        <div className="nx-kpi-top">
                          <span className="nx-kpi-label">Em Atendimento</span>
                          <span className="nx-kpi-icon blue">
                            <Activity size={16} />
                          </span>
                        </div>
                        <div className="nx-kpi-value">
                          <AnimatedCounter value={dashData.analytics.activeLeads} />
                        </div>
                        <div className="nx-kpi-sub">Conversas pendentes: {dashData.analytics.pendingConversations}</div>
                      </CrmCard>

                      <CrmCard interactive>
                        <div className="nx-kpi-top">
                          <span className="nx-kpi-label">Abandonos &amp; Taxa</span>
                          <span className="nx-kpi-icon blue">
                            <AlertTriangle size={16} />
                          </span>
                        </div>
                        <div className="nx-kpi-value" style={{ color: "var(--nx-amber)" }}>
                          <AnimatedCounter value={dashData.analytics.abandonedForms} />
                        </div>
                        <div className="nx-kpi-sub">Taxa abandono: {dashData.analytics.abandonmentRatePct}%</div>
                      </CrmCard>

                      <CrmCard interactive>
                        <div className="nx-kpi-top">
                          <span className="nx-kpi-label">Vendas &amp; Conversão</span>
                          <span className="nx-kpi-icon">
                            <CheckCircle2 size={16} />
                          </span>
                        </div>
                        <div className="nx-kpi-value" style={{ color: "var(--nx-emerald)" }}>
                          <AnimatedCounter value={dashData.analytics.confirmedSales} />
                        </div>
                        <div className="nx-kpi-sub">
                          Conversão: {dashData.analytics.conversionRatePct}% • Ticket Médio: {fmtBrl(dashData.analytics.avgOrderValueCents)}
                        </div>
                      </CrmCard>

                      <CrmCard interactive>
                        <div className="nx-kpi-top">
                          <span className="nx-kpi-label">Receita Bruta / Líquida</span>
                          <span className="nx-kpi-icon">
                            <Zap size={16} />
                          </span>
                        </div>
                        <div className="nx-kpi-value" style={{ fontSize: 22 }}>
                          {fmtBrl(dashData.analytics.grossRevenueCents)}
                        </div>
                        <div className="nx-kpi-sub">
                          Líquida: {fmtBrl(dashData.analytics.netRevenueCents)}
                        </div>
                      </CrmCard>

                      <CrmCard interactive>
                        <div className="nx-kpi-top">
                          <span className="nx-kpi-label">Performance X1 &amp; WA</span>
                          <span className="nx-kpi-icon blue">
                            <PhoneCall size={16} />
                          </span>
                        </div>
                        <div className="nx-kpi-value">
                          <AnimatedCounter value={dashData.analytics.x1Performance.confirmedX1Sales} />
                        </div>
                        <div className="nx-kpi-sub">
                          X1: {fmtBrl(dashData.analytics.x1Performance.grossX1RevenueCents)} • WA: {dashData.analytics.whatsappResponseRatePct}% resp.
                        </div>
                      </CrmCard>
                    </div>

                    <div className="nx-grid-2">
                      <CrmCard>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                          <div>
                            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Aquisição &amp; Pagamentos Confirmados</h3>
                            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--nx-text-muted)" }}>
                              Série temporal real de leads captados vs. confirmações via backend
                            </p>
                          </div>
                          <CrmBadge tone="mint">Live DB</CrmBadge>
                        </div>
                        <LeadAcquisitionChart data={dashData.analytics.acquisitionSeries} />
                      </CrmCard>

                      <CrmCard>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                          <div>
                            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Funil de Conversão</h3>
                            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--nx-text-muted)" }}>
                              Contagem por etapa validada no servidor (sem inferência por pageview)
                            </p>
                          </div>
                          <CrmBadge tone="blue">Server-verified</CrmBadge>
                        </div>
                        <ConversionFunnelChart data={dashData.analytics.conversionFunnel} />
                      </CrmCard>
                    </div>

                    <div className="nx-grid-3">
                      <CrmCard>
                        <h3 style={{ marginTop: 0, fontSize: 15, fontWeight: 700 }}>Timeline de Atividades</h3>
                        {dashData.analytics.activityTimeline.length === 0 ? (
                          <CrmEmptyState
                            title="Nenhum evento registrado ainda"
                            description="Os eventos do formulário, pagamentos Pix e WhatsApp aparecerão aqui em tempo real."
                          />
                        ) : (
                          <div style={{ display: "grid", gap: 10, maxHeight: 240, overflowY: "auto" }}>
                            {dashData.analytics.activityTimeline.slice(0, 12).map((ev) => (
                              <div
                                key={ev.id}
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  gap: 8,
                                  fontSize: 12.5,
                                  paddingBottom: 8,
                                  borderBottom: "1px solid var(--nx-border)",
                                }}
                              >
                                <div>
                                  <CrmBadge tone="mint">{ev.eventType}</CrmBadge>
                                  <span style={{ marginLeft: 8, color: "var(--nx-text-secondary)" }}>
                                    {ev.source}
                                  </span>
                                </div>
                                <span style={{ color: "var(--nx-text-muted)", fontSize: 11 }}>
                                  {new Date(ev.occurredAt).toLocaleTimeString("pt-BR")}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </CrmCard>

                      <CrmCard>
                        <h3 style={{ marginTop: 0, fontSize: 15, fontWeight: 700 }}>Conversas Recentes</h3>
                        {dashData.recentConversations.length === 0 ? (
                          <CrmEmptyState
                            title="Nenhuma conversa recebida"
                            description="Conecte o webhook Meta Cloud API para visualizar atendimentos."
                          />
                        ) : (
                          <div style={{ display: "grid", gap: 10 }}>
                            {dashData.recentConversations.slice(0, 6).map((c) => (
                              <div
                                key={c.id}
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  paddingBottom: 8,
                                  borderBottom: "1px solid var(--nx-border)",
                                  fontSize: 12.5,
                                }}
                              >
                                <span>{c.externalPhoneE164}</span>
                                <CrmBadge tone={c.aiPaused ? "amber" : "mint"}>
                                  {c.aiPaused ? "Humano" : "IA Ativa"}
                                </CrmBadge>
                              </div>
                            ))}
                          </div>
                        )}
                      </CrmCard>

                      <CrmCard>
                        <h3 style={{ marginTop: 0, fontSize: 15, fontWeight: 700 }}>Origens &amp; Campanhas</h3>
                        {dashData.analytics.leadsBySource.length === 0 ? (
                          <CrmEmptyState
                            title="Sem dados de aquisição"
                            description="UTMs e origens reais aparecerão conforme novos leads entrarem."
                          />
                        ) : (
                          <div style={{ display: "grid", gap: 8 }}>
                            {dashData.analytics.leadsBySource.slice(0, 6).map((s) => (
                              <div key={s.source} style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                                <span style={{ color: "var(--nx-text-secondary)" }}>{s.source}</span>
                                <strong className="nx-tabular">{s.count}</strong>
                              </div>
                            ))}
                          </div>
                        )}
                      </CrmCard>
                    </div>

                    <CrmCard>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
                          Performance de Representantes &amp; Vendas X1
                        </h3>
                        <CrmBadge tone="blue">
                          Ticket Médio X1: {fmtBrl(dashData.analytics.x1Performance.avgX1OrderValueCents)}
                        </CrmBadge>
                      </div>
                      {dashData.analytics.representativePerformance.length === 0 ? (
                        <CrmEmptyState
                          title="Sem representantes ativos atribuídos"
                          description="Atribua leads ou registre vendas X1 para acompanhar vendas confirmadas por vendedor."
                        />
                      ) : (
                        <div className="nx-table-wrap">
                          <table className="nx-table">
                            <thead>
                              <tr>
                                <th>Representante</th>
                                <th>Perfil</th>
                                <th>Leads Atribuídos</th>
                                <th>Vendas Confirmadas</th>
                                <th>Receita Bruta</th>
                              </tr>
                            </thead>
                            <tbody>
                              {dashData.analytics.representativePerformance.map((rep) => (
                                <tr key={rep.repId}>
                                  <td><strong>{rep.repName}</strong></td>
                                  <td><CrmBadge tone="blue">{rep.role}</CrmBadge></td>
                                  <td className="nx-tabular">{rep.assignedLeads}</td>
                                  <td className="nx-tabular">{rep.confirmedSales}</td>
                                  <td className="nx-tabular">{fmtBrl(rep.grossRevenueCents)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </CrmCard>
                  </>
                ) : null}
              </div>
            )}

            {tab === "leads" && (
              <div style={{ display: "grid", gap: 16 }}>
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                  <div>
                    <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>
                      {leadsView === "pipeline" ? "Pipeline Visual (9 Etapas)" : "Leads (Dados Reais)"}
                    </h1>
                    <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--nx-text-secondary)" }}>
                      {leadsView === "pipeline"
                        ? "Transições automáticas sincronizadas pelo servidor."
                        : "Última etapa do funil, consentimento LGPD e acesso direto ao WhatsApp X1."}
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <CrmButton
                      type="button"
                      variant={leadsView === "list" ? "primary" : "default"}
                      onClick={() => setLeadsView("list")}
                    >
                      <Users size={14} /> Lista
                    </CrmButton>
                    <CrmButton
                      type="button"
                      variant={leadsView === "pipeline" ? "primary" : "default"}
                      onClick={() => setLeadsView("pipeline")}
                    >
                      <GitBranch size={14} /> Pipeline
                    </CrmButton>
                    {leadsView === "list" && (
                      <select
                        className="nx-select"
                        style={{ width: 200 }}
                        value={stageFilter}
                        onChange={(e) => setStageFilter(e.target.value)}
                      >
                        <option value="">Todas as etapas ({leadsData.leads.length})</option>
                        {leadsData.stages.map((s) => (
                          <option key={s.id} value={s.slug}>
                            {s.position}. {s.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                {leadsView === "list" && (
                  <CrmCard>
                  {leadsData.leads.length === 0 ? (
                    <CrmEmptyState
                      icon={<Users size={28} />}
                      title="Nenhum lead encontrado"
                      description="Cadastre um lead manualmente ou aguarde eventos sincronizados do Meu Atestado."
                      action={
                        can("leads.write") ? (
                          <CrmButton variant="primary" onClick={() => setShowNewLeadModal(true)}>
                            <Plus size={14} /> Criar Primeiro Lead
                          </CrmButton>
                        ) : undefined
                      }
                    />
                  ) : (
                    <div className="nx-table-wrap">
                      <table className="nx-table">
                        <thead>
                          <tr>
                            <th>Código</th>
                            <th>Contato</th>
                            <th>Origem</th>
                            <th>Última Etapa Concluída</th>
                            <th>Pipeline</th>
                            <th>Consentimento</th>
                            <th>Ações</th>
                          </tr>
                        </thead>
                        <tbody>
                          {leadsData.leads.map((lead) => {
                            const stage = leadsData.stages.find((s) => s.id === lead.currentStageId);
                            return (
                              <tr key={lead.id}>
                                <td>
                                  <strong>{lead.leadCode}</strong>
                                </td>
                                <td>
                                  <div style={{ fontWeight: 600 }}>{lead.name || "Visitante"}</div>
                                  <div style={{ fontSize: 12, color: "var(--nx-text-muted)" }}>
                                    {lead.whatsappE164 || lead.email || "—"}
                                  </div>
                                </td>
                                <td>
                                  <CrmBadge tone="blue">{lead.source}</CrmBadge>
                                </td>
                                <td>
                                  {lead.lastCompletedStepLabel ? (
                                    <CrmBadge tone="mint">{lead.lastCompletedStepLabel}</CrmBadge>
                                  ) : (
                                    <span style={{ color: "var(--nx-text-muted)" }}>—</span>
                                  )}
                                </td>
                                <td>
                                  <select
                                    className="nx-select"
                                    style={{ minWidth: 170 }}
                                    disabled={!can("pipeline.move")}
                                    value={stage?.slug || ""}
                                    onChange={async (e) => {
                                      await apiFetch(`/api/v1/crm/leads/${lead.id}/stage`, {
                                        method: "POST",
                                        body: JSON.stringify({ stageSlug: e.target.value }),
                                      });
                                      notify("ok", "Etapa do pipeline atualizada.");
                                      void loadDataForTab();
                                    }}
                                  >
                                    {leadsData.stages.map((s) => (
                                      <option key={s.id} value={s.slug}>
                                        {s.name}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td>
                                  {lead.customerStatus === "unsubscribed" ? (
                                    <CrmBadge tone="red">Opt-out</CrmBadge>
                                  ) : lead.communicationPermission ? (
                                    <CrmBadge tone="mint">Permitido</CrmBadge>
                                  ) : (
                                    <CrmBadge tone="amber">Sem opt-in</CrmBadge>
                                  )}
                                </td>
                                <td>
                                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                    {lead.whatsappE164 && can("inbox.reply") && (
                                      <CrmButton
                                        type="button"
                                        variant="primary"
                                        onClick={() => void openLeadInWhatsApp(lead)}
                                      >
                                        <PhoneCall size={12} /> WhatsApp X1
                                      </CrmButton>
                                    )}
                                    <CrmButton
                                      type="button"
                                      onClick={async () => {
                                        const h = await apiFetch<typeof selectedLeadHistory>(
                                          `/api/v1/crm/leads/${lead.id}/history`,
                                        );
                                        setSelectedLeadHistory(h);
                                      }}
                                    >
                                      Detalhes
                                    </CrmButton>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  </CrmCard>
                )}

                {leadsView === "pipeline" && (
                  <div className="nx-kanban">
                  {leadsData.stages.map((st) => {
                    const cards = leadsData.leads.filter((l) => l.currentStageId === st.id);
                    return (
                      <div key={st.id} className="nx-kanban-col">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <strong style={{ fontSize: 13 }}>
                            {st.position}. {st.name}
                          </strong>
                          <CrmBadge tone={st.slug === "sale_confirmed" ? "mint" : "blue"}>
                            {cards.length}
                          </CrmBadge>
                        </div>
                        {cards.length === 0 ? (
                          <div style={{ fontSize: 12, color: "var(--nx-text-muted)", padding: "10px 4px" }}>
                            Vazio
                          </div>
                        ) : (
                          cards.map((l) => (
                            <div key={l.id} className="nx-kanban-card">
                              <div style={{ fontWeight: 600, fontSize: 13 }}>{l.name || l.leadCode}</div>
                              <div style={{ fontSize: 11.5, color: "var(--nx-text-muted)", marginTop: 3 }}>
                                {l.whatsappE164 || l.email || l.source}
                              </div>
                              {l.lastCompletedStepLabel ? (
                                <div style={{ marginTop: 8 }}>
                                  <CrmBadge tone="mint">{l.lastCompletedStepLabel}</CrmBadge>
                                </div>
                              ) : null}
                              {l.whatsappE164 && can("inbox.reply") ? (
                                <div style={{ marginTop: 8 }}>
                                  <CrmButton
                                    type="button"
                                    style={{ padding: "4px 8px", fontSize: 11.5 }}
                                    onClick={() => void openLeadInWhatsApp(l)}
                                  >
                                    <PhoneCall size={11} /> WhatsApp X1
                                  </CrmButton>
                                </div>
                              ) : null}
                            </div>
                          ))
                        )}
                      </div>
                    );
                  })}
                  </div>
                )}
              </div>
            )}

            {tab === "conversations" && (
              <div style={{ display: "grid", gap: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                  <div>
                    <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>
                      WhatsApp &amp; Atendimento X1
                    </h1>
                    <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--nx-text-secondary)" }}>
                      Inbox oficial (`wa.me` / Twilio / Meta Cloud), Scripts X1 e Base IA supervisionada.
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <CrmButton
                      type="button"
                      variant={waView === "inbox" ? "primary" : "default"}
                      onClick={() => setWaView("inbox")}
                    >
                      <MessageSquare size={14} /> Atendimento
                    </CrmButton>
                    <CrmButton
                      type="button"
                      variant={waView === "scripts" ? "primary" : "default"}
                      onClick={() => setWaView("scripts")}
                    >
                      <MessageSquareText size={14} /> Scripts X1
                    </CrmButton>
                    <CrmButton
                      type="button"
                      variant={waView === "kb" ? "primary" : "default"}
                      onClick={() => setWaView("kb")}
                    >
                      <Bot size={14} /> Base IA
                    </CrmButton>
                    {healthData && (
                      <CrmBadge tone={waReady ? "mint" : "amber"}>
                        <StatusPulse status={waReady ? "online" : "warn"} />
                        {waConnected
                          ? "Conectado"
                          : waClickToChat
                            ? "Click-to-Chat Oficial"
                            : "Credenciais pendentes"}
                      </CrmBadge>
                    )}
                  </div>
                </div>

                {waView === "inbox" && (
                  <div className="nx-wa-grid">
                  <CrmCard>
                    <h3 style={{ marginTop: 0, fontSize: 14 }}>
                      1. Conversas ({filteredConversations.length})
                    </h3>
                    {filteredConversations.length === 0 ? (
                      <CrmEmptyState
                        icon={<MessageSquare size={24} />}
                        title="Inbox vazio"
                        description="Quando mensagens chegarem pelo webhook Meta Cloud API, elas aparecerão aqui."
                      />
                    ) : (
                      <div style={{ display: "grid", gap: 8 }}>
                        {filteredConversations.map((c) => {
                          const lead = inboxData.leads.find((l) => l.id === c.leadId);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSelectedConvId(c.id);
                                if ((c.unreadCount ?? 0) > 0) {
                                  void apiFetch(`/api/v1/crm/inbox/${c.id}/read`, { method: "POST" }).then(() =>
                                    void loadDataForTab(),
                                  );
                                }
                              }}
                              className={`nx-btn ${selectedConvId === c.id ? "nx-btn-primary" : ""}`}
                              style={{ width: "100%", justifyContent: "space-between", textAlign: "left" }}
                            >
                              <span>
                                <strong>{lead?.name || c.externalPhoneE164}</strong>
                                <br />
                                <small style={{ opacity: 0.75 }}>{c.status}</small>
                              </span>
                              <span style={{ display: "flex", gap: 4, alignItems: "center" }}>
                                {(c.unreadCount ?? 0) > 0 && (
                                  <CrmBadge tone="red">{c.unreadCount}</CrmBadge>
                                )}
                                <CrmBadge tone={c.aiPaused ? "amber" : "mint"}>
                                  {c.aiPaused ? "Humano" : "IA"}
                                </CrmBadge>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </CrmCard>

                  <CrmCard>
                    {selectedConversation ? (
                      <>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: 10,
                            paddingBottom: 12,
                            marginBottom: 12,
                            borderBottom: "1px solid var(--nx-border)",
                          }}
                        >
                          <div>
                            <strong>2. {selectedConversation.externalPhoneE164}</strong>
                            <div style={{ fontSize: 12, color: "var(--nx-text-muted)" }}>
                              {selectedConversation.aiPaused
                                ? `IA pausada (${selectedConversation.aiPausedReason || "atendimento humano"})`
                                : "IA supervisionada ativa (KB aprovada)"}
                            </div>
                          </div>
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                            {buildWaMeClientUrl(selectedConversation.externalPhoneE164, replyText) && (
                              <a
                                href={buildWaMeClientUrl(selectedConversation.externalPhoneE164, replyText) || "#"}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="nx-btn"
                                style={{ textDecoration: "none" }}
                              >
                                <ExternalLink size={13} /> Abrir no WhatsApp
                              </a>
                            )}
                            {!selectedConversation.aiPaused ? (
                              <CrmButton
                                type="button"
                                variant="danger"
                                onClick={async () => {
                                  await apiFetch(`/api/v1/crm/inbox/${selectedConversation.id}/takeover`, {
                                    method: "POST",
                                  });
                                  notify("ok", "Atendimento assumido. IA pausada automaticamente.");
                                  void loadDataForTab();
                                }}
                              >
                                Assumir Conversa (Pausar IA)
                              </CrmButton>
                            ) : (
                              <CrmButton
                                type="button"
                                variant="primary"
                                onClick={async () => {
                                  await apiFetch(`/api/v1/crm/inbox/${selectedConversation.id}/release-ai`, {
                                    method: "POST",
                                  });
                                  notify("ok", "IA supervisionada reativada.");
                                  void loadDataForTab();
                                }}
                              >
                                Liberar para IA
                              </CrmButton>
                            )}
                          </div>
                        </div>

                        <div style={{ maxHeight: 300, overflowY: "auto", marginBottom: 14 }}>
                          {selectedConvMessages.map((m) => (
                            <div
                              key={m.id}
                              className={`nx-msg-bubble ${m.direction === "inbound" ? "nx-msg-in" : "nx-msg-out"}`}
                            >
                              <div>{m.contentText}</div>
                              <div style={{ fontSize: 11, color: "var(--nx-text-muted)", marginTop: 4 }}>
                                {m.senderType} • {m.deliveryStatus} •{" "}
                                {new Date(m.createdAt).toLocaleTimeString("pt-BR")}
                              </div>
                            </div>
                          ))}
                        </div>

                        {aiSuggestion && (
                          <div
                            style={{
                              padding: 12,
                              borderRadius: 12,
                              background: "rgba(139, 92, 246, 0.1)",
                              border: "1px solid rgba(139, 92, 246, 0.35)",
                              marginBottom: 12,
                            }}
                          >
                            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--nx-mint)" }}>
                              Sugestão IA ({aiSuggestion.intent})
                            </div>
                            <p style={{ margin: "6px 0", fontSize: 13 }}>{aiSuggestion.suggestedReply}</p>
                            <CrmButton
                              type="button"
                              variant="primary"
                              onClick={() => setReplyText(aiSuggestion.suggestedReply)}
                            >
                              Inserir na Resposta
                            </CrmButton>
                          </div>
                        )}

                        {lastClickToChatUrl && (
                          <div
                            style={{
                              padding: 10,
                              borderRadius: 10,
                              background: "rgba(16, 185, 129, 0.12)",
                              border: "1px solid rgba(16, 185, 129, 0.35)",
                              marginBottom: 12,
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 10,
                              flexWrap: "wrap",
                            }}
                          >
                            <span style={{ fontSize: 12, color: "var(--nx-mint)", fontWeight: 600 }}>
                              Mensagem registrada na fila X1. Dispare no app oficial:
                            </span>
                            <a
                              href={lastClickToChatUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="nx-btn nx-btn-primary"
                              style={{ textDecoration: "none", fontSize: 12, padding: "6px 10px" }}
                            >
                              <ExternalLink size={12} /> Abrir no WhatsApp Business (wa.me)
                            </a>
                          </div>
                        )}

                        <div style={{ display: "grid", gap: 10 }}>
                          <textarea
                            className="nx-textarea"
                            rows={3}
                            placeholder="Escreva a resposta como atendente..."
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                          />
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            <CrmButton
                              type="button"
                              variant="primary"
                              onClick={async () => {
                                if (!replyText.trim()) return;
                                const res = await apiFetch<{
                                  success: boolean;
                                  clickToChatUrl?: string | null;
                                  providerMode?: string;
                                }>(`/api/v1/crm/inbox/${selectedConversation.id}/reply`, {
                                  method: "POST",
                                  body: JSON.stringify({ text: replyText }),
                                });
                                setReplyText("");
                                if (res.clickToChatUrl) {
                                  setLastClickToChatUrl(res.clickToChatUrl);
                                  window.open(res.clickToChatUrl, "_blank", "noopener,noreferrer");
                                  notify("ok", "Registrado no CRM e link wa.me aberto.");
                                } else {
                                  notify("ok", "Mensagem enviada.");
                                }
                                void loadDataForTab();
                              }}
                            >
                              <Send size={14} /> Enviar Resposta
                            </CrmButton>
                            <CrmButton
                              type="button"
                              variant="blue"
                              onClick={async () => {
                                const lastIn = [...selectedConvMessages]
                                  .reverse()
                                  .find((m) => m.direction === "inbound");
                                const sug = await apiFetch<typeof aiSuggestion>(
                                  `/api/v1/crm/inbox/${selectedConversation.id}/ai-suggest`,
                                  {
                                    method: "POST",
                                    body: JSON.stringify({
                                      incomingText: lastIn?.contentText || "como funciona o atendimento?",
                                    }),
                                  },
                                );
                                setAiSuggestion(sug);
                              }}
                            >
                              <Bot size={14} /> Sugestão IA (KB)
                            </CrmButton>
                          </div>
                        </div>
                      </>
                    ) : (
                      <CrmEmptyState
                        icon={<Bot size={28} />}
                        title="2. Conversa Ativa"
                        description="Selecione uma conversa à esquerda para responder ou acionar a IA."
                      />
                    )}
                  </CrmCard>

                  <CrmCard>
                    <h3 style={{ marginTop: 0, fontSize: 14 }}>3. Dados do Lead &amp; Controles</h3>
                    {selectedConversation ? (
                      (() => {
                        const convLead = inboxData.leads.find((l) => l.id === selectedConversation.leadId);
                        const convNotes = inboxData.notes.filter(
                          (n) => n.conversationId === selectedConversation.id || n.leadId === selectedConversation.leadId,
                        );
                        return (
                          <div style={{ display: "grid", gap: 12, fontSize: 12.5 }}>
                            <div>
                              <div style={{ fontWeight: 700, fontSize: 14 }}>{convLead?.name || "Contato sem nome"}</div>
                              <div style={{ color: "var(--nx-text-muted)" }}>
                                {selectedConversation.externalPhoneE164} • Origem: {convLead?.source || "whatsapp"}
                              </div>
                              {buildWaMeClientUrl(selectedConversation.externalPhoneE164) && (
                                <a
                                  href={buildWaMeClientUrl(selectedConversation.externalPhoneE164) || "#"}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="nx-btn"
                                  style={{ marginTop: 8, display: "inline-flex", textDecoration: "none" }}
                                >
                                  <ExternalLink size={12} /> Abrir WhatsApp Business
                                </a>
                              )}
                            </div>

                            <label style={{ display: "grid", gap: 5 }}>
                              <span className="nx-kpi-label">Transferir Representante</span>
                              <select
                                className="nx-select"
                                value={selectedConversation.assignedUserId || ""}
                                onChange={async (e) => {
                                  if (!e.target.value) return;
                                  await apiFetch(`/api/v1/crm/inbox/${selectedConversation.id}/transfer`, {
                                    method: "POST",
                                    body: JSON.stringify({ toUserId: e.target.value }),
                                  });
                                  notify("ok", "Conversa transferida.");
                                  void loadDataForTab();
                                }}
                              >
                                <option value="">Selecionar atendente...</option>
                                {inboxData.users.map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.name} ({u.role})
                                  </option>
                                ))}
                              </select>
                            </label>

                            <div style={{ display: "grid", gap: 6 }}>
                              <span className="nx-kpi-label">Etiquetas / Labels</span>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                                {(selectedConversation.labels ?? []).map((lbl) => (
                                  <CrmBadge key={lbl} tone="blue">{lbl}</CrmBadge>
                                ))}
                              </div>
                              <div style={{ display: "flex", gap: 6 }}>
                                <input
                                  className="nx-input"
                                  placeholder="Nova label (ex: x1_quente)"
                                  value={labelDraft}
                                  onChange={(e) => setLabelDraft(e.target.value)}
                                />
                                <CrmButton
                                  type="button"
                                  onClick={async () => {
                                    if (!labelDraft.trim()) return;
                                    const nextLabels = [...(selectedConversation.labels ?? []), labelDraft.trim()];
                                    await apiFetch(`/api/v1/crm/inbox/${selectedConversation.id}/labels`, {
                                      method: "POST",
                                      body: JSON.stringify({ labels: nextLabels }),
                                    });
                                    setLabelDraft("");
                                    void loadDataForTab();
                                  }}
                                >
                                  +
                                </CrmButton>
                              </div>
                            </div>

                            <div style={{ display: "grid", gap: 6 }}>
                              <span className="nx-kpi-label">Notas Internas ({convNotes.length})</span>
                              <div style={{ display: "flex", gap: 6 }}>
                                <input
                                  className="nx-input"
                                  placeholder="Adicionar nota..."
                                  value={noteInput}
                                  onChange={(e) => setNoteInput(e.target.value)}
                                />
                                <CrmButton
                                  type="button"
                                  onClick={async () => {
                                    if (!noteInput.trim()) return;
                                    await apiFetch(`/api/v1/crm/inbox/${selectedConversation.id}/notes`, {
                                      method: "POST",
                                      body: JSON.stringify({
                                        leadId: selectedConversation.leadId,
                                        noteText: noteInput,
                                      }),
                                    });
                                    setNoteInput("");
                                    notify("ok", "Nota interna salva.");
                                    void loadDataForTab();
                                  }}
                                >
                                  OK
                                </CrmButton>
                              </div>
                              {convNotes.slice(0, 4).map((n) => (
                                <div
                                  key={n.id}
                                  style={{
                                    padding: 8,
                                    borderRadius: 8,
                                    background: "rgba(15, 23, 42, 0.7)",
                                    border: "1px solid var(--nx-border)",
                                  }}
                                >
                                  {n.noteText}
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()
                    ) : (
                      <CrmEmptyState
                        title="Detalhes do Lead"
                        description="Selecione uma conversa para visualizar origem, labels, transferência e notas."
                      />
                    )}
                  </CrmCard>
                  </div>
                )}

                {waView === "kb" && (
                  <CrmCard>
                    <h3 style={{ marginTop: 0, fontSize: 15, fontWeight: 700 }}>
                      Base de Conhecimento Supervisionada ({kbArticles.length})
                    </h3>
                    <form
                      style={{ display: "grid", gap: 10, marginBottom: 16 }}
                      onSubmit={async (e) => {
                        e.preventDefault();
                        await apiFetch("/api/v1/crm/kb", {
                          method: "POST",
                          body: JSON.stringify({
                            slug: kbForm.slug,
                            category: kbForm.category,
                            title: kbForm.title,
                            keywords: kbForm.keywords.split(",").map((s) => s.trim()).filter(Boolean),
                            contentMd: kbForm.contentMd,
                            isApproved: true,
                          }),
                        });
                        setKbForm({ slug: "", category: "faq", title: "", keywords: "", contentMd: "" });
                        notify("ok", "Artigo KB aprovado publicado.");
                        void loadDataForTab();
                      }}
                    >
                      <div className="nx-grid-3">
                        <input
                          className="nx-input"
                          placeholder="slug-do-artigo"
                          value={kbForm.slug}
                          onChange={(e) => setKbForm({ ...kbForm, slug: e.target.value })}
                          required
                        />
                        <input
                          className="nx-input"
                          placeholder="Título do artigo"
                          value={kbForm.title}
                          onChange={(e) => setKbForm({ ...kbForm, title: e.target.value })}
                          required
                        />
                        <input
                          className="nx-input"
                          placeholder="Palavras-chave (vírgula)"
                          value={kbForm.keywords}
                          onChange={(e) => setKbForm({ ...kbForm, keywords: e.target.value })}
                        />
                      </div>
                      <textarea
                        className="nx-textarea"
                        rows={2}
                        placeholder="Conteúdo aprovado (a IA responde apenas com base nestes artigos)."
                        value={kbForm.contentMd}
                        onChange={(e) => setKbForm({ ...kbForm, contentMd: e.target.value })}
                        required
                      />
                      <div>
                        <CrmButton type="submit" variant="primary">
                          Salvar Artigo Aprovado
                        </CrmButton>
                      </div>
                    </form>
                  </CrmCard>
                )}

                {waView === "scripts" && (
                  <div style={{ display: "grid", gap: 16 }}>
                    <CrmCard>
                      <div className="nx-grid-3">
                        <label>
                          <span className="nx-kpi-label">Nome do Lead</span>
                          <input
                            className="nx-input"
                            style={{ marginTop: 6 }}
                            value={scriptVars.primeiro_nome}
                            onChange={(e) => setScriptVars({ ...scriptVars, primeiro_nome: e.target.value })}
                          />
                        </label>
                        <label>
                          <span className="nx-kpi-label">Valor Informado</span>
                          <input
                            className="nx-input"
                            style={{ marginTop: 6 }}
                            value={scriptVars.valor}
                            onChange={(e) => setScriptVars({ ...scriptVars, valor: e.target.value })}
                          />
                        </label>
                        <label>
                          <span className="nx-kpi-label">WhatsApp do Lead (opcional)</span>
                          <input
                            className="nx-input"
                            style={{ marginTop: 6 }}
                            placeholder="+55 61 9..."
                            value={scriptLeadPhone}
                            onChange={(e) => setScriptLeadPhone(e.target.value)}
                          />
                        </label>
                      </div>
                    </CrmCard>

                    <div className="nx-grid-2">
                      {salesScripts.templates.map((sc) => {
                        const preview = sc.conteudo
                          .replace(/\{\{primeiro_nome\}\}|\{\{nome\}\}/gi, scriptVars.primeiro_nome)
                          .replace(/\{\{valor\}\}/gi, scriptVars.valor);
                        const waUrl = buildWaMeClientUrl(scriptLeadPhone, preview);
                        return (
                          <CrmCard key={sc.id} interactive>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                              <strong style={{ fontSize: 14 }}>{sc.titulo}</strong>
                              <CrmBadge tone="mint">{sc.categoria}</CrmBadge>
                            </div>
                            <p style={{ fontSize: 13, color: "var(--nx-text-secondary)", lineHeight: 1.55 }}>
                              {preview}
                            </p>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                              <CrmButton
                                type="button"
                                onClick={async () => {
                                  await navigator.clipboard.writeText(preview);
                                  notify("ok", `Script "${sc.titulo}" copiado!`);
                                }}
                              >
                                <Copy size={13} /> Copiar Texto
                              </CrmButton>
                              {waUrl && (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="nx-btn nx-btn-primary"
                                  style={{ textDecoration: "none" }}
                                >
                                  <ExternalLink size={13} /> Abrir no WhatsApp
                                </a>
                              )}
                            </div>
                          </CrmCard>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === "remarketing" && (
              <div style={{ display: "grid", gap: 18 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                  <div>
                    <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>
                      Remarketing &amp; Automações
                    </h1>
                    <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--nx-text-secondary)" }}>
                      Cancelamento automático se concluir ou pedir PARAR • zero dados clínicos em campanhas.
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <CrmButton
                      type="button"
                      variant={rmkView === "automations" ? "primary" : "default"}
                      onClick={() => setRmkView("automations")}
                    >
                      <Workflow size={14} /> Automações
                    </CrmButton>
                    <CrmButton
                      type="button"
                      variant={rmkView === "templates" ? "primary" : "default"}
                      onClick={() => setRmkView("templates")}
                    >
                      <FileCode2 size={14} /> Templates
                    </CrmButton>
                    {can("automations.manage") && (
                      <CrmButton
                        type="button"
                        variant="primary"
                        onClick={async () => {
                          const tick = await apiFetch<{
                            abandoned: { detected: number };
                            execution: { executed: number; cancelled: number };
                          }>("/api/v1/crm/automations/run-tick", { method: "POST" });
                          notify(
                            "ok",
                            `Ciclo executado: ${tick.abandoned.detected} abandonos, ${tick.execution.executed} envios, ${tick.execution.cancelled} cancelados.`,
                          );
                          void loadDataForTab();
                        }}
                      >
                        <Zap size={14} /> Executar Ciclo Agora
                      </CrmButton>
                    )}
                  </div>
                </div>

                {autoData.analytics && (
                  <div className="nx-kpi-grid">
                    <CrmCard>
                      <div className="nx-kpi-label">Elegíveis (Opt-in)</div>
                      <div className="nx-kpi-value">{autoData.analytics.eligibleLeads}</div>
                    </CrmCard>
                    <CrmCard>
                      <div className="nx-kpi-label">Agendadas</div>
                      <div className="nx-kpi-value">{autoData.analytics.messagesScheduled}</div>
                    </CrmCard>
                    <CrmCard>
                      <div className="nx-kpi-label">Enviadas / Entregues</div>
                      <div className="nx-kpi-value">
                        {autoData.analytics.messagesSent} / {autoData.analytics.messagesDelivered}
                      </div>
                    </CrmCard>
                    <CrmCard>
                      <div className="nx-kpi-label">Recuperações Atribuídas</div>
                      <div className="nx-kpi-value" style={{ color: "var(--nx-mint)" }}>
                        {autoData.analytics.completedRequests}
                      </div>
                    </CrmCard>
                  </div>
                )}

                {rmkView === "automations" ? (
                  <>
                    <CrmCard>
                      <h3 style={{ marginTop: 0, fontSize: 15, fontWeight: 700 }}>Criar Fluxo de Automação</h3>
                      <form
                        style={{ display: "grid", gap: 10 }}
                        onSubmit={async (e) => {
                          e.preventDefault();
                          await apiFetch("/api/v1/crm/automations", {
                            method: "POST",
                            body: JSON.stringify({
                              name: newAutoForm.name,
                              description: newAutoForm.description,
                              triggerEvent: newAutoForm.triggerEvent,
                              waitMinutes: Number(newAutoForm.waitMinutes),
                              actions: [
                                { type: "send_whatsapp_template", templateName: newAutoForm.templateName },
                              ],
                            }),
                          });
                          setNewAutoForm({ ...newAutoForm, name: "", description: "" });
                          notify("ok", "Automação criada com exclusões automáticas ativas.");
                          void loadDataForTab();
                        }}
                      >
                        <input
                          className="nx-input"
                          placeholder="Nome do fluxo"
                          value={newAutoForm.name}
                          onChange={(e) => setNewAutoForm({ ...newAutoForm, name: e.target.value })}
                          required
                        />
                        <input
                          className="nx-input"
                          placeholder="Descrição"
                          value={newAutoForm.description}
                          onChange={(e) => setNewAutoForm({ ...newAutoForm, description: e.target.value })}
                        />
                        <div className="nx-grid-3">
                          <select
                            className="nx-select"
                            value={newAutoForm.triggerEvent}
                            onChange={(e) => setNewAutoForm({ ...newAutoForm, triggerEvent: e.target.value })}
                          >
                            <option value="form.abandoned">Gatilho: form.abandoned</option>
                            <option value="checkout.started">Gatilho: checkout.started</option>
                            <option value="payment.pending">Gatilho: payment.pending</option>
                            <option value="lead.created">Gatilho: lead.created</option>
                          </select>
                          <input
                            className="nx-input"
                            type="number"
                            min={0}
                            value={newAutoForm.waitMinutes}
                            onChange={(e) => setNewAutoForm({ ...newAutoForm, waitMinutes: Number(e.target.value) })}
                          />
                          <select
                            className="nx-select"
                            value={newAutoForm.templateName}
                            onChange={(e) => setNewAutoForm({ ...newAutoForm, templateName: e.target.value })}
                          >
                            {autoData.templates.map((t) => (
                              <option key={t.id} value={t.name}>
                                {t.name} ({t.category})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <CrmButton type="submit" variant="primary">
                            Salvar Automação
                          </CrmButton>
                        </div>
                      </form>
                    </CrmCard>

                    <CrmCard>
                      <h3 style={{ marginTop: 0, fontSize: 15, fontWeight: 700 }}>
                        Fluxos Cadastrados ({autoData.automations.length})
                      </h3>
                      {autoData.automations.length === 0 ? (
                        <CrmEmptyState
                          title="Nenhum fluxo configurado"
                          description="Crie um fluxo acima para acompanhar abandonos respeitando opt-in."
                        />
                      ) : (
                        autoData.automations.map((a) => (
                          <div
                            key={a.id}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              padding: "12px 0",
                              borderBottom: "1px solid var(--nx-border)",
                            }}
                          >
                            <div>
                              <strong>{a.name}</strong>{" "}
                              <CrmBadge tone="blue">{a.triggerEvent}</CrmBadge>{" "}
                              <span style={{ fontSize: 12, color: "var(--nx-text-muted)" }}>
                                Espera {a.waitMinutes}min • Máx {a.maxRunsPerLead}x
                              </span>
                            </div>
                            <CrmButton
                              type="button"
                              variant={a.isActive ? "danger" : "primary"}
                              onClick={async () => {
                                await apiFetch(`/api/v1/crm/automations/${a.id}/toggle`, {
                                  method: "POST",
                                  body: JSON.stringify({ isActive: !a.isActive }),
                                });
                                void loadDataForTab();
                              }}
                            >
                              {a.isActive ? "Pausar" : "Ativar"}
                            </CrmButton>
                          </div>
                        ))
                      )}
                    </CrmCard>
                  </>
                ) : (
                  <CrmCard>
                    <h3 style={{ marginTop: 0, fontSize: 15, fontWeight: 700 }}>Criar Template Discreto (LGPD)</h3>
                    <form
                      style={{ display: "grid", gap: 10 }}
                      onSubmit={async (e) => {
                        e.preventDefault();
                        try {
                          await apiFetch("/api/v1/crm/templates", {
                            method: "POST",
                            body: JSON.stringify(newTplForm),
                          });
                          setNewTplForm({ name: "", category: "remarketing", bodyText: "" });
                          notify("ok", "Template validado e aprovado.");
                          void loadDataForTab();
                        } catch (err) {
                          notify("error", err instanceof Error ? err.message : "Erro ao validar template.");
                        }
                      }}
                    >
                      <div className="nx-grid-2">
                        <input
                          className="nx-input"
                          placeholder="nome_do_template"
                          value={newTplForm.name}
                          onChange={(e) => setNewTplForm({ ...newTplForm, name: e.target.value })}
                          required
                        />
                        <select
                          className="nx-select"
                          value={newTplForm.category}
                          onChange={(e) =>
                            setNewTplForm({
                              ...newTplForm,
                              category: e.target.value as TemplateItem["category"],
                            })
                          }
                        >
                          <option value="remarketing">Remarketing</option>
                          <option value="utility">Utilidade</option>
                          <option value="support">Suporte</option>
                        </select>
                      </div>
                      <textarea
                        className="nx-textarea"
                        rows={3}
                        placeholder="Sem citar CID/doença e com 'Responda PARAR'."
                        value={newTplForm.bodyText}
                        onChange={(e) => setNewTplForm({ ...newTplForm, bodyText: e.target.value })}
                        required
                      />
                      <div>
                        <CrmButton type="submit" variant="blue">
                          Validar &amp; Salvar Template
                        </CrmButton>
                      </div>
                    </form>
                  </CrmCard>
                )}
              </div>
            )}

            {tab === "integrations" && (
              <div style={{ display: "grid", gap: 18 }}>
                <div>
                  <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>Saúde das Integrações</h1>
                  <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--nx-text-secondary)" }}>
                    Estado verificado em comum com o Painel Admin — segredos permanecem isolados no backend.
                  </p>
                </div>

                {healthData && (
                  <div className="nx-grid-2">
                    <CrmCard interactive>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <h3 style={{ margin: 0, fontSize: 16 }}>Meu Atestado Core ↔ CRM</h3>
                        <CrmBadge tone={healthData.coreSync.status === "connected" ? "mint" : "blue"}>
                          <StatusPulse status="online" />
                          {healthData.coreSync.status === "connected" ? "Conectado" : "Pronto para eventos"}
                        </CrmBadge>
                      </div>
                      <div style={{ marginTop: 16, display: "grid", gap: 8, fontSize: 13 }}>
                        <div>Eventos ingeridos: <strong>{healthData.coreSync.receivedEvents}</strong></div>
                        <div>Pendentes: <strong>{healthData.coreSync.pendingEvents}</strong></div>
                        <div>Falhos: <strong>{healthData.coreSync.failedEvents}</strong></div>
                        <div style={{ color: "var(--nx-text-muted)" }}>
                          Última sincronização:{" "}
                          {healthData.coreSync.lastSyncedAt
                            ? new Date(healthData.coreSync.lastSyncedAt).toLocaleString("pt-BR")
                            : "Aguardando"}
                        </div>
                      </div>
                    </CrmCard>

                    <CrmCard interactive>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <h3 style={{ margin: 0, fontSize: 16 }}>{healthData.whatsappCloud.provider}</h3>
                        <CrmBadge tone={waReady ? "mint" : "amber"}>
                          <StatusPulse status={waReady ? "online" : "warn"} />
                          {waConnected
                            ? "Conectado"
                            : waClickToChat
                              ? "Click-to-Chat Oficial Ativo"
                              : "Desconectado"}
                        </CrmBadge>
                      </div>
                      <div style={{ marginTop: 16, display: "grid", gap: 8, fontSize: 13 }}>
                        <div>
                          Identificador:{" "}
                          <strong>
                            {healthData.whatsappCloud.phoneNumberIdMasked ||
                              healthData.whatsappCloud.businessNumberMasked ||
                              "Não configurado"}
                          </strong>
                        </div>
                        <div>Webhook Meta: <strong>{healthData.whatsappCloud.webhookConfigured ? "Ativo" : "Pendente"}</strong></div>
                        <div>
                          Entregas: {healthData.whatsappCloud.deliveryStats.sent} env. •{" "}
                          {healthData.whatsappCloud.deliveryStats.delivered} entr. •{" "}
                          {healthData.whatsappCloud.deliveryStats.failed} falhas
                        </div>
                      </div>
                    </CrmCard>
                  </div>
                )}

                <CrmCard>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
                        Webhooks Oficiais Prontos (Plug &amp; Play)
                      </h3>
                      <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--nx-text-muted)" }}>
                        Quando cadastrar as chaves na Vercel (Twilio BSP ou Meta Cloud), aponte o webhook para uma destas URLs:
                      </p>
                    </div>
                  </div>
                  <div style={{ display: "grid", gap: 10 }}>
                    {[
                      {
                        label: "Twilio WhatsApp Business (BSP Oficial — POST)",
                        url: `${typeof window !== "undefined" ? window.location.origin : "https://www.meuatestado.co"}/api/v1/crm/webhooks/whatsapp-twilio`,
                      },
                      {
                        label: "Meta WhatsApp Cloud API (Direto — GET/POST)",
                        url: `${typeof window !== "undefined" ? window.location.origin : "https://www.meuatestado.co"}/api/v1/crm/whatsapp/webhook`,
                      },
                    ].map((wh) => (
                      <div
                        key={wh.url}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 10,
                          flexWrap: "wrap",
                          padding: "10px 12px",
                          borderRadius: 10,
                          background: "rgba(15, 23, 42, 0.65)",
                          border: "1px solid var(--nx-border)",
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--nx-text-secondary)" }}>
                            {wh.label}
                          </div>
                          <code style={{ fontSize: 12, color: "var(--nx-mint)", wordBreak: "break-all" }}>
                            {wh.url}
                          </code>
                        </div>
                        <CrmButton
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(wh.url);
                            notify("ok", "URL do webhook copiada!");
                          }}
                        >
                          <Copy size={13} /> Copiar URL
                        </CrmButton>
                      </div>
                    ))}
                  </div>
                </CrmCard>
              </div>
            )}

            {tab === "settings" && (
              <div style={{ display: "grid", gap: 18 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                  <div>
                    <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>
                      Configurações &amp; Governança
                    </h1>
                    <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--nx-text-secondary)" }}>
                      Gerencie sua equipe de atendimento X1, permissões RBAC e trilha LGPD.
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <CrmButton
                      type="button"
                      variant={settingsView === "team" ? "primary" : "default"}
                      onClick={() => setSettingsView("team")}
                    >
                      <UserCheck size={14} /> Equipe &amp; Acessos
                    </CrmButton>
                    <CrmButton
                      type="button"
                      variant={settingsView === "audit" ? "primary" : "default"}
                      onClick={() => setSettingsView("audit")}
                    >
                      <ShieldCheck size={14} /> LGPD &amp; Auditoria
                    </CrmButton>
                  </div>
                </div>

                {settingsView === "team" && can("users.manage") && (
                  <CrmCard>
                    <h3 style={{ marginTop: 0, fontSize: 15 }}>Novo Membro da Equipe</h3>
                    <form
                      className="nx-grid-3"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        await apiFetch("/api/v1/crm/users", {
                          method: "POST",
                          body: JSON.stringify(newUserForm),
                        });
                        setNewUserForm({ name: "", email: "", password: "", role: "sales_agent" });
                        notify("ok", "Usuário criado.");
                        void loadDataForTab();
                      }}
                    >
                      <input
                        className="nx-input"
                        placeholder="Nome"
                        value={newUserForm.name}
                        onChange={(e) => setNewUserForm({ ...newUserForm, name: e.target.value })}
                        required
                      />
                      <input
                        className="nx-input"
                        type="email"
                        placeholder="E-mail"
                        value={newUserForm.email}
                        onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                        required
                      />
                      <input
                        className="nx-input"
                        type="password"
                        placeholder="Senha (mín. 10)"
                        value={newUserForm.password}
                        onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                        required
                      />
                      <select
                        className="nx-select"
                        value={newUserForm.role}
                        onChange={(e) =>
                          setNewUserForm({ ...newUserForm, role: e.target.value as CrmUser["role"] })
                        }
                      >
                        <option value="sales_agent">sales_agent</option>
                        <option value="support_agent">support_agent</option>
                        <option value="manager">manager</option>
                        <option value="auditor">auditor</option>
                        <option value="super_admin">super_admin</option>
                      </select>
                      <CrmButton type="submit" variant="primary">
                        Adicionar Usuário
                      </CrmButton>
                    </form>
                  </CrmCard>
                )}

                {settingsView === "audit" && (
                  <CrmCard>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                      <h3 style={{ margin: 0, fontSize: 15 }}>Logs de Auditoria ({auditData.auditLogs.length})</h3>
                      <CrmBadge tone="mint">
                        <ShieldCheck size={12} /> Supressões LGPD: {auditData.suppressionList.length}
                      </CrmBadge>
                    </div>
                    <div className="nx-table-wrap">
                      <table className="nx-table">
                        <thead>
                          <tr>
                            <th>Data</th>
                            <th>Ação</th>
                            <th>Recurso</th>
                            <th>Ator</th>
                          </tr>
                        </thead>
                        <tbody>
                          {auditData.auditLogs.slice(0, 40).map((log) => (
                            <tr key={log.id}>
                              <td>{new Date(log.createdAt).toLocaleString("pt-BR")}</td>
                              <td>
                                <code>{log.action}</code>
                              </td>
                              <td>
                                {log.resourceType}:{log.resourceId}
                              </td>
                              <td>{log.actorType}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </CrmCard>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      <CrmModal open={showNewLeadModal} title="Novo Lead Manual" onClose={() => setShowNewLeadModal(false)}>
        <form
          style={{ display: "grid", gap: 12 }}
          onSubmit={async (e) => {
            e.preventDefault();
            await apiFetch("/api/v1/crm/leads", {
              method: "POST",
              body: JSON.stringify(newLeadForm),
            });
            setShowNewLeadModal(false);
            setNewLeadForm({
              name: "",
              whatsapp: "",
              email: "",
              source: "whatsapp_direct",
              communicationPermission: true,
            });
            notify("ok", "Lead salvo e deduplicado com sucesso.");
            void loadDataForTab();
          }}
        >
          <input
            className="nx-input"
            placeholder="Nome completo"
            value={newLeadForm.name}
            onChange={(e) => setNewLeadForm({ ...newLeadForm, name: e.target.value })}
          />
          <input
            className="nx-input"
            placeholder="WhatsApp (ex: 11999998888)"
            value={newLeadForm.whatsapp}
            onChange={(e) => setNewLeadForm({ ...newLeadForm, whatsapp: e.target.value })}
          />
          <input
            className="nx-input"
            placeholder="E-mail"
            value={newLeadForm.email}
            onChange={(e) => setNewLeadForm({ ...newLeadForm, email: e.target.value })}
          />
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={newLeadForm.communicationPermission}
              onChange={(e) =>
                setNewLeadForm({ ...newLeadForm, communicationPermission: e.target.checked })
              }
            />
            Autorização ativa de comunicação (LGPD opt-in)
          </label>
          <CrmButton type="submit" variant="primary">
            Salvar Lead
          </CrmButton>
        </form>
      </CrmModal>

      <CrmDrawer
        open={Boolean(selectedLeadHistory)}
        title={selectedLeadHistory ? `Lead ${selectedLeadHistory.lead.leadCode}` : ""}
        onClose={() => setSelectedLeadHistory(null)}
      >
        {selectedLeadHistory && (
          <div style={{ display: "grid", gap: 14 }}>
            <div style={{ fontSize: 13, color: "var(--nx-text-secondary)" }}>
              <div><strong>Nome:</strong> {selectedLeadHistory.lead.name || "—"}</div>
              <div><strong>Contato:</strong> {selectedLeadHistory.lead.whatsappE164 || selectedLeadHistory.lead.email || "—"}</div>
              <div><strong>Última etapa:</strong> {selectedLeadHistory.lead.lastCompletedStepLabel || "Não registrada"}</div>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              {can("audit.read") && (
                <CrmButton
                  type="button"
                  onClick={async () => {
                    const data = await apiFetch(
                      `/api/v1/crm/leads/${selectedLeadHistory.lead.id}/export`,
                      { method: "POST" },
                    );
                    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = `lgpd-${selectedLeadHistory.lead.leadCode}.json`;
                    a.click();
                    notify("ok", "Exportação LGPD gerada.");
                  }}
                >
                  Exportar DSAR
                </CrmButton>
              )}
              {can("users.manage") && (
                <CrmButton
                  type="button"
                  variant="danger"
                  onClick={async () => {
                    await apiFetch(`/api/v1/crm/leads/${selectedLeadHistory.lead.id}/anonymize`, {
                      method: "POST",
                      body: JSON.stringify({ reason: "solicitacao_titular" }),
                    });
                    notify("ok", "Lead anonimizado conforme LGPD.");
                    setSelectedLeadHistory(null);
                    void loadDataForTab();
                  }}
                >
                  Anonimizar LGPD
                </CrmButton>
              )}
            </div>

            <h4 style={{ margin: "8px 0 4px", fontSize: 13 }}>Eventos ({selectedLeadHistory.events.length})</h4>
            <div style={{ display: "grid", gap: 8 }}>
              {selectedLeadHistory.events.map((ev) => (
                <div
                  key={ev.id}
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    background: "rgba(15, 23, 42, 0.7)",
                    border: "1px solid var(--nx-border)",
                    fontSize: 12,
                  }}
                >
                  <CrmBadge tone="mint">{ev.eventType}</CrmBadge>{" "}
                  <span style={{ color: "var(--nx-text-muted)" }}>
                    {new Date(ev.occurredAt).toLocaleString("pt-BR")}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </CrmDrawer>
    </div>
  );
}
