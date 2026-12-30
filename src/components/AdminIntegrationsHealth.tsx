import { useCallback, useEffect, useState } from "react";
import {
  adminAlterarGatewayAtivo,
  adminObterConfigGateway,
  adminObterSaudeIntegracoes,
  adminReprocessarOutboxCrm,
  adminSincronizarPagamentosPendentes,
  adminTestarGateway,
} from "@/lib/admin.functions";

type HealthData = Awaited<ReturnType<typeof adminObterSaudeIntegracoes>>;
type GatewayConfigData = Awaited<ReturnType<typeof adminObterConfigGateway>>;

export function AdminIntegrationsHealth({ session }: { session: string }) {
  const [data, setData] = useState<HealthData | null>(null);
  const [gatewayCfg, setGatewayCfg] = useState<GatewayConfigData | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyRetry, setBusyRetry] = useState(false);
  const [busyGateway, setBusyGateway] = useState<"" | "ryzehub" | "cyberhub">("");
  const [testingGateway, setTestingGateway] = useState<"" | "ryzehub" | "cyberhub">("");
  const [syncingPix, setSyncingPix] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const carregar = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const [resSettled, gwSettled] = await Promise.allSettled([
        adminObterSaudeIntegracoes({ data: { session } }),
        adminObterConfigGateway({ data: { session } }),
      ]);
      if (resSettled.status === "fulfilled") {
        setData(resSettled.value);
      }
      if (gwSettled.status === "fulfilled") {
        setGatewayCfg(gwSettled.value);
      }
      if (resSettled.status === "rejected" && gwSettled.status === "rejected") {
        const raw =
          resSettled.reason instanceof Error
            ? resSettled.reason.message
            : "Erro ao verificar integrações.";
        setErr(
          raw.includes("<!doctype") || raw.includes("<html")
            ? "Nova versão no ar — recarregue a página (F5) para atualizar o painel."
            : raw,
        );
      }
    } catch (e) {
      const raw = e instanceof Error ? e.message : "Erro ao verificar integrações.";
      setErr(
        raw.includes("<!doctype") || raw.includes("<html")
          ? "Nova versão no ar — recarregue a página (F5) para atualizar o painel."
          : raw,
      );
    } finally {
      setLoading(false);
    }
  }, [session]);

  async function onTrocarGateway(provider: "ryzehub" | "cyberhub") {
    setBusyGateway(provider);
    setMsg("");
    setErr("");
    try {
      const res = await adminAlterarGatewayAtivo({ data: { session, provider } });
      setGatewayCfg(res);
      setMsg(
        `Gateway PIX alterado para ${provider === "ryzehub" ? "RyzeHub Payments" : "CyberHub"}. Checkout e links já estão usando esta conta.`,
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Erro ao alterar gateway.");
    } finally {
      setBusyGateway("");
    }
  }

  async function onTestarGateway(provider: "ryzehub" | "cyberhub") {
    setTestingGateway(provider);
    setMsg("");
    setErr("");
    try {
      const res = await adminTestarGateway({ data: { session, provider } });
      if (res.ok) setMsg(`[${provider.toUpperCase()}] ${res.message}`);
      else setErr(`[${provider.toUpperCase()}] ${res.message}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Erro ao testar gateway.");
    } finally {
      setTestingGateway("");
    }
  }

  async function onSincronizarPixPendentes() {
    setSyncingPix(true);
    setMsg("");
    setErr("");
    try {
      const res = await adminSincronizarPagamentosPendentes({ data: { session } });
      setMsg(
        `Sincronização concluída: ${res.verificados} Pix pendente(s) verificado(s), ${res.confirmados} pagamento(s) confirmado(s) agora.`,
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Erro ao sincronizar pagamentos pendentes.");
    } finally {
      setSyncingPix(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function onReprocessar() {
    setBusyRetry(true);
    setMsg("");
    setErr("");
    try {
      const res = await adminReprocessarOutboxCrm({ data: { session } });
      setMsg(
        `Reprocessamento concluído: ${res.attempted} tentativa(s), ${res.delivered} entregue(s), ${res.stillFailed} falha(s).`,
      );
      await carregar();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Erro ao reprocessar eventos.");
    } finally {
      setBusyRetry(false);
    }
  }

  return (
    <div className="mt-4 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Saúde das Integrações (Core ↔ CRM &amp; WhatsApp Oficial)
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Estado centralizado sincronizado com o CRM independente — nenhum token ou segredo é exposto no cliente.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void carregar()}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {loading ? "Verificando…" : "Atualizar status"}
          </button>
          <button
            type="button"
            disabled={busyRetry}
            onClick={() => void onReprocessar()}
            className="rounded-lg bg-[#00995D] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {busyRetry ? "Reprocessando…" : "Reprocessar eventos pendentes"}
          </button>
        </div>
      </div>

      {msg ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {msg}
        </div>
      ) : null}
      {err ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {err}
        </div>
      ) : null}

      {gatewayCfg ? (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Gateway PIX Ativa (Checkout do site &amp; Links de pagamento)
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Escolha qual gateway gera novos pagamentos PIX agora. Webhooks das duas continuam ativos.
              </p>
            </div>
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
              Ativa: {gatewayCfg.activeProvider === "ryzehub" ? "RyzeHub Payments" : "CyberHub"}
            </span>
            <button
              type="button"
              disabled={syncingPix}
              onClick={() => void onSincronizarPixPendentes()}
              className="rounded-lg border border-[#00995D] bg-white px-3 py-1 text-xs font-semibold text-[#00995D] hover:bg-emerald-50 disabled:opacity-50"
            >
              {syncingPix ? "Sincronizando…" : "Sincronizar Pix pendentes"}
            </button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {(["ryzehub", "cyberhub"] as const).map((id) => {
              const p = gatewayCfg.providers[id];
              const isActive = gatewayCfg.activeProvider === id;
              return (
                <div
                  key={id}
                  className={`rounded-xl border p-4 transition ${
                    isActive
                      ? "border-[#00995D] bg-emerald-50/40"
                      : "border-slate-200 bg-slate-50/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-slate-900">{p.label}</p>
                      <p className="font-mono text-[11px] text-slate-400">{p.apiBase}</p>
                    </div>
                    {isActive ? (
                      <span className="rounded-full bg-[#00995D] px-2.5 py-0.5 text-[10px] font-bold uppercase text-white">
                        Ativa agora
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busyGateway !== ""}
                        onClick={() => void onTrocarGateway(id)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:border-[#00995D] hover:text-[#00995D] disabled:opacity-50"
                      >
                        {busyGateway === id ? "Ativando…" : `Usar ${p.label.split(" ")[0]}`}
                      </button>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
                    <span
                      className={`rounded px-2 py-0.5 font-semibold ${
                        p.apiKeyConfigured
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-amber-100 text-amber-900"
                      }`}
                    >
                      API Key: {p.apiKeyConfigured ? "Configurada" : "Pendente na Vercel"}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 font-semibold ${
                        p.webhookSecretConfigured
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-amber-100 text-amber-900"
                      }`}
                    >
                      Webhook Secret: {p.webhookSecretConfigured ? "Configurado" : "Pendente na Vercel"}
                    </span>
                    <button
                      type="button"
                      disabled={testingGateway !== ""}
                      onClick={() => void onTestarGateway(id)}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {testingGateway === id ? "Testando…" : "Testar chave"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {data?.success ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Sincronização Core ↔ CRM</h3>
              <span
                className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  data.crmReachable && data.outbox.targetConfigured
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-amber-100 text-amber-800"
                }`}
              >
                {data.crmReachable && data.outbox.targetConfigured
                  ? "Conectado"
                  : data.outbox.targetConfigured
                    ? "CRM offline / fila local"
                    : "Webhook não configurado"}
              </span>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-slate-50 p-3">
                <dt className="text-slate-500">Eventos no outbox</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900">{data.outbox.totalEvents}</dd>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <dt className="text-slate-500">Entregues ao CRM</dt>
                <dd className="mt-1 text-lg font-bold text-emerald-700">
                  {data.outbox.deliveredCount}
                </dd>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <dt className="text-slate-500">Pendentes</dt>
                <dd className="mt-1 text-lg font-bold text-amber-700">
                  {data.outbox.pendingCount}
                </dd>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <dt className="text-slate-500">Falhos (retry disponível)</dt>
                <dd className="mt-1 text-lg font-bold text-red-700">{data.outbox.failedCount}</dd>
              </div>
            </dl>

            <div className="mt-4 space-y-1 text-xs text-slate-600">
              <div>
                <strong>Último sync Core:</strong>{" "}
                {data.outbox.lastSuccessAt
                  ? new Date(data.outbox.lastSuccessAt).toLocaleString("pt-BR")
                  : "Aguardando primeiro evento"}
              </div>
              {data.crmHealth ? (
                <div>
                  <strong>Eventos ingeridos no CRM:</strong> {data.crmHealth.coreSync.receivedEvents}
                </div>
              ) : null}
              {data.outbox.lastError ? (
                <div className="text-red-600">
                  <strong>Último erro:</strong> {data.outbox.lastError}
                </div>
              ) : null}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                WhatsApp Oficial (Única Fonte)
              </h3>
              <span
                className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  data.crmHealth?.whatsappCloud.status === "connected"
                    ? "bg-emerald-100 text-emerald-800"
                    : data.crmHealth?.whatsappCloud.status === "click_to_chat_active"
                      ? "bg-blue-100 text-blue-800"
                      : "bg-slate-200 text-slate-700"
                }`}
              >
                {data.crmHealth?.whatsappCloud.status === "connected"
                  ? "Conectado"
                  : data.crmHealth?.whatsappCloud.status === "click_to_chat_active"
                    ? "Click-to-Chat Oficial Ativo (wa.me)"
                    : data.crmReachable
                      ? "Desconectado (sem tokens Meta)"
                      : "Indisponível (CRM offline)"}
              </span>
            </div>

            {data.crmHealth ? (
              <>
                <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <dt className="text-slate-500">Conversas no Inbox</dt>
                    <dd className="mt-1 text-lg font-bold text-slate-900">
                      {data.crmHealth.whatsappCloud.conversationsCount}
                    </dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <dt className="text-slate-500">Opt-outs / Supressão</dt>
                    <dd className="mt-1 text-lg font-bold text-slate-900">
                      {data.crmHealth.whatsappCloud.optOutCount}
                    </dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <dt className="text-slate-500">Entregues / Lidas</dt>
                    <dd className="mt-1 text-lg font-bold text-emerald-700">
                      {data.crmHealth.whatsappCloud.deliveryStats.delivered +
                        data.crmHealth.whatsappCloud.deliveryStats.read}
                    </dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <dt className="text-slate-500">Falhas de entrega</dt>
                    <dd className="mt-1 text-lg font-bold text-red-700">
                      {data.crmHealth.whatsappCloud.deliveryStats.failed}
                    </dd>
                  </div>
                </dl>
                <div className="mt-4 space-y-1 text-xs text-slate-600">
                  <div>
                    <strong>Provedor:</strong> {data.crmHealth.whatsappCloud.provider} (
                    {data.crmHealth.whatsappCloud.apiVersion})
                  </div>
                  <div>
                    <strong>Identificador:</strong>{" "}
                    {data.crmHealth.whatsappCloud.phoneNumberIdMasked ||
                      data.crmHealth.whatsappCloud.businessNumberMasked ||
                      "Não configurado"}{" "}
                    • <strong>Webhook Meta/BSP:</strong>{" "}
                    {data.crmHealth.whatsappCloud.webhookConfigured ? "Ativo" : "Pendente"}
                  </div>
                </div>
              </>
            ) : (
              <p className="mt-4 text-xs text-slate-500">
                Conecte a API do CRM (<code>CRM_API_INTERNAL_URL</code>) para consultar em tempo real
                o estado da conexão WhatsApp Cloud API.
              </p>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
