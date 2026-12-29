import { useCallback, useEffect, useMemo, useState } from "react";
import { ADMIN_PERIOD_OPTIONS, dateKeyBrazil, type AdminPeriodKey } from "@/lib/admin-period";
import {
  adminAdicionarGastoCaixa,
  adminExcluirFechamentoCaixa,
  adminExcluirGastoCaixa,
  adminObterFechamentoCaixa,
  adminSalvarFechamentoCaixa,
} from "@/lib/cash-closing.functions";
import { formatarPreco } from "@/lib/precos-atestado";

type CashClosingData = Extract<
  Awaited<ReturnType<typeof adminObterFechamentoCaixa>>,
  { success: true }
>;

type ExpenseCategory =
  | "trafego"
  | "gateway_taxa"
  | "sistema"
  | "comissao_extra"
  | "operacional"
  | "outros";

const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  trafego: "Tráfego / Anúncios",
  gateway_taxa: "Taxas / Gateway",
  sistema: "Sistema / Ferramentas",
  comissao_extra: "Comissão / Bônus Extra",
  operacional: "Operacional",
  outros: "Outros",
};

function fmtDataHora(iso: string) {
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

function fmtDataBr(ymd: string) {
  const [y, m, d] = ymd.split("-");
  if (!y || !m || !d) return ymd;
  return `${d}/${m}/${y}`;
}

export function AdminCashClosing({ session }: { session: string }) {
  const hojeDefault = useMemo(() => dateKeyBrazil(new Date()), []);
  const [periodo, setPeriodo] = useState<AdminPeriodKey>("today");
  const [dataEspecifica, setDataEspecifica] = useState<string>("");
  const [visaoFiltro, setVisaoFiltro] = useState<string>("geral"); // "geral" | "direto" | <vendedorId>

  const [data, setData] = useState<CashClosingData | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");

  const [gastoForm, setGastoForm] = useState({
    dataCaixa: hojeDefault,
    categoria: "trafego" as ExpenseCategory,
    descricao: "",
    valor: "",
    destino: "geral", // "geral" | "direto" | <vendedorId>
  });

  const [obsFechamento, setObsFechamento] = useState("");

  const carregar = useCallback(async () => {
    setLoading(true);
    setErro("");
    try {
      const res = await adminObterFechamentoCaixa({
        data: {
          session,
          periodo,
          ...(dataEspecifica ? { dataEspecifica } : {}),
        },
      });
      if (res.success) setData(res);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar fechamento de caixa.");
    } finally {
      setLoading(false);
    }
  }, [session, periodo, dataEspecifica]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(() => {
    if (dataEspecifica) {
      setGastoForm((f) => ({ ...f, dataCaixa: dataEspecifica }));
    }
  }, [dataEspecifica]);

  function selecionarVisao(v: string) {
    setVisaoFiltro(v);
    setGastoForm((f) => ({ ...f, destino: v }));
  }

  async function lancarGasto(e: React.FormEvent) {
    e.preventDefault();
    const valorNum = Number(gastoForm.valor.replace(",", "."));
    if (!Number.isFinite(valorNum) || valorNum <= 0) {
      setErro("Informe um valor de gasto maior que zero.");
      return;
    }
    setBusy(true);
    setErro("");
    setOk("");
    try {
      const escopo =
        gastoForm.destino === "geral"
          ? "geral"
          : gastoForm.destino === "direto"
            ? "direto"
            : "vendedor";
      const res = await adminAdicionarGastoCaixa({
        data: {
          session,
          dataCaixa: gastoForm.dataCaixa || hojeDefault,
          categoria: gastoForm.categoria,
          descricao: gastoForm.descricao.trim(),
          valor: valorNum,
          escopo,
          ...(escopo === "vendedor" ? { vendedorId: gastoForm.destino } : {}),
        },
      });
      if (res.success) {
        setOk(`Gasto "${res.gasto.descricao}" (${formatarPreco(res.gasto.valor)}) lançado!`);
        setGastoForm((f) => ({ ...f, descricao: "", valor: "" }));
        await carregar();
      }
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao lançar gasto.");
    } finally {
      setBusy(false);
    }
  }

  async function removerGasto(id: string, desc: string) {
    if (!window.confirm(`Remover o gasto "${desc}"?`)) return;
    setBusy(true);
    setErro("");
    setOk("");
    try {
      const res = await adminExcluirGastoCaixa({ data: { session, id } });
      if (!res.success) {
        setErro(res.message);
        return;
      }
      setOk("Gasto removido.");
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao remover gasto.");
    } finally {
      setBusy(false);
    }
  }

  async function fecharCaixaDoDia() {
    const alvoData = dataEspecifica || data?.hojeKey || hojeDefault;
    const escopo =
      visaoFiltro === "geral" ? "geral" : visaoFiltro === "direto" ? "direto" : "vendedor";
    setBusy(true);
    setErro("");
    setOk("");
    try {
      const res = await adminSalvarFechamentoCaixa({
        data: {
          session,
          dataCaixa: alvoData,
          escopo,
          ...(escopo === "vendedor" ? { vendedorId: visaoFiltro } : {}),
          ...(obsFechamento.trim() ? { observacao: obsFechamento.trim() } : {}),
        },
      });
      if (res.success) {
        setOk(
          `Caixa de ${fmtDataBr(res.fechamento.dataCaixa)}${res.fechamento.vendedorNome ? ` (${res.fechamento.vendedorNome})` : ""} fechado! Lucro: ${formatarPreco(res.fechamento.lucroLiquido)}`,
        );
        setObsFechamento("");
        await carregar();
      }
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao fechar caixa.");
    } finally {
      setBusy(false);
    }
  }

  async function removerFechamento(id: string) {
    if (!window.confirm("Excluir este registro de fechamento?")) return;
    setBusy(true);
    try {
      await adminExcluirFechamentoCaixa({ data: { session, id } });
      await carregar();
    } finally {
      setBusy(false);
    }
  }

  function exportarCsv() {
    if (!data) return;
    const linhas = [
      ["Canal / Vendedor", "Vendas Pix", "Bruto", "Taxas Gateway", "Comissao", "Gastos", "Lucro Liquido"],
      [
        data.direto.nome,
        String(data.direto.vendasQtd),
        data.direto.faturamentoBruto.toFixed(2),
        data.direto.taxasGateway.toFixed(2),
        data.direto.comissaoValor.toFixed(2),
        data.direto.gastosAtribuidos.toFixed(2),
        data.direto.lucroLiquido.toFixed(2),
      ],
      ...data.porVendedor.map((v) => [
        v.nome,
        String(v.vendasQtd),
        v.faturamentoBruto.toFixed(2),
        v.taxasGateway.toFixed(2),
        v.comissaoValor.toFixed(2),
        v.gastosAtribuidos.toFixed(2),
        v.lucroLiquido.toFixed(2),
      ]),
      [
        "Gastos Gerais (nao atribuidos)",
        "0",
        "0.00",
        "0.00",
        "0.00",
        data.totais.gastosGerais.toFixed(2),
        (-data.totais.gastosGerais).toFixed(2),
      ],
      [
        "TOTAL CONSOLIDADO",
        String(data.totais.vendasQtd),
        data.totais.faturamentoBruto.toFixed(2),
        data.totais.taxasGateway.toFixed(2),
        data.totais.comissoesEquipe.toFixed(2),
        data.totais.totalGastos.toFixed(2),
        data.totais.lucroLiquido.toFixed(2),
      ],
    ];
    const csv = linhas.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(";")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fechamento-caixa-${dataEspecifica || periodo}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Calcula os cards exibidos conforme a visão selecionada (Geral, Direto ou Vendedor específico)
  const resumoVisao = useMemo(() => {
    if (!data) return null;
    if (visaoFiltro === "geral") {
      return {
        titulo: "Fechamento Total Consolidado",
        vendasQtd: data.totais.vendasQtd,
        bruto: data.totais.faturamentoBruto,
        taxas: data.totais.taxasGateway,
        comissoes: data.totais.comissoesEquipe,
        gastos: data.totais.totalGastos,
        lucro: data.totais.lucroLiquido,
      };
    }
    if (visaoFiltro === "direto") {
      return {
        titulo: data.direto.nome,
        vendasQtd: data.direto.vendasQtd,
        bruto: data.direto.faturamentoBruto,
        taxas: data.direto.taxasGateway,
        comissoes: 0,
        gastos: data.direto.gastosAtribuidos,
        lucro: data.direto.lucroLiquido,
      };
    }
    const vend = data.porVendedor.find((v) => v.id === visaoFiltro);
    if (!vend) return null;
    return {
      titulo: `Vendedor: ${vend.nome} (${vend.comissaoRegra})`,
      vendasQtd: vend.vendasQtd,
      bruto: vend.faturamentoBruto,
      taxas: vend.taxasGateway,
      comissoes: vend.comissaoValor,
      gastos: vend.gastosAtribuidos,
      lucro: vend.lucroLiquido,
    };
  }, [data, visaoFiltro]);

  const gastosFiltrados = useMemo(() => {
    if (!data) return [];
    if (visaoFiltro === "geral") return data.gastos;
    if (visaoFiltro === "direto") return data.gastos.filter((g) => g.escopo === "direto");
    return data.gastos.filter((g) => g.escopo === "vendedor" && g.vendedorId === visaoFiltro);
  }, [data, visaoFiltro]);

  return (
    <div className="mt-4 space-y-5">
      {/* Cabeçalho e Filtros */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Fechamento de Caixa &amp; Lucro Real
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Lance os gastos do dia (geral ou por vendedor) e veja o lucro exato descontando taxas
              Pix, comissões e despesas.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportarCsv}
              disabled={!data}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Exportar CSV
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void carregar()}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {loading ? "Atualizando…" : "Atualizar"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <div className="flex flex-nowrap items-center gap-0.5 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {ADMIN_PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => {
                  setDataEspecifica("");
                  setPeriodo(opt.key);
                }}
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  !dataEspecifica && periodo === opt.key
                    ? "bg-[#00995D] text-white shadow-sm"
                    : "text-slate-600 hover:bg-white hover:text-slate-900"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">
            <span>Dia específico:</span>
            <input
              type="date"
              value={dataEspecifica}
              onChange={(e) => setDataEspecifica(e.target.value)}
              className="bg-transparent text-xs font-semibold text-slate-900 outline-none"
            />
            {dataEspecifica ? (
              <button
                type="button"
                onClick={() => setDataEspecifica("")}
                className="ml-1 text-slate-400 hover:text-slate-700"
                title="Limpar data específica"
              >
                ✕
              </button>
            ) : null}
          </label>

          <label className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700">
            <span>Separar visão:</span>
            <select
              value={visaoFiltro}
              onChange={(e) => selecionarVisao(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-900 outline-none"
            >
              <option value="geral">Fechamento Total (Geral)</option>
              <option value="direto">Site / Admin direto</option>
              {data?.porVendedor.map((v) => (
                <option key={v.id} value={v.id}>
                  Vendedor: {v.nome}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {erro ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {erro}
        </div>
      ) : null}
      {ok ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {ok}
        </div>
      ) : null}

      {/* Cards da Visão Selecionada */}
      {resumoVisao ? (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
            {resumoVisao.titulo}
          </p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            {[
              {
                l: "Faturamento Bruto (Pix)",
                v: formatarPreco(resumoVisao.bruto),
                sub: `${resumoVisao.vendasQtd} Pix confirmado(s)`,
                cls: "text-slate-900",
              },
              {
                l: "Taxas Gateway",
                v: `- ${formatarPreco(resumoVisao.taxas)}`,
                sub: "Descontado no Pix",
                cls: "text-slate-700",
              },
              {
                l: "Comissões Equipe",
                v: `- ${formatarPreco(resumoVisao.comissoes)}`,
                sub: "Repasse vendedores",
                cls: "text-amber-700",
              },
              {
                l: "Gastos Lançados",
                v: `- ${formatarPreco(resumoVisao.gastos)}`,
                sub: visaoFiltro === "geral" ? "Gerais + atribuídos" : "Atribuídos ao canal",
                cls: "text-red-700",
              },
              {
                l: "Lucro Líquido Real",
                v: formatarPreco(resumoVisao.lucro),
                sub: "Bruto - Taxas - Comissões - Gastos",
                cls: resumoVisao.lucro >= 0 ? "text-[#00995D]" : "text-red-700",
                highlight: true,
              },
            ].map((c) => (
              <div
                key={c.l}
                className={`rounded-xl border p-3.5 shadow-sm ${
                  c.highlight
                    ? "col-span-2 border-emerald-200 bg-emerald-50/70 sm:col-span-1"
                    : "border-slate-200 bg-white"
                }`}
              >
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {c.l}
                </p>
                <p className={`mt-1 text-xl font-bold tabular-nums ${c.cls}`}>{c.v}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">{c.sub}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Formulário: Lançar Gasto */}
      <form
        onSubmit={(e) => void lancarGasto(e)}
        className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
      >
        <h3 className="text-sm font-bold text-slate-900">Lançar gasto no caixa</h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Você pode lançar gastos gerais da operação (ex.: tráfego, servidores) ou vincular um
          gasto diretamente a um vendedor específico.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="text-xs font-medium text-slate-700">
            Data do caixa
            <input
              type="date"
              required
              value={gastoForm.dataCaixa}
              onChange={(e) => setGastoForm((f) => ({ ...f, dataCaixa: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Categoria
            <select
              value={gastoForm.categoria}
              onChange={(e) =>
                setGastoForm((f) => ({ ...f, categoria: e.target.value as ExpenseCategory }))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            >
              {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-700">
            Vincular a
            <select
              value={gastoForm.destino}
              onChange={(e) => setGastoForm((f) => ({ ...f, destino: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            >
              <option value="geral">Geral (toda operação)</option>
              <option value="direto">Site / Admin direto</option>
              {data?.porVendedor.map((v) => (
                <option key={v.id} value={v.id}>
                  Vendedor: {v.nome}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-700 lg:col-span-1">
            Descrição
            <input
              required
              value={gastoForm.descricao}
              onChange={(e) => setGastoForm((f) => ({ ...f, descricao: e.target.value }))}
              placeholder="Ex: Meta Ads, Chip WhatsApp"
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Valor (R$)
            <input
              required
              type="number"
              min={0.01}
              step={0.01}
              value={gastoForm.valor}
              onChange={(e) => setGastoForm((f) => ({ ...f, valor: e.target.value }))}
              placeholder="0,00"
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#00995D] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {busy ? "Salvando…" : "Lançar gasto"}
            </button>
          </div>
        </div>
      </form>

      {/* Tabela separada por vendedor e canal */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-5 py-3">
          <h3 className="text-sm font-bold text-slate-900">
            Fechamento separado por vendedor &amp; canal
          </h3>
          <p className="text-xs text-slate-500">
            Clique em um vendedor para filtrar os cards e lançar gastos vinculados a ele.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Vendedor / Canal</th>
                <th className="px-4 py-3 font-semibold">Pix pagos</th>
                <th className="px-4 py-3 font-semibold">Bruto</th>
                <th className="px-4 py-3 font-semibold">Taxas</th>
                <th className="px-4 py-3 font-semibold">Comissão</th>
                <th className="px-4 py-3 font-semibold">Gastos atribuídos</th>
                <th className="px-4 py-3 font-semibold">Lucro líquido</th>
                <th className="px-4 py-3 font-semibold">Ação</th>
              </tr>
            </thead>
            <tbody>
              {data ? (
                <>
                  {[data.direto, ...data.porVendedor].map((row) => {
                    const selected =
                      (row.escopo === "direto" && visaoFiltro === "direto") ||
                      (row.escopo === "vendedor" && visaoFiltro === row.id);
                    return (
                      <tr
                        key={row.id}
                        className={`border-t border-slate-100 ${selected ? "bg-emerald-50/60" : "hover:bg-slate-50/70"}`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{row.nome}</div>
                          <div className="text-[11px] text-slate-500">{row.comissaoRegra}</div>
                        </td>
                        <td className="px-4 py-3 tabular-nums text-slate-700">{row.vendasQtd}</td>
                        <td className="px-4 py-3 font-semibold tabular-nums text-slate-900">
                          {formatarPreco(row.faturamentoBruto)}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-slate-600">
                          {formatarPreco(row.taxasGateway)}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-amber-800">
                          {formatarPreco(row.comissaoValor)}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-red-700">
                          {formatarPreco(row.gastosAtribuidos)}
                        </td>
                        <td
                          className={`px-4 py-3 font-bold tabular-nums ${
                            row.lucroLiquido >= 0 ? "text-[#00995D]" : "text-red-700"
                          }`}
                        >
                          {formatarPreco(row.lucroLiquido)}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() =>
                              selecionarVisao(row.escopo === "direto" ? "direto" : row.id)
                            }
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {selected ? "Selecionado" : "Filtrar / Lançar"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="border-t border-slate-200 bg-slate-50/70">
                    <td className="px-4 py-3 font-semibold text-slate-700" colSpan={5}>
                      Gastos Gerais da Operação (não vinculados a vendedor)
                    </td>
                    <td className="px-4 py-3 font-semibold tabular-nums text-red-700">
                      {formatarPreco(data.totais.gastosGerais)}
                    </td>
                    <td className="px-4 py-3 font-semibold tabular-nums text-red-700">
                      - {formatarPreco(data.totais.gastosGerais)}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => selecionarVisao("geral")}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Ver Geral
                      </button>
                    </td>
                  </tr>
                  <tr className="border-t-2 border-slate-300 bg-emerald-50/50">
                    <td className="px-4 py-3 font-bold text-slate-900">TOTAL CONSOLIDADO</td>
                    <td className="px-4 py-3 font-bold tabular-nums">{data.totais.vendasQtd}</td>
                    <td className="px-4 py-3 font-bold tabular-nums text-slate-900">
                      {formatarPreco(data.totais.faturamentoBruto)}
                    </td>
                    <td className="px-4 py-3 font-bold tabular-nums text-slate-700">
                      {formatarPreco(data.totais.taxasGateway)}
                    </td>
                    <td className="px-4 py-3 font-bold tabular-nums text-amber-800">
                      {formatarPreco(data.totais.comissoesEquipe)}
                    </td>
                    <td className="px-4 py-3 font-bold tabular-nums text-red-700">
                      {formatarPreco(data.totais.totalGastos)}
                    </td>
                    <td
                      className={`px-4 py-3 text-base font-extrabold tabular-nums ${
                        data.totais.lucroLiquido >= 0 ? "text-[#00995D]" : "text-red-700"
                      }`}
                    >
                      {formatarPreco(data.totais.lucroLiquido)}
                    </td>
                    <td />
                  </tr>
                </>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {/* Fechar caixa do dia + Gastos lançados */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <h3 className="text-sm font-bold text-slate-900">
            Gastos lançados ({gastosFiltrados.length})
          </h3>
          {gastosFiltrados.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">
              Nenhum gasto lançado para este filtro/período.
            </p>
          ) : (
            <ul className="mt-3 max-h-80 divide-y divide-slate-100 overflow-y-auto text-xs">
              {gastosFiltrados.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">{g.descricao}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {fmtDataBr(g.dataCaixa)} · {CATEGORY_LABELS[g.categoria]} ·{" "}
                      <strong>
                        {g.escopo === "geral"
                          ? "Geral"
                          : g.vendedorNome || "Site / Admin direto"}
                      </strong>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-bold tabular-nums text-red-700">
                      - {formatarPreco(g.valor)}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void removerGasto(g.id, g.descricao)}
                      className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                    >
                      Excluir
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <h3 className="text-sm font-bold text-slate-900">Registrar Fechamento do Dia</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Salve um snapshot oficial do fechamento de{" "}
            <strong>{fmtDataBr(dataEspecifica || data?.hojeKey || hojeDefault)}</strong> (
            {visaoFiltro === "geral"
              ? "Geral"
              : visaoFiltro === "direto"
                ? "Site / Admin direto"
                : data?.porVendedor.find((v) => v.id === visaoFiltro)?.nome || "Vendedor"}
            ) no histórico.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              value={obsFechamento}
              onChange={(e) => setObsFechamento(e.target.value)}
              placeholder="Observação opcional (ex: Caixa conferido com extrato)"
              className="min-w-[200px] flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-[#00995D]/30"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void fecharCaixaDoDia()}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              Fechar caixa agora
            </button>
          </div>

          <h4 className="mt-4 text-xs font-bold uppercase tracking-wide text-slate-500">
            Histórico de caixas fechados ({data?.fechamentos.length ?? 0})
          </h4>
          {!data || data.fechamentos.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">Nenhum fechamento salvo ainda.</p>
          ) : (
            <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto text-xs">
              {data.fechamentos.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      {fmtDataBr(f.dataCaixa)} · {f.vendedorNome || "Fechamento Geral"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Bruto {formatarPreco(f.faturamentoBruto)} · Gastos{" "}
                      {formatarPreco(f.totalGastos)} · Comissões {formatarPreco(f.comissoes)}
                    </p>
                    {f.observacao ? (
                      <p className="truncate text-[11px] italic text-slate-400">{f.observacao}</p>
                    ) : null}
                    <p className="text-[10px] text-slate-400">
                      Fechado em {fmtDataHora(f.fechadoEm)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={`font-bold tabular-nums ${
                        f.lucroLiquido >= 0 ? "text-[#00995D]" : "text-red-700"
                      }`}
                    >
                      {formatarPreco(f.lucroLiquido)}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void removerFechamento(f.id)}
                      className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-50"
                    >
                      Excluir
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
