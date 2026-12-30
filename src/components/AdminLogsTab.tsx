import { useCallback, useEffect, useMemo, useState } from "react";
import { adminListarLogs } from "@/lib/admin.functions";

type LogRow = {
  id: string;
  tipo: string;
  resumo: string;
  referenciaId?: string;
  actorId?: string;
  actorNome?: string;
  actorEmail?: string;
  actorRole?: "owner" | "vendedor" | "sistema";
  status?: "ok" | "erro" | "aviso";
  detalhes?: string;
  ip?: string;
  em: string;
};

const TIPO_LABELS: Record<string, string> = {
  "auth.login_success": "Login efetuado",
  "auth.login_failed": "Login falhou",
  "request.manual_created": "Atestado manual gerado",
  "request.manual_updated": "Documento editado",
  "request.manual_failed": "Falha ao gerar manual",
  "document.pdf_generated": "PDF final baixado",
  "document.pdf_viewed": "PDF visualizado",
  "document.revoked": "Documento revogado",
  "payment_link.created": "Link de pagamento criado",
  "payment_link.failed": "Falha no link de pagamento",
  "request.status_updated": "Status alterado",
  "request.assigned_seller": "Vendedor atribuído",
  "request.deleted": "Cliente excluído",
  "team.impersonated": "Acesso ao painel vendedor",
  "team.member_created": "Vendedor cadastrado",
  "team.member_updated": "Vendedor atualizado",
  "team.member_deleted": "Vendedor removido",
};

function labelTipo(tipo: string) {
  return TIPO_LABELS[tipo] || tipo;
}

function formatarDataBr(iso: string) {
  try {
    return new Date(iso).toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function AdminLogsTab({ session }: { session: string }) {
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [resumo, setResumo] = useState({ total: 0, erros: 0, hoje: 0 });
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [filtroActor, setFiltroActor] = useState("todos");
  const [filtroStatus, setFiltroStatus] = useState<"todos" | "ok" | "erro" | "aviso">("todos");

  const carregar = useCallback(async () => {
    setLoading(true);
    setErro("");
    try {
      const res = await adminListarLogs({ data: { session, limit: 1000 } });
      if (res.success) {
        setLogs(res.logs);
        setResumo(res.resumo);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar logs");
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const atores = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of logs) {
      const key = l.actorEmail || l.actorNome || l.actorId;
      if (!key) continue;
      const label = l.actorNome
        ? l.actorEmail && l.actorEmail !== l.actorNome
          ? `${l.actorNome} (${l.actorEmail})`
          : l.actorNome
        : key;
      if (!map.has(key)) map.set(key, label);
    }
    return Array.from(map.entries());
  }, [logs]);

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return logs.filter((l) => {
      const statusNorm: "ok" | "erro" | "aviso" =
        l.status || (l.tipo.endsWith("_failed") ? "erro" : "ok");
      if (filtroStatus !== "todos" && statusNorm !== filtroStatus) return false;
      if (filtroActor !== "todos") {
        const key = l.actorEmail || l.actorNome || l.actorId || "";
        if (key !== filtroActor) return false;
      }
      if (!q) return true;
      const haystack = [
        l.tipo,
        labelTipo(l.tipo),
        l.resumo,
        l.detalhes,
        l.actorNome,
        l.actorEmail,
        l.referenciaId,
        l.ip,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [logs, busca, filtroActor, filtroStatus]);

  return (
    <div className="mt-4 space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
            Eventos registrados
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{resumo.total}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
            Ações hoje (BRT)
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{resumo.hoje}</p>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50/60 p-4 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wide text-red-600">
            Erros / Falhas
          </p>
          <p className="mt-1 text-2xl font-bold text-red-700">{resumo.erros}</p>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Registro de atividades (Logs do sistema)
            </h2>
            <p className="text-xs text-slate-500">
              Logins, criações manuais, erros de geração, downloads de PDF, links e alterações de status.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void carregar()}
            disabled={loading}
            className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            {loading ? "Atualizando…" : "Atualizar logs"}
          </button>
        </div>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-4">
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por nome, e-mail, erro, paciente…"
            className="sm:col-span-2 h-9 rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#00995D]"
          />
          <select
            value={filtroActor}
            onChange={(e) => setFiltroActor(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm outline-none focus:border-[#00995D]"
          >
            <option value="todos">Todos os usuários</option>
            {atores.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <select
            value={filtroStatus}
            onChange={(e) =>
              setFiltroStatus(e.target.value as "todos" | "ok" | "erro" | "aviso")
            }
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm outline-none focus:border-[#00995D]"
          >
            <option value="todos">Todos os status</option>
            <option value="erro">Somente Erros / Falhas</option>
            <option value="ok">Somente Sucesso</option>
            <option value="aviso">Somente Avisos</option>
          </select>
        </div>

        {erro ? (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {erro}
          </div>
        ) : null}

        <div className="mt-4 space-y-2">
          {loading && logs.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">Carregando logs…</p>
          ) : filtrados.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">
              Nenhum registro encontrado para os filtros atuais.
            </p>
          ) : (
            filtrados.map((l) => {
              const statusNorm = l.status || (l.tipo.endsWith("_failed") ? "erro" : "ok");
              const badgeCls =
                statusNorm === "erro"
                  ? "bg-red-100 text-red-800 border-red-200"
                  : statusNorm === "aviso"
                    ? "bg-amber-100 text-amber-900 border-amber-200"
                    : "bg-emerald-100 text-emerald-800 border-emerald-200";
              return (
                <div
                  key={l.id}
                  className={`rounded-lg border p-3 text-sm ${
                    statusNorm === "erro"
                      ? "border-red-200 bg-red-50/40"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${badgeCls}`}
                      >
                        {statusNorm === "erro"
                          ? "ERRO"
                          : statusNorm === "aviso"
                            ? "AVISO"
                            : "OK"}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {labelTipo(l.tipo)}
                      </span>
                      {l.actorNome ? (
                        <span
                          className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                            l.actorRole === "vendedor"
                              ? "bg-indigo-50 text-indigo-700"
                              : "bg-slate-800 text-white"
                          }`}
                        >
                          {l.actorRole === "vendedor" ? "Vendedor: " : ""}
                          {l.actorNome}
                          {l.actorEmail && l.actorEmail !== l.actorNome
                            ? ` (${l.actorEmail})`
                            : ""}
                        </span>
                      ) : null}
                    </div>
                    <span className="text-[11px] text-slate-400">{formatarDataBr(l.em)}</span>
                  </div>

                  <p className="mt-1.5 font-medium text-slate-900">{l.resumo}</p>

                  {l.detalhes ? (
                    <p className="mt-1 rounded bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700">
                      {l.detalhes}
                    </p>
                  ) : null}

                  {l.referenciaId || l.ip ? (
                    <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-slate-400">
                      {l.referenciaId ? <span>Ref: {l.referenciaId}</span> : null}
                      {l.ip ? <span>IP: {l.ip}</span> : null}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
