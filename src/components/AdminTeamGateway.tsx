import { useCallback, useEffect, useState } from "react";
import {
  adminAtualizarMembroEquipe,
  adminCriarMembroEquipe,
  adminDetalhesVendasMembro,
  adminEntrarComoVendedor,
  adminExcluirMembroEquipe,
  adminListarEquipeGateway,
  type GatewayMemberRow,
} from "@/lib/admin-users.functions";
import { ADMIN_PERIOD_OPTIONS, type AdminPeriodKey } from "@/lib/admin-period";
import { formatarPreco } from "@/lib/precos-atestado";

type GatewayData = Extract<
  Awaited<ReturnType<typeof adminListarEquipeGateway>>,
  { success: true }
>;

type DetalhesData = Extract<
  Awaited<ReturnType<typeof adminDetalhesVendasMembro>>,
  { success: true }
>;

function fmtData(iso?: string | null) {
  if (!iso) return "Nunca";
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

function rankBadgeClass(pos: number) {
  if (pos === 1) return "bg-amber-100 text-amber-900 border-amber-300";
  if (pos === 2) return "bg-slate-200 text-slate-800 border-slate-300";
  if (pos === 3) return "bg-orange-100 text-orange-900 border-orange-300";
  return "bg-slate-100 text-slate-600 border-slate-200";
}

export function AdminTeamGateway({
  session,
  periodo: periodoProp,
  onPeriodoChange,
  onEntrarComoVendedor,
}: {
  session: string;
  periodo?: AdminPeriodKey;
  onPeriodoChange?: (periodo: AdminPeriodKey) => void;
  onEntrarComoVendedor?: (sellerSession: string, sellerNome: string) => void;
}) {
  const [data, setData] = useState<GatewayData | null>(null);
  const [localPeriodo, setLocalPeriodo] = useState<AdminPeriodKey>("all");
  const periodo = periodoProp ?? localPeriodo;
  const setPeriodo = (p: AdminPeriodKey) => {
    setLocalPeriodo(p);
    onPeriodoChange?.(p);
  };
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [copiado, setCopiado] = useState("");

type ComissaoTipo = "percentual_bruto" | "percentual_liquido" | "fixo_por_venda";

function formatComissaoRegra(m: Pick<GatewayMemberRow, "comissaoTipo" | "comissaoPct" | "comissaoFixaPorVenda">) {
  if (m.comissaoTipo === "fixo_por_venda") {
    return `${formatarPreco(m.comissaoFixaPorVenda)} / venda`;
  }
  if (m.comissaoTipo === "percentual_liquido") {
    return `${m.comissaoPct}% líq.`;
  }
  return `${m.comissaoPct}% bruto`;
}

  const [novoForm, setNovoForm] = useState({
    nome: "",
    email: "",
    senha: "",
    comissaoTipo: "percentual_bruto" as ComissaoTipo,
    comissaoPct: "0",
    comissaoFixaPorVenda: "15",
  });

  const [editTarget, setEditTarget] = useState<GatewayMemberRow | null>(null);
  const [editForm, setEditForm] = useState({
    nome: "",
    comissaoTipo: "percentual_bruto" as ComissaoTipo,
    comissaoPct: "0",
    comissaoFixaPorVenda: "15",
    novaSenha: "",
    ativo: true,
  });

  const [detalheTarget, setDetalheTarget] = useState<GatewayMemberRow | null>(null);
  const [detalhes, setDetalhes] = useState<DetalhesData | null>(null);
  const [loadingDetalhe, setLoadingDetalhe] = useState(false);

  const carregar = useCallback(async () => {
    setLoading(true);
    setErro("");
    try {
      const res = await adminListarEquipeGateway({ data: { session, periodo } });
      if (res.success) setData(res);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar equipe.");
    } finally {
      setLoading(false);
    }
  }, [session, periodo]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function criarMembro(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErro("");
    setOk("");
    try {
      const comissao = Number(novoForm.comissaoPct.replace(",", ".")) || 0;
      const comissaoFixa = Number(novoForm.comissaoFixaPorVenda.replace(",", ".")) || 0;
      const res = await adminCriarMembroEquipe({
        data: {
          session,
          nome: novoForm.nome,
          email: novoForm.email,
          senha: novoForm.senha,
          comissaoTipo: novoForm.comissaoTipo,
          comissaoPct:
            novoForm.comissaoTipo === "fixo_por_venda"
              ? 0
              : Math.min(100, Math.max(0, comissao)),
          comissaoFixaPorVenda:
            novoForm.comissaoTipo === "fixo_por_venda"
              ? Math.min(10000, Math.max(0, comissaoFixa))
              : 0,
        },
      });
      if (!res.success) {
        setErro(res.message);
        return;
      }
      const loginUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}/MfcgzQhVNZkBWLL`
          : "https://painel.meuatestado.co/MfcgzQhVNZkBWLL";
      setOk(
        `Acesso criado para ${res.user.nome}! Envie o link ${loginUrl} com o e-mail ${res.user.email} e a senha definida.`,
      );
      setNovoForm({
        nome: "",
        email: "",
        senha: "",
        comissaoTipo: "percentual_bruto",
        comissaoPct: "0",
        comissaoFixaPorVenda: "15",
      });
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao criar acesso.");
    } finally {
      setBusy(false);
    }
  }

  function abrirEditar(m: GatewayMemberRow) {
    setEditTarget(m);
    setEditForm({
      nome: m.nome,
      comissaoTipo: m.comissaoTipo ?? "percentual_bruto",
      comissaoPct: String(m.comissaoPct),
      comissaoFixaPorVenda: String(m.comissaoFixaPorVenda ?? 15),
      novaSenha: "",
      ativo: m.ativo,
    });
    setErro("");
    setOk("");
  }

  async function salvarEdicao(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setBusy(true);
    setErro("");
    setOk("");
    try {
      const comissao = Number(editForm.comissaoPct.replace(",", ".")) || 0;
      const comissaoFixa = Number(editForm.comissaoFixaPorVenda.replace(",", ".")) || 0;
      const res = await adminAtualizarMembroEquipe({
        data: {
          session,
          id: editTarget.id,
          nome: editForm.nome,
          ativo: editForm.ativo,
          comissaoTipo: editForm.comissaoTipo,
          comissaoPct:
            editForm.comissaoTipo === "fixo_por_venda"
              ? 0
              : Math.min(100, Math.max(0, comissao)),
          comissaoFixaPorVenda:
            editForm.comissaoTipo === "fixo_por_venda"
              ? Math.min(10000, Math.max(0, comissaoFixa))
              : 0,
          ...(editForm.novaSenha.trim() ? { novaSenha: editForm.novaSenha.trim() } : {}),
        },
      });
      if (!res.success) {
        setErro(res.message);
        return;
      }
      setOk(
        editForm.novaSenha.trim()
          ? `Dados e senha de ${res.user.nome} atualizados (sessões antigas encerradas).`
          : `Acesso de ${res.user.nome} atualizado.`,
      );
      setEditTarget(null);
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao atualizar membro.");
    } finally {
      setBusy(false);
    }
  }

  async function alternarAtivo(m: GatewayMemberRow) {
    setBusy(true);
    setErro("");
    setOk("");
    try {
      const res = await adminAtualizarMembroEquipe({
        data: { session, id: m.id, ativo: !m.ativo },
      });
      if (!res.success) {
        setErro(res.message);
        return;
      }
      setOk(`Acesso de ${res.user.nome} ${res.user.ativo ? "reativado" : "pausado"}.`);
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao alterar status.");
    } finally {
      setBusy(false);
    }
  }

  async function excluir(m: GatewayMemberRow) {
    if (
      !window.confirm(
        `Remover o acesso de ${m.nome} (${m.email})?\nAs vendas já registradas continuam salvas no histórico.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setErro("");
    setOk("");
    try {
      const res = await adminExcluirMembroEquipe({ data: { session, id: m.id } });
      if (!res.success) {
        setErro(res.message);
        return;
      }
      setOk(`Acesso de ${m.nome} removido.`);
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao excluir acesso.");
    } finally {
      setBusy(false);
    }
  }

  async function abrirDetalhes(m: GatewayMemberRow) {
    setDetalheTarget(m);
    setDetalhes(null);
    setLoadingDetalhe(true);
    try {
      const res = await adminDetalhesVendasMembro({ data: { session, userId: m.id } });
      if (res.success) setDetalhes(res);
      else setErro(res.message);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao carregar vendas do vendedor.");
    } finally {
      setLoadingDetalhe(false);
    }
  }

  async function entrarNoPainel(m: GatewayMemberRow) {
    setBusy(true);
    setErro("");
    setOk("");
    try {
      const res = await adminEntrarComoVendedor({ data: { session, userId: m.id } });
      if (!res.success) {
        setErro(res.message);
        return;
      }
      if (onEntrarComoVendedor) {
        onEntrarComoVendedor(res.session, res.user.nome);
      } else {
        setOk(`Sessão de ${res.user.nome} gerada.`);
      }
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao acessar painel do vendedor.");
    } finally {
      setBusy(false);
    }
  }

  async function copiarAcesso(m: GatewayMemberRow) {
    const loginUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}/MfcgzQhVNZkBWLL`
        : "https://painel.meuatestado.co/MfcgzQhVNZkBWLL";
    const texto = `Acesso Meu Atestado (Vendedor)\nLink: ${loginUrl}\nE-mail: ${m.email}\n(Use a senha informada pelo administrador)`;
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(m.id);
      window.setTimeout(() => setCopiado(""), 2000);
    } catch {
      setErro("Não foi possível copiar automaticamente.");
    }
  }

  const totais = data?.totais;

  return (
    <div className="mt-4 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Equipe &amp; Acessos — Visão Gateway de Vendas
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Crie logins individuais com acesso restrito (<strong>Clientes</strong>,{" "}
            <strong>Link pagar</strong>, <strong>Link cliente</strong> e{" "}
            <strong>Criar manual</strong>) e acompanhe quanto cada pessoa vendeu, comissões e seu
            líquido.
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="flex w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-0.5 sm:w-auto">
            {ADMIN_PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setPeriodo(opt.key)}
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  periodo === opt.key
                    ? "bg-[#00995D] text-white shadow-sm"
                    : "text-slate-600 hover:bg-white hover:text-slate-900"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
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

      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-3 xl:grid-cols-6">
        {[
          {
            label: "Vendido bruto hoje",
            value: totais ? formatarPreco(totais.totalGeralVendidoHoje) : "—",
            sub: totais
              ? `Equipe ${formatarPreco(totais.totalEquipeVendidoHoje)} · Pix pago`
              : "Pix confirmado hoje",
            accent: "text-[#00995D]",
          },
          {
            label: "Vendido equipe (Pix)",
            value: totais ? formatarPreco(totais.totalEquipeVendido) : "—",
            sub: `${totais?.totalEquipeVendasQtd ?? 0} Pix confirmado(s)`,
            accent: "text-emerald-700",
          },
          {
            label: "Comissões (Repasse)",
            value: totais ? formatarPreco(totais.totalEquipeComissoes) : "—",
            sub: totais ? `Hoje ${formatarPreco(totais.totalEquipeComissoesHoje)}` : "Total devido",
            accent: "text-amber-700",
          },
          {
            label: "Seu líquido (Equipe)",
            value: totais ? formatarPreco(totais.totalEquipeLiquido) : "—",
            sub: "Após comissões",
            accent: "text-emerald-900",
          },
          {
            label: "Pendentes (Aguard. Pix)",
            value: totais ? formatarPreco(totais.totalEquipePendentesTotal) : "—",
            sub: "Manuais e Pix não pagos",
          },
          {
            label: "Total geral (Pix)",
            value: totais ? formatarPreco(totais.totalGeralVendido) : "—",
            sub: `Direto + equipe (${totais?.totalGeralVendasQtd ?? 0})`,
          },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 sm:text-[11px]">
              {card.label}
            </p>
            <p className={`mt-1 text-lg font-bold tabular-nums sm:text-xl ${card.accent ?? "text-slate-900"}`}>
              {card.value}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-slate-500">{card.sub}</p>
          </div>
        ))}
      </div>

      <form
        onSubmit={(e) => void criarMembro(e)}
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h3 className="text-sm font-bold text-slate-900">Dar novo acesso (Vendedor / Sub-admin)</h3>
        <p className="mt-1 text-xs text-slate-500">
          A pessoa entra na mesma tela de login usando <strong>E-mail + Senha</strong> e só vê os
          próprios clientes, links de pagamento, links de cliente e criação manual.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="text-xs font-medium text-slate-700">
            Nome da pessoa
            <input
              value={novoForm.nome}
              onChange={(e) => setNovoForm((f) => ({ ...f, nome: e.target.value }))}
              placeholder="Ex: João Silva"
              required
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            E-mail de login
            <input
              type="email"
              value={novoForm.email}
              onChange={(e) => setNovoForm((f) => ({ ...f, email: e.target.value }))}
              placeholder="joao@email.com"
              required
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Senha (mín. 6)
            <input
              type="password"
              value={novoForm.senha}
              onChange={(e) => setNovoForm((f) => ({ ...f, senha: e.target.value }))}
              placeholder="••••••"
              minLength={6}
              required
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Modelo de ganho
            <select
              value={novoForm.comissaoTipo}
              onChange={(e) =>
                setNovoForm((f) => ({ ...f, comissaoTipo: e.target.value as ComissaoTipo }))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
            >
              <option value="percentual_bruto">% sobre bruto</option>
              <option value="percentual_liquido">% sobre líquido</option>
              <option value="fixo_por_venda">Fixo por venda (R$)</option>
            </select>
          </label>
          {novoForm.comissaoTipo === "fixo_por_venda" ? (
            <label className="text-xs font-medium text-slate-700">
              Valor fixo / venda (R$)
              <input
                type="number"
                min={0}
                max={10000}
                step={0.5}
                value={novoForm.comissaoFixaPorVenda}
                onChange={(e) =>
                  setNovoForm((f) => ({ ...f, comissaoFixaPorVenda: e.target.value }))
                }
                placeholder="Ex: 15"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
              />
            </label>
          ) : (
            <label className="text-xs font-medium text-slate-700">
              {novoForm.comissaoTipo === "percentual_liquido"
                ? "Comissão % (líquido)"
                : "Comissão % (bruto)"}
              <input
                type="number"
                min={0}
                max={100}
                step={0.5}
                value={novoForm.comissaoPct}
                onChange={(e) => setNovoForm((f) => ({ ...f, comissaoPct: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00995D]/30"
              />
            </label>
          )}
          <div className="flex items-end">
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#00995D] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {busy ? "Criando…" : "Criar acesso"}
            </button>
          </div>
        </div>
      </form>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-5 py-3">
          <h3 className="text-sm font-bold text-slate-900">Ranking &amp; Desempenho por pessoa (Pix confirmado)</h3>
          <p className="text-xs text-slate-500">
            Somente pagamentos <strong>Pix confirmados</strong> entram no faturamento e nas
            comissões. Documentos manuais ficam como <strong>Pendentes</strong> até a confirmação do
            Pix.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Rank / Pessoa</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Vendido bruto hoje</th>
                <th className="px-4 py-3 font-semibold">Vendido período (Pix)</th>
                <th className="px-4 py-3 font-semibold">Pendente</th>
                <th className="px-4 py-3 font-semibold">Links / Manuais</th>
                <th className="px-4 py-3 font-semibold">Comissão</th>
                <th className="px-4 py-3 font-semibold">Seu líquido</th>
                <th className="px-4 py-3 font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody>
              {data?.membros.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-xs text-slate-400">
                    Nenhum vendedor cadastrado ainda. Crie o primeiro acesso no formulário acima.
                  </td>
                </tr>
              ) : (
                data?.membros.map((m) => (
                  <tr key={m.id} className="border-t border-slate-100 hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold tabular-nums ${rankBadgeClass(m.posicao)}`}
                        >
                          #{m.posicao}
                        </span>
                        <div>
                          <div className="font-semibold text-slate-900">{m.nome}</div>
                          <div className="text-xs text-slate-500">{m.email}</div>
                          <div className="text-[11px] text-slate-400">
                            Último acesso: {fmtData(m.ultimoLoginEm)}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          m.ativo
                            ? "inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"
                            : "inline-flex rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700"
                        }
                      >
                        {m.ativo ? "Ativo" : "Pausado"}
                      </span>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <div className="font-bold text-[#00995D]">
                        {formatarPreco(m.vendidoBrutoHoje)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {m.vendasPagasHojeQtd} Pix hoje
                      </div>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <div className="font-bold text-slate-900">
                        {formatarPreco(m.vendasPagasTotal)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {m.vendasPagasQtd} pago(s) · {m.conversaoPct}% conv.
                      </div>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <div className="font-medium text-amber-700">
                        {formatarPreco(m.pendentesTotal)}
                      </div>
                      <div className="text-[11px] text-slate-500">{m.pendentesQtd} pend.</div>
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-slate-700">
                      <div>
                        Links: <strong>{m.linksPagosQtd}</strong>/{m.linksGeradosQtd}
                      </div>
                      <div>
                        Manuais: <strong>{m.manuaisCriadosQtd}</strong> (pend.)
                      </div>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <div className="font-medium text-amber-800">
                        {formatComissaoRegra(m)} · {formatarPreco(m.comissaoValor)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Hoje {formatarPreco(m.comissaoHojeValor)}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-bold tabular-nums text-emerald-900">
                      <div>{formatarPreco(m.liquidoPlataforma)}</div>
                      <div className="text-[11px] font-normal text-slate-500">
                        Ticket {formatarPreco(m.ticketMedio)}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {onEntrarComoVendedor ? (
                          <button
                            type="button"
                            disabled={busy || !m.ativo}
                            onClick={() => void entrarNoPainel(m)}
                            title={
                              m.ativo
                                ? "Entrar diretamente no painel deste vendedor"
                                : "Reative o vendedor para acessar o painel"
                            }
                            className="rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                          >
                            Entrar no painel
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void abrirDetalhes(m)}
                          className="rounded-md bg-[#00995D] px-2 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                        >
                          Ver vendas
                        </button>
                        <button
                          type="button"
                          onClick={() => void copiarAcesso(m)}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {copiado === m.id ? "Copiado!" : "Copiar login"}
                        </button>
                        <button
                          type="button"
                          onClick={() => abrirEditar(m)}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void alternarAtivo(m)}
                          className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                        >
                          {m.ativo ? "Pausar" : "Ativar"}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void excluir(m)}
                          className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          Excluir
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}

              {data?.direto ? (
                <tr className="border-t-2 border-slate-200 bg-slate-50/80">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{data.direto.nome}</div>
                    <div className="text-xs text-slate-500">Vendas diretas sem vendedor</div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                      Principal
                    </span>
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <div className="font-bold text-[#00995D]">
                      {formatarPreco(data.direto.vendidoBrutoHoje)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {data.direto.vendasPagasHojeQtd} Pix hoje
                    </div>
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <div className="font-bold text-slate-900">
                      {formatarPreco(data.direto.vendasPagasTotal)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {data.direto.vendasPagasQtd} Pix pago(s)
                    </div>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-xs text-slate-600">
                    {formatarPreco(data.direto.pendentesTotal)} ({data.direto.pendentesQtd})
                  </td>
                  <td className="px-4 py-3 text-xs tabular-nums text-slate-600">
                    Links: {data.direto.linksPagosQtd}/{data.direto.linksGeradosQtd}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-400">—</td>
                  <td className="px-4 py-3 font-bold tabular-nums text-slate-900">
                    <div>{formatarPreco(data.direto.liquidoPlataforma)}</div>
                    <div className="text-[11px] font-normal text-slate-500">
                      Ticket {formatarPreco(data.direto.ticketMedio)}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => void abrirDetalhes(data.direto)}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Ver vendas
                    </button>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {editTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => setEditTarget(null)}
        >
          <form
            onSubmit={(e) => void salvarEdicao(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div>
              <h3 className="text-lg font-bold text-slate-900">Editar acesso</h3>
              <p className="text-xs text-slate-500">{editTarget.email}</p>
            </div>
            <label className="block text-xs font-medium text-slate-700">
              Nome
              <input
                value={editForm.nome}
                onChange={(e) => setEditForm((f) => ({ ...f, nome: e.target.value }))}
                required
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Modelo de ganho
              <select
                value={editForm.comissaoTipo}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, comissaoTipo: e.target.value as ComissaoTipo }))
                }
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
              >
                <option value="percentual_bruto">% sobre bruto</option>
                <option value="percentual_liquido">% sobre líquido (pós-taxa Pix)</option>
                <option value="fixo_por_venda">Fixo por venda (R$)</option>
              </select>
            </label>
            {editForm.comissaoTipo === "fixo_por_venda" ? (
              <label className="block text-xs font-medium text-slate-700">
                Valor fixo por venda (R$)
                <input
                  type="number"
                  min={0}
                  max={10000}
                  step={0.5}
                  value={editForm.comissaoFixaPorVenda}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, comissaoFixaPorVenda: e.target.value }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </label>
            ) : (
              <label className="block text-xs font-medium text-slate-700">
                {editForm.comissaoTipo === "percentual_liquido"
                  ? "Comissão % (sobre líquido)"
                  : "Comissão % (sobre bruto)"}
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={editForm.comissaoPct}
                  onChange={(e) => setEditForm((f) => ({ ...f, comissaoPct: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </label>
            )}
            <label className="block text-xs font-medium text-slate-700">
              Nova senha (deixe em branco para manter)
              <input
                type="password"
                minLength={6}
                value={editForm.novaSenha}
                onChange={(e) => setEditForm((f) => ({ ...f, novaSenha: e.target.value }))}
                placeholder="Deixe vazio para não alterar"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={editForm.ativo}
                onChange={(e) => setEditForm((f) => ({ ...f, ativo: e.target.checked }))}
                className="accent-[#00995D]"
              />
              Acesso ativo (desmarcar desconecta o vendedor imediatamente)
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-[#00995D] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {busy ? "Salvando…" : "Salvar alterações"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {detalheTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => setDetalheTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#00995D]">
                  Extrato do vendedor
                </p>
                <h3 className="text-lg font-bold text-slate-900">{detalheTarget.nome}</h3>
                <p className="text-xs text-slate-500">
                  Vendido: <strong>{formatarPreco(detalheTarget.vendasPagasTotal)}</strong> ·
                  Comissão ({detalheTarget.comissaoPct}%):{" "}
                  <strong>{formatarPreco(detalheTarget.comissaoValor)}</strong> · Seu líquido:{" "}
                  <strong>{formatarPreco(detalheTarget.liquidoPlataforma)}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetalheTarget(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
              >
                Fechar
              </button>
            </div>

            {loadingDetalhe ? (
              <p className="py-8 text-center text-sm text-slate-400">Carregando extrato…</p>
            ) : detalhes ? (
              <div className="mt-4 space-y-5">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Links de pagamento ({detalhes.links.length})
                  </h4>
                  {detalhes.links.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-400">Nenhum link criado.</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-100 text-xs">
                      {detalhes.links.map((l) => (
                        <li key={l.code} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                          <div>
                            <strong className="text-slate-800">{l.nome}</strong>{" "}
                            <span className="text-slate-400">({l.cpfMascarado})</span>
                            <div className="text-[11px] text-slate-400">
                              /pagar/{l.code} · {l.dias}d · {fmtData(l.criadoEm)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold tabular-nums">{formatarPreco(l.valor)}</span>
                            <span
                              className={
                                l.status === "paid"
                                  ? "rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800"
                                  : "rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800"
                              }
                            >
                              {l.status === "paid" ? "Pago" : "Aguardando"}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Atestados manuais ({detalhes.manuais.length})
                  </h4>
                  {detalhes.manuais.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-400">Nenhum atestado manual criado.</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-100 text-xs">
                      {detalhes.manuais.map((s) => (
                        <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                          <div>
                            <strong className="text-slate-800">{s.paciente}</strong>{" "}
                            <span className="text-slate-400">({s.cpfMascarado})</span>
                            <div className="text-[11px] text-slate-400">
                              {s.dias}d · {fmtData(s.criadoEm)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold tabular-nums">{formatarPreco(s.valor)}</span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                              {s.status}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Transações Pix ({detalhes.pagamentos.length})
                  </h4>
                  {detalhes.pagamentos.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-400">Nenhuma transação Pix.</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-100 text-xs">
                      {detalhes.pagamentos.map((p) => (
                        <li key={p.orderId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                          <div>
                            <strong className="text-slate-800">{p.nome}</strong>{" "}
                            <span className="text-slate-400">({p.orderId})</span>
                            <div className="text-[11px] text-slate-400">
                              {fmtData(p.paidAt || p.criadoEm)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold tabular-nums">{formatarPreco(p.valor)}</span>
                            <span
                              className={
                                p.status === "paid"
                                  ? "rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800"
                                  : "rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700"
                              }
                            >
                              {p.status}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
