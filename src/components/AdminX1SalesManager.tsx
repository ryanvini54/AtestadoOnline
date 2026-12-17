import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatarPreco, PLANOS_DIAS, precoPorDias } from "@/lib/precos-atestado";
import {
  adminCancelarVendaX1,
  adminConfirmarPagamentoVerificadoX1,
  adminEstornarVendaX1,
  adminListarVendasX1,
  adminRegistrarVendaX1,
} from "@/lib/x1-sales.functions";

type X1Data = Awaited<ReturnType<typeof adminListarVendasX1>>;

export function AdminX1SalesManager({ session }: { session: string }) {
  const [data, setData] = useState<X1Data | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  const [form, setForm] = useState({
    customerName: "",
    customerPhone: "",
    customerEmail: "",
    customerCpf: "",
    assignedRepId: "rep_comercial_1",
    assignedRepName: "Equipe X1",
    planDays: 1,
    discountReais: "0",
    paymentMethod: "pix" as "pix" | "pix_link" | "card" | "transfer" | "other",
    paymentTransactionId: "",
    acquisitionSource: "whatsapp_x1",
    whatsappConversationId: "",
    internalNotes: "",
  });

  const carregar = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await adminListarVendasX1({ data: { session } });
      setData(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Falha ao carregar vendas X1.");
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    setOk("");
    try {
      const discountCents = Math.max(0, Math.round(Number(form.discountReais.replace(",", ".")) * 100) || 0);
      const res = await adminRegistrarVendaX1({
        data: {
          session,
          customerName: form.customerName,
          customerPhone: form.customerPhone,
          customerEmail: form.customerEmail,
          customerCpf: form.customerCpf,
          assignedRepId: form.assignedRepId,
          assignedRepName: form.assignedRepName,
          planDays: Number(form.planDays) || 1,
          discountCents,
          paymentMethod: form.paymentMethod,
          paymentTransactionId: form.paymentTransactionId || undefined,
          acquisitionSource: form.acquisitionSource,
          whatsappConversationId: form.whatsappConversationId || undefined,
          internalNotes: form.internalNotes || undefined,
        },
      });
      if (!res.success) {
        setErr(res.message);
        return;
      }
      setOk(
        `Venda X1 ${res.sale.id} registrada como PENDENTE. Só entrará na receita confirmada após comprovação real de pagamento.`,
      );
      setForm((f) => ({
        ...f,
        customerName: "",
        customerPhone: "",
        customerEmail: "",
        customerCpf: "",
        paymentTransactionId: "",
        internalNotes: "",
      }));
      await carregar();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Erro ao registrar venda X1.");
    }
  }

  const m = data?.metrics;

  return (
    <div className="mt-4 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Gestão de Vendas X1 (WhatsApp &amp; Atendimento Humano)
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Registro manual nunca conta como prova de pagamento — receita só confirma após webhook ou ID de transação verificado.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void carregar()}
          disabled={loading}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold hover:bg-slate-50"
        >
          {loading ? "Atualizando…" : "Atualizar X1"}
        </button>
      </div>

      {err ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">{err}</div>
      ) : null}
      {ok ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{ok}</div>
      ) : null}

      {m ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Total Vendas X1</div>
            <div className="mt-1 text-2xl font-bold text-slate-900">{m.totalX1Sales}</div>
            <div className="text-xs text-slate-500">Confirmadas: {m.confirmedX1Sales} ({m.x1ConversionRatePct}%)</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Pagamentos X1 Pendentes</div>
            <div className="mt-1 text-2xl font-bold text-amber-700">{m.pendingX1Payments}</div>
            <div className="text-xs text-slate-500">Canceladas: {m.cancelledSales} • Estornos: {m.refundedSales}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Receita Bruta X1</div>
            <div className="mt-1 text-2xl font-bold text-emerald-700">{formatarPreco(m.grossX1RevenueCents / 100)}</div>
            <div className="text-xs text-slate-500">Líquida: {formatarPreco(m.netX1RevenueCents / 100)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-[11px] font-semibold uppercase text-slate-500">Ticket Médio X1</div>
            <div className="mt-1 text-2xl font-bold text-slate-900">{formatarPreco(m.avgX1OrderValueCents / 100)}</div>
            <div className="text-xs text-slate-500">Plano base 1 dia: {formatarPreco(precoPorDias(1))}</div>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <form onSubmit={(e) => void onSubmit(e)} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-bold text-slate-900">Registrar Venda X1 Manual</h3>
          <div className="mt-3 grid gap-2.5 text-xs">
            <input
              required
              placeholder="Nome do cliente *"
              value={form.customerName}
              onChange={(e) => setForm({ ...form, customerName: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
            <input
              placeholder="WhatsApp (+55...)"
              value={form.customerPhone}
              onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
            <input
              placeholder="CPF (será mascarado)"
              value={form.customerCpf}
              onChange={(e) => setForm({ ...form, customerCpf: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
            <input
              required
              placeholder="Vendedor responsável *"
              value={form.assignedRepName}
              onChange={(e) => setForm({ ...form, assignedRepName: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={form.planDays}
                onChange={(e) => setForm({ ...form, planDays: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2"
              >
                {PLANOS_DIAS.map((p) => (
                  <option key={p.dias} value={p.dias}>
                    {p.dias}d — {formatarPreco(p.preco)}
                  </option>
                ))}
              </select>
              <input
                placeholder="Desconto (R$)"
                value={form.discountReais}
                onChange={(e) => setForm({ ...form, discountReais: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={form.paymentMethod}
                onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as typeof form.paymentMethod })}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2"
              >
                <option value="pix">Pix direto</option>
                <option value="pix_link">Link Pix</option>
                <option value="card">Cartão</option>
                <option value="transfer">Transferência</option>
              </select>
              <input
                placeholder="Origem (ex: whatsapp_x1)"
                value={form.acquisitionSource}
                onChange={(e) => setForm({ ...form, acquisitionSource: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
            <input
              placeholder="Transaction ID (opcional se ainda pendente)"
              value={form.paymentTransactionId}
              onChange={(e) => setForm({ ...form, paymentTransactionId: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
            <textarea
              rows={2}
              placeholder="Notas internas / ID conversa WhatsApp"
              value={form.internalNotes}
              onChange={(e) => setForm({ ...form, internalNotes: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#00995D] py-2.5 text-xs font-semibold text-white hover:opacity-90"
            >
              Registrar Venda X1 (Pendente)
            </button>
          </div>
        </form>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
          <h3 className="text-sm font-bold text-slate-900">Histórico de Vendas X1</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-left text-xs">
              <thead className="bg-slate-50 uppercase text-slate-500">
                <tr>
                  <th className="px-2.5 py-2">ID / Cliente</th>
                  <th className="px-2.5 py-2">Plano / Valor</th>
                  <th className="px-2.5 py-2">Vendedor</th>
                  <th className="px-2.5 py-2">Status</th>
                  <th className="px-2.5 py-2">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.sales ?? []).map((s) => (
                  <tr key={s.id}>
                    <td className="px-2.5 py-2">
                      <div className="font-semibold text-slate-900">{s.customerName}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {s.id} • {s.customerPhone || s.customerCpfMasked || "—"}
                      </div>
                    </td>
                    <td className="px-2.5 py-2">
                      <div>{s.planLabel}</div>
                      <strong>{formatarPreco(s.finalAmountCents / 100)}</strong>
                    </td>
                    <td className="px-2.5 py-2">{s.assignedRepName}</td>
                    <td className="px-2.5 py-2">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 font-semibold ${
                          s.paymentStatus === "confirmed"
                            ? "bg-emerald-100 text-emerald-800"
                            : s.paymentStatus === "pending"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {s.paymentStatus}
                      </span>
                    </td>
                    <td className="px-2.5 py-2">
                      <div className="flex flex-wrap gap-1">
                        {s.paymentStatus === "pending" ? (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                const txn = window.prompt("Informe o ID de transação verificada no provedor:");
                                if (!txn) return;
                                const r = await adminConfirmarPagamentoVerificadoX1({
                                  data: { session, saleId: s.id, verifiedTransactionId: txn },
                                });
                                if (!r.success) setErr(r.message);
                                else setOk(`Pagamento de ${s.id} confirmado com transação ${txn}.`);
                                void carregar();
                              }}
                              className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800"
                            >
                              Confirmar c/ ID
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await adminCancelarVendaX1({
                                  data: { session, saleId: s.id, reason: "Cancelado no painel X1" },
                                });
                                void carregar();
                              }}
                              className="rounded border border-slate-200 px-2 py-1 text-[11px]"
                            >
                              Cancelar
                            </button>
                          </>
                        ) : null}
                        {s.paymentStatus === "confirmed" ? (
                          <button
                            type="button"
                            onClick={async () => {
                              const motivo = window.prompt("Motivo do estorno:", "Solicitação cliente");
                              if (!motivo) return;
                              await adminEstornarVendaX1({
                                data: { session, saleId: s.id, reason: motivo },
                              });
                              void carregar();
                            }}
                            className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] text-red-700"
                          >
                            Estornar
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
