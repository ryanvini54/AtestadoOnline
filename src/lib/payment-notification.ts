import { registrarEventoOperacional } from "./admin-store.ts";
import { enviarPushParaAdmin } from "./admin-push-store.ts";
import { formatarPreco } from "./precos-atestado.ts";

export async function registrarNotificacaoPixAprovado(input: {
  orderId: string;
  amount: number;
  vendedorId?: string | null;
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

  const targets =
    input.vendedorId && input.vendedorId !== "owner"
      ? ["owner", input.vendedorId]
      : ["owner"];

  try {
    await enviarPushParaAdmin({
      title: "Venda aprovada!",
      body: `Você recebeu ${valorFmt} — ${seller}`,
      url: "/MfcgzQhVNZkBWLL",
      tag: `pix-${input.orderId}`,
      targetOwnerIds: targets,
    });
  } catch (err) {
    console.error("[payment-notification] falha ao enviar Web Push", err);
  }
}
