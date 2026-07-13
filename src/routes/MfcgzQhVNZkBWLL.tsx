import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  adminDashboard,
  adminGerarPdfFinal,
  adminLogin,
  adminMarcarStatus,
} from "@/lib/admin.functions";

export const Route = createFileRoute("/MfcgzQhVNZkBWLL")({
  head: () => ({
    meta: [
      { title: "Admin ÔÇö Meu Atestado" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminPage,
});

const SESSION_KEY = "meuatestado-admin-session";

type DashData = Awaited<ReturnType<typeof adminDashboard>>;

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

function statusLabel(s: string) {
  if (s === "entregue") return "Entregue";
  if (s === "pago") return "Pago / final";
  return "Pr├®via";
}

function statusClass(s: string) {
  if (s === "entregue") return "bg-emerald-100 text-emerald-800";
  if (s === "pago") return "bg-amber-100 text-amber-900";
  return "bg-slate-100 text-slate-700";
}

function AdminPage() {
  const [session, setSession] = useState<string | null>(null);
  const [senha, setSenha] = useState("");
  const [erroLogin, setErroLogin] = useState("");
  const [loadingLogin, setLoadingLogin] = useState(false);
  const [dash, setDash] = useState<DashData | null>(null);
  const [loadingDash, setLoadingDash] = useState(false);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [tab, setTab] = useState<"solicitacoes" | "acessos">("solicitacoes");
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved) setSession(saved);
  }, []);

  const carregar = useCallback(async (sess: string) => {
    setLoadingDash(true);
    setErro("");
    try {
      const data = await adminDashboard({ data: { session: sess } });
      setDash(data);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar painel");
      setSession(null);
      sessionStorage.removeItem(SESSION_KEY);
    } finally {
      setLoadingDash(false);
    }
  }, []);

  useEffect(() => {
    if (session) void carregar(session);
  }, [session, carregar]);

  const filtradas = useMemo(() => {
    if (!dash || !("solicitacoes" in dash)) return [];
    const q = busca.trim().toLowerCase();
    if (!q) return dash.solicitacoes;
    return dash.solicitacoes.filter(
      (s) =>
        s.paciente.toLowerCase().includes(q) ||
        s.cpf.includes(q.replace(/\D/g, "")) ||
        s.cid.toLowerCase().includes(q) ||
        s.hospitalNome.toLowerCase().includes(q) ||
        s.id.includes(q),
    );
  }, [dash, busca]);

  async function onLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoadingLogin(true);
    setErroLogin("");
    try {
      const r = await adminLogin({ data: { senha } });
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
    setSession(null);
    setDash(null);
  }

  async function gerarFinal(id: string) {
    if (!session) return;
    setBusyId(id);
    setErro("");
    try {
      const r = await adminGerarPdfFinal({ data: { session, id } });
      if (!r.success) {
        setErro(r.message);
        return;
      }
      const a = document.createElement("a");
      a.href = r.pdf;
      a.download = r.filename;
      a.click();
      await carregar(session);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao gerar PDF");
    } finally {
      setBusyId(null);
    }
  }

  async function marcar(id: string, status: "pago" | "entregue" | "preview") {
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
            Acesso restrito para gerenciar pr├®vias e emitir o PDF final.
          </p>
          <label className="mt-6 block text-sm font-medium text-slate-700">
            Senha
            <input
              type="password"
              autoFocus
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-slate-900 outline-none ring-[#00995D]/30 focus:ring-2"
              placeholder="ÔÇóÔÇóÔÇóÔÇóÔÇóÔÇóÔÇóÔÇó"
            />
          </label>
          {erroLogin ? <p className="mt-3 text-sm text-red-600">{erroLogin}</p> : null}
          <button
            type="submit"
            disabled={loadingLogin || !senha}
            className="mt-6 w-full rounded-lg bg-[#00995D] py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {loadingLogin ? "EntrandoÔÇª" : "Entrar"}
          </button>
        </form>
      </div>
    );
  }

  const stats = dash && "stats" in dash ? dash.stats : null;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
              Meu Atestado
            </p>
            <h1 className="text-lg font-bold">Painel administrativo</h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => session && carregar(session)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50"
            >
              Atualizar
            </button>
            <button
              type="button"
              onClick={logout}
              className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:opacity-90"
            >
              Sair
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {erro ? (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {erro}
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { l: "Pr├®vias geradas", v: stats?.totalPreviews ?? "ÔÇö" },
            { l: "Hoje", v: stats?.previewsHoje ?? "ÔÇö" },
            { l: "PDF final / pago", v: stats?.pagos ?? "ÔÇö" },
            { l: "Entregues", v: stats?.entregues ?? "ÔÇö" },
          ].map((c) => (
            <div key={c.l} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400">{c.l}</p>
              <p className="mt-1 text-3xl font-bold tabular-nums">{loadingDash ? "ÔÇª" : c.v}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab("solicitacoes")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              tab === "solicitacoes" ? "bg-[#00995D] text-white" : "bg-white text-slate-700 border"
            }`}
          >
            Solicita├º├Áes
          </button>
          <button
            type="button"
            onClick={() => setTab("acessos")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              tab === "acessos" ? "bg-[#00995D] text-white" : "bg-white text-slate-700 border"
            }`}
          >
            Acessos ({stats?.totalAcessos ?? 0})
          </button>
          {tab === "solicitacoes" ? (
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar nome, CPF, CID, hospitalÔÇª"
              className="ml-auto min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            />
          ) : null}
        </div>

        {tab === "solicitacoes" ? (
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Quando</th>
                    <th className="px-4 py-3 font-semibold">Paciente</th>
                    <th className="px-4 py-3 font-semibold">Hospital</th>
                    <th className="px-4 py-3 font-semibold">CID / Dias</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">A├º├Áes</th>
                  </tr>
                </thead>
                <tbody>
                  {filtradas.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                        Nenhuma pr├®via registrada ainda.
                      </td>
                    </tr>
                  ) : (
                    filtradas.map((s) => (
                      <tr key={s.id} className="border-t border-slate-100 align-top">
                        <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                          {formatarData(s.criadoEm)}
                          {s.ip ? (
                            <div className="mt-0.5 text-[11px] text-slate-400">IP {s.ip}</div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{s.paciente}</div>
                          <div className="text-xs text-slate-500">{formatarCpf(s.cpf)}</div>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{s.hospitalNome}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{s.cid}</div>
                          <div className="text-xs text-slate-500">{s.diasAfastamento} dia(s)</div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass(s.status)}`}
                          >
                            {statusLabel(s.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col gap-1.5 sm:min-w-[160px]">
                            <button
                              type="button"
                              disabled={busyId === s.id}
                              onClick={() => gerarFinal(s.id)}
                              className="rounded-md bg-[#00995D] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                            >
                              {busyId === s.id ? "GerandoÔÇª" : "Gerar PDF final"}
                            </button>
                            {s.status !== "entregue" ? (
                              <button
                                type="button"
                                disabled={busyId === s.id}
                                onClick={() => marcar(s.id, "entregue")}
                                className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
                              >
                                Marcar entregue
                              </button>
                            ) : null}
                            {s.status === "preview" ? (
                              <button
                                type="button"
                                disabled={busyId === s.id}
                                onClick={() => marcar(s.id, "pago")}
                                className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
                              >
                                Marcar pago
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Quando</th>
                    <th className="px-4 py-3 font-semibold">P├ígina</th>
                    <th className="px-4 py-3 font-semibold">Etapa</th>
                    <th className="px-4 py-3 font-semibold">IP</th>
                  </tr>
                </thead>
                <tbody>
                  {dash && "acessos" in dash && dash.acessos.length > 0 ? (
                    dash.acessos.map((a) => (
                      <tr key={a.id} className="border-t border-slate-100">
                        <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                          {formatarData(a.em)}
                        </td>
                        <td className="px-4 py-3 font-medium">{a.path}</td>
                        <td className="px-4 py-3 text-slate-500">{a.step ?? "ÔÇö"}</td>
                        <td className="px-4 py-3 text-slate-500">{a.ip ?? "ÔÇö"}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} className="px-4 py-10 text-center text-slate-400">
                        Nenhum acesso registrado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <p className="mt-6 text-xs text-slate-400">
          PDF final: sem marca d&apos;├ígua e com metadados Meu Atestado (Producer/Creator limpos).
        </p>
      </main>
    </div>
  );
}
