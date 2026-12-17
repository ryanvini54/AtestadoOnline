import { useCallback, useEffect, useState } from "react";
import {
  adminAlternarStatusCid,
  adminAtualizarCid,
  adminCriarCid,
  adminListarCids,
} from "@/lib/cid.functions";
import type { CidAuditLog, CidRegistro } from "@/lib/cid-store";

type DatasetMeta = {
  source: string;
  version: string;
  updatedAt: string;
};

export function AdminCidManager({ session }: { session: string }) {
  const [items, setItems] = useState<CidRegistro[]>([]);
  const [historico, setHistorico] = useState<CidAuditLog[]>([]);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [meta, setMeta] = useState<DatasetMeta | null>(null);
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState("todas");
  const [status, setStatus] = useState<"todos" | "ativos" | "inativos">("todos");
  const [loading, setLoading] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const [okMsg, setOkMsg] = useState("");

  const [novoCodigo, setNovoCodigo] = useState("");
  const [novaCategoria, setNovaCategoria] = useState("");
  const [novaSubcategoria, setNovaSubcategoria] = useState("");
  const [novaDescricao, setNovaDescricao] = useState("");
  const [editando, setEditando] = useState<CidRegistro | null>(null);

  const carregar = useCallback(async () => {
    setLoading(true);
    setErro("");
    try {
      const res = await adminListarCids({
        data: { session, busca, categoria, status },
      });
      if (res.success) {
        setItems(res.items);
        setHistorico(res.historico);
        setCategorias(res.categorias);
        setMeta(res.meta);
        if (!novaCategoria && res.categorias.length > 0) {
          setNovaCategoria(res.categorias[0]!);
        }
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar catálogo CID-10.");
    } finally {
      setLoading(false);
    }
  }, [session, busca, categoria, status, novaCategoria]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function onCriar(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    setOkMsg("");
    setBusyCode("new");
    try {
      const res = await adminCriarCid({
        data: {
          session,
          codigo: novoCodigo,
          categoria: novaCategoria || categorias[0] || "Outras classificações",
          subcategoria: novaSubcategoria,
          descricaoOficial: novaDescricao,
          ativo: true,
        },
      });
      if (!res.success) {
        setErro(res.message);
        return;
      }
      setNovoCodigo("");
      setNovaSubcategoria("");
      setNovaDescricao("");
      setOkMsg(`CID ${res.record.codigo} adicionado ao catálogo.`);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao cadastrar CID.");
    } finally {
      setBusyCode(null);
    }
  }

  async function onSalvarEdicao(e: React.FormEvent) {
    e.preventDefault();
    if (!editando) return;
    setErro("");
    setOkMsg("");
    setBusyCode(editando.codigo);
    try {
      const res = await adminAtualizarCid({
        data: {
          session,
          codigo: editando.codigo,
          categoria: editando.categoria,
          subcategoria: editando.subcategoria,
          descricaoOficial: editando.descricaoOficial,
        },
      });
      if (!res.success) {
        setErro(res.message);
        return;
      }
      setOkMsg(`CID ${editando.codigo} atualizado.`);
      setEditando(null);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao atualizar CID.");
    } finally {
      setBusyCode(null);
    }
  }

  async function onAlternarStatus(item: CidRegistro) {
    setErro("");
    setOkMsg("");
    setBusyCode(item.codigo);
    try {
      const res = await adminAlternarStatusCid({
        data: { session, codigo: item.codigo, ativo: !item.ativo },
      });
      if (!res.success) {
        setErro(res.message);
        return;
      }
      setOkMsg(`CID ${item.codigo} ${res.record.ativo ? "ativado" : "desativado"}.`);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao alterar status.");
    } finally {
      setBusyCode(null);
    }
  }

  return (
    <div className="mt-4 space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Classificação CID-10</h2>
            <p className="mt-1 text-xs text-slate-500">
              {meta
                ? `Fonte: ${meta.source} · Versão: ${meta.version} · Atualização base: ${meta.updatedAt}`
                : "Carregando metadados da classificação…"}
            </p>
          </div>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-800">
            Uso clínico/operacional · Proibido para segmentação de marketing
          </span>
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-4">
          <input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por código (ex: M54.5) ou descrição…"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30 sm:col-span-2"
          />
          <select
            value={categoria}
            onChange={(e) => setCategoria(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
          >
            <option value="todas">Todas as categorias</option>
            {categorias.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
          >
            <option value="todos">Todos os status</option>
            <option value="ativos">Somente ativos</option>
            <option value="inativos">Somente inativos</option>
          </select>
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

        <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Código</th>
                <th className="px-3 py-2.5 font-semibold">Descrição oficial</th>
                <th className="px-3 py-2.5 font-semibold">Categoria / Subcategoria</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody>
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    Carregando classificações…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    Nenhum código CID encontrado para o filtro informado.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.codigo} className="border-t border-slate-100">
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono font-bold text-slate-900">
                      {item.codigo}
                    </td>
                    <td className="px-3 py-2.5 text-slate-800">{item.descricaoOficial}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-600">
                      <div className="font-medium text-slate-800">
                        {item.subcategoria}
                        {item.grupoAdmin ? (
                          <span className="ml-1.5 inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                            {item.grupoAdmin}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-slate-400">{item.categoria}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          item.ativo
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {item.ativo ? "Ativo" : "Inativo"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditando({ ...item })}
                          className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          disabled={busyCode === item.codigo}
                          onClick={() => void onAlternarStatus(item)}
                          className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                        >
                          {item.ativo ? "Desativar" : "Ativar"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {editando ? (
        <form
          onSubmit={(e) => void onSalvarEdicao(e)}
          className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-5 shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">Editar CID {editando.codigo}</h3>
            <button
              type="button"
              onClick={() => setEditando(null)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              Cancelar
            </button>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-700">
              Categoria
              <select
                value={editando.categoria}
                onChange={(e) => setEditando({ ...editando, categoria: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
              >
                {categorias.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-700">
              Subcategoria
              <input
                value={editando.subcategoria}
                onChange={(e) => setEditando({ ...editando, subcategoria: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                required
              />
            </label>
            <label className="text-xs font-semibold text-slate-700 sm:col-span-2">
              Descrição oficial
              <input
                value={editando.descricaoOficial}
                onChange={(e) => setEditando({ ...editando, descricaoOficial: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                required
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={busyCode === editando.codigo}
            className="mt-3 rounded-lg bg-[#00995D] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            Salvar alterações
          </button>
        </form>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <form
          onSubmit={(e) => void onCriar(e)}
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <h3 className="text-sm font-bold text-slate-900">Adicionar código CID-10 oficial</h3>
          <p className="mt-1 text-xs text-slate-500">
            Cadastre apenas códigos e descrições oficiais da tabela CID-10.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-700">
              Código CID
              <input
                value={novoCodigo}
                onChange={(e) => setNovoCodigo(e.target.value.toUpperCase())}
                placeholder="Ex: J06.9"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm"
                required
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">
              Subcategoria
              <input
                value={novaSubcategoria}
                onChange={(e) => setNovaSubcategoria(e.target.value)}
                placeholder="Ex: Infecções respiratórias"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                required
              />
            </label>
            <label className="text-xs font-semibold text-slate-700 sm:col-span-2">
              Categoria
              <select
                value={novaCategoria}
                onChange={(e) => setNovaCategoria(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                {categorias.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-700 sm:col-span-2">
              Descrição oficial
              <input
                value={novaDescricao}
                onChange={(e) => setNovaDescricao(e.target.value)}
                placeholder="Descrição oficial conforme CID-10"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                required
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={busyCode === "new"}
            className="mt-4 rounded-lg bg-[#00995D] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {busyCode === "new" ? "Salvando…" : "Adicionar CID"}
          </button>
        </form>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-bold text-slate-900">Histórico de alterações CID</h3>
          <p className="mt-1 text-xs text-slate-500">
            Registro auditável de criações, edições e ativações/desativações.
          </p>
          {historico.length > 0 ? (
            <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto text-xs">
              {historico.map((h) => (
                <li
                  key={h.id}
                  className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2"
                >
                  <div>
                    <span className="font-mono font-bold text-slate-900">{h.codigo}</span>{" "}
                    <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                      {h.acao}
                    </span>
                    <span className="ml-1.5 text-slate-500">por {h.ator}</span>
                  </div>
                  <span className="shrink-0 text-[11px] text-slate-400">
                    {new Date(h.em).toLocaleString("pt-BR")}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-xs text-slate-400">Nenhuma alteração registrada ainda.</p>
          )}
        </section>
      </div>
    </div>
  );
}
