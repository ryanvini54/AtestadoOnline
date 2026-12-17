import { useCallback, useEffect, useState } from "react";
import {
  adminEstornarTransacaoFinanceira,
  adminExportarCsvFinanceiro,
  adminPainelFinanceiro,
} from "@/lib/financial.functions";
import { formatarPreco } from "@/lib/precos-atestado";

type FinReport = Awaited<ReturnType<typeof adminPainelFinanceiro>>;

export function AdminFinancialDashboard({ session }: { session: string }) {
  const [report, setReport] = useState<FinReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [datePreset, setDatePreset] = useState<
    "today" | "yesterday" | "last_7d" | "last_30d" | "current_month" | "custom" | "all"
  >("all");
  const [channel, setChannel] = useState<"all" | "checkout" | "x1">("all");
  const [paymentStatus, setPaymentStatus] = useState<
    "all" | "confirmed" | "pending" | "cancelled" | "refunded"
  >("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminPainelFinanceiro({
        data: {
          session,
          datePreset,
          channel,
          paymentStatus,
          from: from || null,
          to: to || null,
        },
      });
      setReport(res);
    } finally {
      setLoading(false);
    }
  }, [channel, datePreset, from, paymentStatus, session, to]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function onExportCsv() {
    const res = await adminExportarCsvFinanceiro({
      data: {
        session,
        datePreset,
        channel,
        paymentStatus,
        from: from || null,
        to: to || null,
      },
    });
    const blob = new Blob([res.csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = res.filename;
    a.click();
  }

  const s = report?.summary;

  return (
    <div className="mt-4 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Gestão Financeira Centralizada (Checkout + Vendas X1)
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Receita confirmada exclui pagamentos pendentes e deduplica automaticamente transações X1 já reconciliadas.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void onExportCsv()}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold hover:bg-slate-50"
          >
            Exportar CSV
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void carregar()}
            className="rounded-lg bg-[#00995D] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
          >
            {loading ? "Recalculando…" : "Atualizar Financeiro"}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm text-xs">
        <select
          value={datePreset}
          onChange={(e) => setDatePreset(e.target.value as typeof datePreset)}
          className="rounded-lg border border-slate-200 px-3 py-2"
        >
          <option value="all">Todo o período</option>
          <option value="today">Hoje</option>
          <option value="yesterday">Ontem</option>
          <option value="last_7d">Últimos 7 dias</option>
          <option value="last_30d">Últimos 30 dias</option>
          <option value="current_month">Mês atual</option>
          <option value="custom">Intervalo customizado</option>
        </select>

        {datePreset === "custom" ? (
          <>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5" />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5" />
          </>
        ) : null}

        <select
          value={channel}
          onChange={(e) => setChannel(e.target.value as typeof channel)}
          className="rounded-lg border border-slate-200 px-3 py-2"
        >
          <option value="all">Todos os canais</option>
          <option value="checkout">Checkout Automático</option>
          <option value="x1">Vendas X1</option>
        </select>

        <select
          value={paymentStatus}
          onChange={(e) => setPaymentStatus(e.target.value as typeof paymentStatus)}
          className="rounded-lg border border-slate-200 px-3 py-2"
        >
          <option value="all">Todos os status</option>
          <option value="confirmed">Confirmados</option>
          <option value="pending">Pendentes</option>
          <option value="refunded">Estornados</option>
          <option value="cancelled">Cancelados</option>
        </select>
      </div>

      {s ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Receita Bruta Confirmada</div>
            <div className="mt-1 text-2xl font-bold text-emerald-700">{formatarPreco(s.grossRevenueCents / 100)}</div>
            <div className="text-xs text-slate-500">Checkout: {s.checkoutConfirmedCount} • X1: {s.x1ConfirmedCount}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Receita Líquida</div>
            <div className="mt-1 text-2xl font-bold text-slate-900">{formatarPreco(s.netRevenueCents / 100)}</div>
            <div className="text-xs text-slate-500">
              Taxas: {formatarPreco(s.deductionsCents / 100)} • Estornos: {formatarPreco(s.refundedCents / 100)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Ticket Médio</div>
            <div className="mt-1 text-2xl font-bold text-slate-900">{formatarPreco(s.avgOrderValueCents / 100)}</div>
            <div className="text-xs text-slate-500">{s.confirmedPayments} venda(s) confirmada(s)</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Pagamentos Pendentes / Cancelados</div>
            <div className="mt-1 text-2xl font-bold text-amber-700">{s.pendingPayments}</div>
            <div className="text-xs text-slate-500">Canceladas: {s.cancelledTransactions} • Estornos: {s.refundedTransactions}</div>
          </div>
        </div>
      ) : null}

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900">
          Histórico Financeiro Consolidado ({report?.transactions.length ?? 0})
        </h3>
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-xs">
            <thead className="bg-slate-50 uppercase text-slate-500">
              <tr>
                <th className="px-2.5 py-2">Canal</th>
                <th className="px-2.5 py-2">Transação / Cliente</th>
                <th className="px-2.5 py-2">Plano</th>
                <th className="px-2.5 py-2">Representante</th>
                <th className="px-2.5 py-2">Bruto / Líquido</th>
                <th className="px-2.5 py-2">Status</th>
                <th className="px-2.5 py-2">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(report?.transactions ?? []).map((t) => (
                <tr key={`${t.channel}-${t.id}`}>
                  <td className="px-2.5 py-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold uppercase text-slate-700">
                      {t.channel}
                    </span>
                  </td>
                  <td className="px-2.5 py-2">
                    <div className="font-semibold text-slate-900">{t.customerName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{t.transactionId}</div>
                  </td>
                  <td className="px-2.5 py-2">{t.planLabel}</td>
                  <td className="px-2.5 py-2">{t.representativeName}</td>
                  <td className="px-2.5 py-2">
                    <div>{formatarPreco(t.grossAmountCents / 100)}</div>
                    <div className="text-emerald-700">Líq: {formatarPreco(t.netAmountCents / 100)}</div>
                  </td>
                  <td className="px-2.5 py-2">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 font-semibold ${
                        t.status === "confirmed"
                          ? "bg-emerald-100 text-emerald-800"
                          : t.status === "pending"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {t.status}
                    </span>
                  </td>
                  <td className="px-2.5 py-2">
                    {t.status === "confirmed" ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const reason = window.prompt("Motivo do estorno:", "Estorno solicitado");
                          if (!reason) return;
                          await adminEstornarTransacaoFinanceira({
                            data: {
                              session,
                              channel: t.channel,
                              id: t.id,
                              transactionId: t.transactionId,
                              amountCents: t.grossAmountCents,
                              reason,
                            },
                          });
                          void carregar();
                        }}
                        className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] text-red-700"
                      >
                        Estornar
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
