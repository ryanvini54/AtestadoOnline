import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  adminCriarManual,
  adminDashboard,
  adminGerarPdfFinal,
  adminLogin,
  adminMarcarStatus,
} from "@/lib/admin.functions";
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

export const Route = createFileRoute("/MfcgzQhVNZkBWLL")({
  head: () => ({
    meta: [
      { title: "Admin — Meu Atestado" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminPage,
});

const SESSION_KEY = "meuatestado-admin-session";

type DashData = Awaited<ReturnType<typeof adminDashboard>>;
type Lead = Extract<DashData, { success: true }>["solicitacoes"][number];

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
  return "Lead / prévia";
}

function statusClass(s: string) {
  if (s === "entregue") return "bg-emerald-100 text-emerald-800";
  if (s === "pago") return "bg-amber-100 text-amber-900";
  return "bg-sky-100 text-sky-800";
}

function linkZapLead(lead: Lead) {
  if (!lead.whatsapp) return null;
  const msg = [
    `Olá ${lead.paciente.split(" ")[0]}!`,
    "",
    "Aqui é da equipe Meu Atestado.",
    "Confirmamos seu pedido. Estou enviando agora o PDF final do atestado.",
    "",
    "Qualquer dúvida, responda por aqui.",
  ].join("\n");
  return `https://wa.me/${lead.whatsapp}?text=${encodeURIComponent(msg)}`;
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
  const [tab, setTab] = useState<"leads" | "link" | "manual" | "acessos">("leads");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState("");

  useEffect(() => {
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved) setSession(saved);
  }, []);

  const carregar = useCallback(async (sess: string) => {
    setLoadingDash(true);
    setErro("");
    try {
      const data = await adminDashboard({ data: { session: sess } });
      if (!data.success) {
        setErroLogin(data.message || "Sessão expirada — entre de novo");
        setSession(null);
        sessionStorage.removeItem(SESSION_KEY);
        setDash(null);
        return;
      }
      setDash(data);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Erro ao carregar painel";
      // Só desloga se for falha de autenticação — erros de Redis/rede
      // não devem jogar de volta para a tela de login.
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
  }, []);

  useEffect(() => {
    if (session) void carregar(session);
  }, [session, carregar]);

  const leads = useMemo(() => {
    if (!dash || !("success" in dash) || !dash.success) return [] as Lead[];
    const q = busca.trim().toLowerCase();
    if (!q) return dash.solicitacoes;
    return dash.solicitacoes.filter(
      (s) =>
        s.paciente.toLowerCase().includes(q) ||
        s.cpf.includes(q.replace(/\D/g, "")) ||
        s.telefone.includes(q.replace(/\D/g, "")) ||
        s.email.toLowerCase().includes(q) ||
        s.cid.toLowerCase().includes(q) ||
        s.hospitalNome.toLowerCase().includes(q),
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

  async function baixarPdfFinal(id: string) {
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
            Leads, PDF final e contato via WhatsApp.
          </p>
          <label className="mt-6 block text-sm font-medium text-slate-700">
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

  const stats = dash && "stats" in dash ? dash.stats : null;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
              Meu Atestado
            </p>
            <h1 className="text-lg font-bold">Leads & entrega</h1>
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

      <main className="mx-auto max-w-5xl px-4 py-6">
        {erro ? (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {erro}
          </div>
        ) : null}

        {dash && "durableStorage" in dash && dash.durableStorage === false ? (
          <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <strong>Atenção:</strong> Redis ainda não foi detectado neste deploy.
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
              <li>
                Nomes exatos: <code>UPSTASH_REDIS_REST_URL</code> e{" "}
                <code>UPSTASH_REDIS_REST_TOKEN</code>
              </li>
              <li>Ambiente: Production (não só Preview)</li>
              <li>Depois de salvar as vars, faça Redeploy</li>
            </ul>
            {"redisDebug" in dash && dash.redisDebug ? (
              <p className="mt-2 font-mono text-[11px] text-amber-800">
                URL={dash.redisDebug.upstashUrl ? "ok" : "faltando"} · TOKEN=
                {dash.redisDebug.upstashToken ? "ok" : "faltando"} · KV=
                {dash.redisDebug.kvUrl && dash.redisDebug.kvToken ? "ok" : "não"}
              </p>
            ) : null}
          </div>
        ) : null}

        {okMsg ? (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {okMsg}
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { l: "Leads", v: stats?.totalPreviews ?? "—" },
            { l: "Hoje", v: stats?.previewsHoje ?? "—" },
            { l: "Pagos", v: stats?.pagos ?? "—" },
            { l: "Entregues", v: stats?.entregues ?? "—" },
          ].map((c) => (
            <div key={c.l} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400">{c.l}</p>
              <p className="mt-1 text-3xl font-bold tabular-nums">{loadingDash ? "…" : c.v}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab("leads")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              tab === "leads" ? "bg-[#00995D] text-white" : "border bg-white text-slate-700"
            }`}
          >
            Leads ({leads.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("link")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              tab === "link" ? "bg-[#00995D] text-white" : "border bg-white text-slate-700"
            }`}
          >
            Link cliente
          </button>
          <button
            type="button"
            onClick={() => setTab("manual")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              tab === "manual" ? "bg-[#00995D] text-white" : "border bg-white text-slate-700"
            }`}
          >
            Criar manual
          </button>
          <button
            type="button"
            onClick={() => setTab("acessos")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              tab === "acessos" ? "bg-[#00995D] text-white" : "border bg-white text-slate-700"
            }`}
          >
            Acessos ({stats?.totalAcessos ?? 0})
          </button>
          {tab === "leads" ? (
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar nome, telefone, CPF, e-mail…"
              className="ml-auto min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            />
          ) : null}
        </div>

        {tab === "link" && session ? <FormularioLinkCliente session={session} /> : null}

        {tab === "manual" && session ? (
          <FormularioManual
            session={session}
            onDone={async (msg) => {
              setOkMsg(msg);
              setErro("");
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
            {leads.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-12 text-center text-slate-400">
                Nenhum lead ainda. Assim que alguém preencher o formulário, aparece aqui.
              </div>
            ) : (
              leads.map((s) => {
                const zap = linkZapLead(s);
                return (
                  <article
                    key={s.id}
                    className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-lg font-bold text-slate-900">{s.paciente}</h2>
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusClass(s.status)}`}
                          >
                            {statusLabel(s.status)}
                          </span>
                        </div>
                        <p className="mt-1 text-sm text-slate-500">{formatarData(s.criadoEm)}</p>
                      </div>
                      <div className="text-right text-sm text-slate-600">
                        <div>{s.hospitalNome}</div>
                        {s.cid ? (
                          <div className="text-xs text-slate-400">
                            {s.cid}
                            {s.diasAfastamento ? ` · ${s.diasAfastamento} dia(s)` : ""}
                          </div>
                        ) : (
                          <div className="text-xs text-amber-600">Ainda sem prévia gerada</div>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 grid gap-1 text-sm text-slate-700 sm:grid-cols-2">
                      <div>
                        <span className="text-slate-400">CPF:</span> {formatarCpf(s.cpf)}
                      </div>
                      <div>
                        <span className="text-slate-400">Tel:</span> {formatarTel(s.telefone)}
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-slate-400">E-mail:</span> {s.email || "—"}
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-slate-400">Valor:</span>{" "}
                        <span className="font-bold text-[#00995D]">{s.valorFormatado}</span>
                        {s.diasAfastamento ? (
                          <span className="text-slate-400">
                            {" "}
                            ({s.diasAfastamento} {s.diasAfastamento === 1 ? "dia" : "dias"})
                          </span>
                        ) : null}
                      </div>
                      {s.doenca ? (
                        <div className="sm:col-span-2">
                          <span className="text-slate-400">Motivo:</span> {s.doenca}
                        </div>
                      ) : null}
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyId === s.id || !s.temPdf}
                        onClick={() => baixarPdfFinal(s.id)}
                        title={
                          s.temPdf
                            ? "Baixar PDF final sem marca d'água"
                            : "Lead ainda não gerou a prévia"
                        }
                        className="rounded-lg bg-[#00995D] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {busyId === s.id ? "Gerando PDF…" : "Baixar PDF final"}
                      </button>

                      {zap ? (
                        <a
                          href={zap}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center rounded-lg bg-[#25D366] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90"
                        >
                          Chamar no WhatsApp
                        </a>
                      ) : (
                        <span className="inline-flex items-center rounded-lg border border-slate-200 px-4 py-2.5 text-sm text-slate-400">
                          Sem telefone
                        </span>
                      )}

                      {s.status !== "pago" && s.status !== "entregue" ? (
                        <button
                          type="button"
                          disabled={busyId === s.id}
                          onClick={() => marcar(s.id, "pago")}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium hover:bg-slate-50"
                        >
                          Marcar pago
                        </button>
                      ) : null}

                      {s.status !== "entregue" ? (
                        <button
                          type="button"
                          disabled={busyId === s.id}
                          onClick={() => marcar(s.id, "entregue")}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium hover:bg-slate-50"
                        >
                          Marcar entregue
                        </button>
                      ) : null}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        ) : null}

        {tab === "acessos" ? (
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Quando</th>
                    <th className="px-4 py-3 font-semibold">Página</th>
                    <th className="px-4 py-3 font-semibold">Etapa</th>
                    <th className="px-4 py-3 font-semibold">IP</th>
                  </tr>
                </thead>
                <tbody>
                  {dash && dash.success && dash.acessos.length > 0 ? (
                    dash.acessos.map((a) => (
                      <tr key={a.id} className="border-t border-slate-100">
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                          {formatarData(a.em)}
                        </td>
                        <td className="px-4 py-3 font-medium">{a.path}</td>
                        <td className="px-4 py-3 text-slate-500">{a.step ?? "—"}</td>
                        <td className="px-4 py-3 text-slate-500">{a.ip ?? "—"}</td>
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
      const dataMatch = linha.match(/(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}|\d{4}-\d{2}-\d{2})/);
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
      const slug =
        f.slug.trim() ||
        sugerirSlugConvite(nome, hosp);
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
      form.slug.trim() ||
      sugerirSlugConvite(form.nome, getHospitalById(form.hospitalId)?.name);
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
      const base = typeof window !== "undefined" ? window.location.origin : "https://meuatestado.xyz";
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
    window.open(wa ? `https://wa.me/${wa}?text=${text}` : `https://wa.me/?text=${text}`, "_blank", "noopener,noreferrer");
  }

  return (
    <form
      onSubmit={(e) => void gerar(e)}
      className="mt-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
    >
      <h2 className="text-lg font-bold text-slate-900">Link personalizado pro cliente</h2>
      <p className="mt-1 text-sm text-slate-500">
        Defina um endereço curto (ex:{" "}
        <span className="font-mono text-slate-700">gabriela-teste-upa</span>) com hospital e dados já
        preenchidos.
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
            <span className="shrink-0 text-slate-400">meuatestado.xyz/c/</span>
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
          <p className="mt-1 text-xs text-slate-400">Só letras, números e hífen. Pode reusar o mesmo nome pra atualizar.</p>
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
          <select className={fieldClass()} value={form.uf} onChange={(e) => set("uf", e.target.value)}>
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
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Mensagem</p>
            <pre className="mt-1 whitespace-pre-wrap rounded-md bg-white/80 p-3 text-xs text-slate-700">
              {msgZap}
            </pre>
          </div>
        </div>
      ) : null}

      {lista.length > 0 ? (
        <div className="mt-6 border-t border-slate-100 pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Links recentes</p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {lista.slice(0, 12).map((it) => (
              <li key={it.slug} className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  className="font-mono text-[#00995D] hover:underline"
                  onClick={() => {
                    const base =
                      typeof window !== "undefined" ? window.location.origin : "https://meuatestado.xyz";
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

const MANUAL_INICIAL = {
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

function fieldClass() {
  return "mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30";
}

function FormularioManual({
  session,
  onDone,
  onError,
}: {
  session: string;
  onDone: (msg: string) => void | Promise<void>;
  onError: (msg: string) => void;
}) {
  const [form, setForm] = useState(MANUAL_INICIAL);
  const [busy, setBusy] = useState(false);

  const motivo = MOTIVOS_SAUDE.find((m) => m.id === form.motivoId) ?? MOTIVOS_SAUDE[0];

  function set<K extends keyof typeof MANUAL_INICIAL>(k: K, v: (typeof MANUAL_INICIAL)[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!motivo) return;
    setBusy(true);
    try {
      const r = await adminCriarManual({
        data: {
          session,
          hospitalId: form.hospitalId,
          nome: form.nome,
          cpf: form.cpf,
          telefone: form.telefone,
          email: form.email,
          dataNascimento: form.dataNascimento,
          cid: motivo.cid,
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
          baixarPdf: true,
        },
      });
      if (!r.success) {
        onError("message" in r ? r.message : "Falha ao criar");
        return;
      }
      if (r.pdf && r.filename) {
        const a = document.createElement("a");
        a.href = r.pdf;
        a.download = r.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      setForm({ ...MANUAL_INICIAL, hospitalId: form.hospitalId, uf: form.uf, cidade: form.cidade });
      await onDone(`Cliente ${form.nome} criado. PDF baixado.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erro ao criar atestado");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="mt-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
    >
      <h2 className="text-lg font-bold text-slate-900">Criar atestado manual</h2>
      <p className="mt-1 text-sm text-slate-500">
        Para cliente de fora do site. Preencha e baixe o PDF final na hora.
      </p>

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

        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
          Motivo / CID
          <select
            className={fieldClass()}
            value={form.motivoId}
            onChange={(e) => set("motivoId", e.target.value)}
          >
            {MOTIVOS_SAUDE.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} ({m.cid})
              </option>
            ))}
          </select>
        </label>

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
      </div>

      <button
        type="submit"
        disabled={busy}
        className="mt-6 w-full rounded-lg bg-[#00995D] py-3 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50 sm:w-auto sm:px-8"
      >
        {busy ? "Gerando…" : "Criar e baixar PDF final"}
      </button>
    </form>
  );
}
