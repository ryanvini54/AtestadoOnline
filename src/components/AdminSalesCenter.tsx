import { useCallback, useEffect, useState } from "react";
import { Check, Copy, ExternalLink, History, Plus, Star } from "lucide-react";
import {
  adminAlternarFavoritoSalesTemplate,
  adminAtualizarSalesTemplate,
  adminCriarSalesTemplate,
  adminListarSalesTemplates,
  adminRegistrarUsoSalesTemplate,
} from "@/lib/sales-templates.functions";
import {
  renderizarTemplate,
  SALES_TEMPLATE_CATEGORIES,
  type SalesTemplate,
  type SalesTemplateCategoryId,
  type SalesTemplateUsage,
} from "@/lib/sales-templates-shared";

export function AdminSalesCenter({ session }: { session: string }) {
  const [templates, setTemplates] = useState<SalesTemplate[]>([]);
  const [historico, setHistorico] = useState<SalesTemplateUsage[]>([]);
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState("todas");
  const [somenteFavoritos, setSomenteFavoritos] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const [okMsg, setOkMsg] = useState("");

  const [telefoneCliente, setTelefoneCliente] = useState("");
  const [vars, setVars] = useState({
    nome: "Maria Silva",
    primeiro_nome: "Maria",
    dias: "1 dia",
    valor: "R$ 28,90",
    link_pagamento: "https://www.meuatestado.co/pagar/exemplo",
    link_solicitacao: "https://www.meuatestado.co/solicitar-atestado",
    whatsapp_suporte: "(61) 98291-0554",
  });

  const [editTitulo, setEditTitulo] = useState("");
  const [editConteudo, setEditConteudo] = useState("");
  const [editCategoria, setEditCategoria] = useState<SalesTemplateCategoryId>("boas_vindas");
  const [criando, setCriando] = useState(false);
  const [busy, setBusy] = useState(false);

  const carregar = useCallback(async () => {
    setErro("");
    try {
      const res = await adminListarSalesTemplates({
        data: { session, busca, categoria, somenteFavoritos },
      });
      if (res.success) {
        setTemplates(res.templates);
        setHistorico(res.historicoUso);
        if (!selectedId && res.templates.length > 0) {
          const first = res.templates[0]!;
          setSelectedId(first.id);
          setEditTitulo(first.titulo);
          setEditConteudo(first.conteudo);
          setEditCategoria(first.categoria);
        }
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar templates.");
    }
  }, [session, busca, categoria, somenteFavoritos, selectedId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const selecionado = templates.find((t) => t.id === selectedId) ?? templates[0] ?? null;

  function selecionar(t: SalesTemplate) {
    setCriando(false);
    setSelectedId(t.id);
    setEditTitulo(t.titulo);
    setEditConteudo(t.conteudo);
    setEditCategoria(t.categoria);
    setErro("");
    setOkMsg("");
  }

  function iniciarNovo() {
    setCriando(true);
    setEditTitulo("");
    setEditConteudo("");
    setEditCategoria("boas_vindas");
    setErro("");
    setOkMsg("");
  }

  async function salvarTemplate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErro("");
    setOkMsg("");
    try {
      if (criando) {
        const res = await adminCriarSalesTemplate({
          data: {
            session,
            categoria: editCategoria,
            titulo: editTitulo,
            conteudo: editConteudo,
          },
        });
        if (!res.success) {
          setErro(res.message);
          return;
        }
        setCriando(false);
        setSelectedId(res.template.id);
        setOkMsg("Template criado e validado.");
      } else if (selecionado) {
        const res = await adminAtualizarSalesTemplate({
          data: {
            session,
            id: selecionado.id,
            categoria: editCategoria,
            titulo: editTitulo,
            conteudo: editConteudo,
          },
        });
        if (!res.success) {
          setErro(res.message);
          return;
        }
        setOkMsg(`Template salvo (v${res.template.versaoAtual}).`);
      }
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao salvar template.");
    } finally {
      setBusy(false);
    }
  }

  async function copiarPreview() {
    if (!selecionado) return;
    const texto = renderizarTemplate(editConteudo || selecionado.conteudo, vars);
    try {
      await navigator.clipboard.writeText(texto);
      setCopiedId(selecionado.id);
      window.setTimeout(() => setCopiedId(null), 2000);
      await adminRegistrarUsoSalesTemplate({
        data: { session, id: selecionado.id, canal: "clipboard" },
      });
      await carregar();
    } catch {
      setErro("Não foi possível copiar automaticamente.");
    }
  }

  async function toggleFavorito(t: SalesTemplate) {
    try {
      await adminAlternarFavoritoSalesTemplate({
        data: { session, id: t.id, favorito: !t.favorito },
      });
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao favoritar.");
    }
  }

  const previewTexto = renderizarTemplate(editConteudo || selecionado?.conteudo || "", vars);

  return (
    <div className="mt-4 space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Sales Communication Center</h2>
            <p className="mt-1 text-xs text-slate-500">
              Mensagens X1 com variáveis dinâmicas, versionamento e compliance (proibido prometer
              aprovação médica ou emissão garantida).
            </p>
          </div>
          <button
            type="button"
            onClick={iniciarNovo}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#00995D] px-3 py-2 text-xs font-semibold text-white hover:opacity-90"
          >
            <Plus size={14} />
            Novo template
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar template por título ou texto…"
            className="min-w-[220px] flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
          />
          <select
            value={categoria}
            onChange={(e) => setCategoria(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
          >
            <option value="todas">Todas as categorias (12)</option>
            {SALES_TEMPLATE_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setSomenteFavoritos((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold ${
              somenteFavoritos
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : "border-slate-200 bg-white text-slate-700"
            }`}
          >
            <Star size={14} className={somenteFavoritos ? "fill-amber-500 text-amber-500" : ""} />
            Favoritos
          </button>
        </div>

        {erro ? (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {erro}
          </div>
        ) : null}
        {okMsg ? (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {okMsg}
          </div>
        ) : null}

        <div className="mt-4 grid gap-4 lg:grid-cols-12">
          {/* Lista de templates */}
          <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1 lg:col-span-4">
            {templates.map((t) => {
              const catLabel =
                SALES_TEMPLATE_CATEGORIES.find((c) => c.id === t.categoria)?.label ?? t.categoria;
              const ativo = !criando && selecionado?.id === t.id;
              return (
                <div
                  key={t.id}
                  onClick={() => selecionar(t)}
                  className={`cursor-pointer rounded-xl border p-3 transition ${
                    ativo
                      ? "border-[#00995D] bg-emerald-50/60"
                      : "border-slate-200 bg-white hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {catLabel} · v{t.versaoAtual}
                      </span>
                      <p className="truncate text-sm font-bold text-slate-900">{t.titulo}</p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleFavorito(t);
                      }}
                      aria-label="Alternar favorito"
                      className="text-slate-400 hover:text-amber-500"
                    >
                      <Star
                        size={15}
                        className={t.favorito ? "fill-amber-400 text-amber-500" : ""}
                      />
                    </button>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-500">{t.conteudo}</p>
                  <p className="mt-1.5 text-[11px] text-slate-400">{t.totalUsos} uso(s)</p>
                </div>
              );
            })}
          </div>

          {/* Editor + Preview ao vivo */}
          <div className="space-y-4 lg:col-span-8">
            <form
              onSubmit={(e) => void salvarTemplate(e)}
              className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold text-slate-700">
                  Título
                  <input
                    value={editTitulo}
                    onChange={(e) => setEditTitulo(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                    required
                  />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  Categoria
                  <select
                    value={editCategoria}
                    onChange={(e) => setEditCategoria(e.target.value as SalesTemplateCategoryId)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                  >
                    {SALES_TEMPLATE_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-700 sm:col-span-2">
                  Conteúdo (variáveis: {"{{primeiro_nome}}"}, {"{{dias}}"}, {"{{valor}}"},{" "}
                  {"{{link_pagamento}}"}, {"{{link_solicitacao}}"}, {"{{whatsapp_suporte}}"})
                  <textarea
                    rows={4}
                    value={editConteudo}
                    onChange={(e) => setEditConteudo(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                    required
                  />
                </label>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-[#00995D] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  {busy ? "Salvando…" : criando ? "Criar template" : "Salvar nova versão"}
                </button>
                {!criando && selecionado ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void copiarPreview()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      {copiedId === selecionado.id ? <Check size={14} /> : <Copy size={14} />}
                      {copiedId === selecionado.id ? "Copiado!" : "Copiar mensagem pronta"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const rawDigits = telefoneCliente.replace(/\D/g, "");
                        const digits =
                          rawDigits.length === 10 || rawDigits.length === 11
                            ? `55${rawDigits}`
                            : rawDigits;
                        const encoded = encodeURIComponent(previewTexto);
                        const url =
                          digits.length >= 10 && digits.length <= 15
                            ? `https://wa.me/${digits}?text=${encoded}`
                            : `https://wa.me/?text=${encoded}`;
                        window.open(url, "_blank", "noopener,noreferrer");
                        void adminRegistrarUsoSalesTemplate({
                          data: { session, id: selecionado.id, canal: "whatsapp" },
                        }).then(() => carregar());
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#25D366] px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
                    >
                      <ExternalLink size={14} />
                      Abrir no WhatsApp
                    </button>
                  </>
                ) : null}
              </div>
            </form>

            {/* Variáveis dinâmicas + Live Preview */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Variáveis de simulação
                </h3>
                <div className="mt-2.5 grid gap-2">
                  <label className="text-[11px] font-medium text-slate-600">
                    WhatsApp do cliente (Click-to-Chat)
                    <input
                      value={telefoneCliente}
                      onChange={(e) => setTelefoneCliente(e.target.value)}
                      placeholder="+55 61 99999-9999"
                      className="mt-0.5 w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  {(
                    [
                      ["primeiro_nome", "Primeiro nome"],
                      ["dias", "Período"],
                      ["valor", "Valor"],
                      ["link_pagamento", "Link de pagamento"],
                      ["link_solicitacao", "Link de solicitação"],
                    ] as const
                  ).map(([k, label]) => (
                    <label key={k} className="text-[11px] font-medium text-slate-600">
                      {label}
                      <input
                        value={vars[k]}
                        onChange={(e) => setVars((v) => ({ ...v, [k]: e.target.value }))}
                        className="mt-0.5 w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-xs"
                      />
                    </label>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                  Preview ao vivo
                </h3>
                <pre className="mt-2.5 whitespace-pre-wrap rounded-lg border border-emerald-100 bg-white p-3 font-sans text-xs leading-relaxed text-slate-800">
                  {previewTexto || "Selecione ou escreva um template para visualizar."}
                </pre>
              </div>
            </div>

            {!criando && selecionado && selecionado.versoes.length > 0 ? (
              <div className="rounded-xl border border-slate-200 p-4">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                  <History size={13} />
                  Versões deste template ({selecionado.versoes.length})
                </h3>
                <ul className="mt-2 max-h-32 space-y-1.5 overflow-y-auto text-xs">
                  {selecionado.versoes.map((v) => (
                    <li
                      key={v.versao}
                      className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2.5 py-1.5"
                    >
                      <span className="font-semibold text-slate-700">
                        v{v.versao} · {v.editadoPor}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {new Date(v.editadoEm).toLocaleString("pt-BR")}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900">Histórico recente de uso X1</h3>
        {historico.length > 0 ? (
          <ul className="mt-2.5 max-h-40 space-y-1.5 overflow-y-auto text-xs">
            {historico.slice(0, 15).map((u) => (
              <li
                key={u.id}
                className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50 px-3 py-1.5"
              >
                <span className="truncate font-medium text-slate-700">
                  {u.titulo} <span className="text-slate-400">({u.canal})</span>
                </span>
                <span className="shrink-0 text-[11px] text-slate-400">
                  {new Date(u.usadoEm).toLocaleString("pt-BR")}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-slate-400">Nenhuma cópia registrada ainda.</p>
        )}
      </section>
    </div>
  );
}
