export type PlanoDias = {
  dias: number;
  preco: number;
  desconto?: boolean;
};

export const PLANOS_DIAS: PlanoDias[] = [
  { dias: 1, preco: 29 },
  { dias: 2, preco: 35, desconto: true },
  { dias: 3, preco: 42 },
  { dias: 4, preco: 49 },
  { dias: 5, preco: 56 },
  { dias: 6, preco: 63 },
  { dias: 7, preco: 70 },
  { dias: 10, preco: 91 },
  { dias: 15, preco: 126 },
];

export function precoPorDias(dias: number) {
  const plano = PLANOS_DIAS.find((p) => p.dias === dias);
  if (plano) return plano.preco;

  if (dias < 1) return PLANOS_DIAS[0].preco;

  const ordenados = [...PLANOS_DIAS].sort((a, b) => a.dias - b.dias);
  return ordenados.reduce((prev, curr) =>
    Math.abs(curr.dias - dias) < Math.abs(prev.dias - dias) ? curr : prev,
  ).preco;
}

export function formatarPreco(valor: number) {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function labelDias(dias: number) {
  return dias === 1 ? "1 dia" : `${dias} dias`;
}

export const ORDER_BUMP_QR = {
  id: "qr",
  titulo: "Verificação Digital com QR Code",
  emoji: "🔒",
  preco: 9.99,
  descricao: "QR Code que permite à empresa verificar a autenticidade online. Ideal para RH rigoroso.",
} as const;

export const ORDER_BUMP_PACOTE3 = {
  id: "pacote3",
  titulo: "Pacote 3 Atestados",
  emoji: "📋",
  preco: 39,
  economia: 19,
  descricao: "Compre 3 atestados pelo preço de 2. Os créditos ficam salvos na sua conta para usar quando precisar.",
} as const;

export function calcularTotalPedido(
  dias: number,
  extras: { orderBumpQr: boolean; orderBumpPacote3: boolean },
) {
  let total = precoPorDias(dias || 1);
  if (extras.orderBumpQr) total += ORDER_BUMP_QR.preco;
  if (extras.orderBumpPacote3) total += ORDER_BUMP_PACOTE3.preco;
  return total;
}
