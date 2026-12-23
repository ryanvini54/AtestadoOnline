import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { adminGerarPdfFinal, adminLogin } from "@/lib/admin.functions";

const SESSION_KEY = "meuatestado-admin-session";

export const Route = createFileRoute("/MfcgzQhVNZkBWLL/pdf/$id")({
  head: () => ({
    meta: [
      { title: "PDF admin — Meu Atestado" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminPdfViewerPage,
});

function AdminPdfViewerPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const [session, setSession] = useState<string | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erroLogin, setErroLogin] = useState("");
  const [loadingLogin, setLoadingLogin] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState("atestado.pdf");
  const [paciente, setPaciente] = useState("");
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState("");

  useEffect(() => {
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved) setSession(saved);
  }, []);

  useEffect(() => {
    if (!session || !id) return;
    let cancelled = false;
    let objectUrl: string | null = null;

    async function carregar() {
      setLoading(true);
      setErro("");
      setPdfUrl(null);
      try {
        const r = await adminGerarPdfFinal({
          data: { session: session!, id, somenteVisualizar: true },
        });
        if (cancelled) return;
        if (!r.success) {
          setErro(r.message);
          return;
        }
        // data URL → blob URL (iframe mais estável)
        const res = await fetch(r.pdf);
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        setPdfUrl(objectUrl);
        setFilename(r.filename);
        setPaciente(r.paciente || "");
      } catch (e) {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : "Erro ao gerar PDF";
        if (msg.includes("AUTH_REQUIRED") || /sess[aã]o/i.test(msg)) {
          sessionStorage.removeItem(SESSION_KEY);
          setSession(null);
          setErroLogin("Sessão expirada — entre de novo");
        } else {
          setErro(msg);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void carregar();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [session, id]);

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

  function baixar() {
    if (!pdfUrl) return;
    const a = document.createElement("a");
    a.href = pdfUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  if (!session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0f172a] px-4">
        <form
          onSubmit={onLogin}
          className="w-full max-w-sm rounded-2xl border border-white/10 bg-white p-8 shadow-2xl"
        >
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
            Meu Atestado · Admin
          </p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">Área protegida</h1>
          <p className="mt-2 text-sm text-slate-500">
            Faça login para visualizar o PDF deste lead.
          </p>
          <label className="mt-6 block text-sm font-medium text-slate-700">
            E-mail (para vendedores)
            <input
              type="email"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              placeholder="Deixe vazio se for administrador"
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-slate-900 outline-none focus:ring-2 focus:ring-[#00995D]/30"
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
          <button
            type="button"
            onClick={() => void navigate({ to: "/MfcgzQhVNZkBWLL" })}
            className="mt-3 w-full text-sm text-slate-500 hover:text-slate-800"
          >
            Voltar ao painel
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-900 text-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
            Visualização segura · admin
          </p>
          <h1 className="truncate text-base font-semibold">
            {paciente || "Atestado"} {loading ? "…" : ""}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/MfcgzQhVNZkBWLL"
            className="rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm font-medium hover:bg-white/10"
          >
            Voltar ao painel
          </Link>
          <button
            type="button"
            disabled={!pdfUrl || loading}
            onClick={baixar}
            className="rounded-lg bg-[#00995D] px-3 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40"
          >
            Baixar PDF
          </button>
        </div>
      </header>

      <main className="flex flex-1 flex-col p-3 sm:p-4">
        {erro ? (
          <div className="mb-3 rounded-lg border border-red-400/40 bg-red-950/50 px-4 py-3 text-sm text-red-100">
            {erro}
          </div>
        ) : null}
        {loading ? (
          <div className="flex flex-1 items-center justify-center text-slate-400">
            Gerando PDF…
          </div>
        ) : pdfUrl ? (
          <iframe
            title={`PDF ${paciente || id}`}
            src={pdfUrl}
            className="min-h-[70vh] w-full flex-1 rounded-lg border border-white/10 bg-slate-800"
          />
        ) : (
          <div className="flex flex-1 items-center justify-center text-slate-400">
            PDF indisponível
          </div>
        )}
      </main>
    </div>
  );
}
