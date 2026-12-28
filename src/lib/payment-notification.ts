import { registrarEventoOperacional } from "./admin-store.ts";
import { formatarPreco } from "./precos-atestado.ts";

export async function registrarNotificacaoPixAprovado(input: {
  orderId: string;
  amount: number;
  vendedorNome?: string | null;
  clienteNome?: string | null;
}) {
  const valorFmt = formatarPreco(input.amount || 0);
  const seller = input.vendedorNome?.trim() || "Direto / Site";
  const resumo = `Venda aprovada (${valorFmt}) — ${seller}`;
  try {
    await registrarEventoOperacional({
      tipo: "payment.approved",
      resumo,
      referenciaId: input.orderId,
    });
  } catch (err) {
    console.error("[payment-notification] falha ao registrar evento operacional", err);
  }
}
