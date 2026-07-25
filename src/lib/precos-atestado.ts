export type PlanoDias = {
  dias: number;
  preco: number;
  desconto?: boolean;
};

/** 1 dia = R$29, 2 dias = R$42 → +R$13 por dia adicional */
const PRECO_1_DIA = 29;
const PRECO_EXTRA_DIA = 42 - PRECO_1_DIA;

function precoLinear(dias: number) {
  return PRECO_1_DIA + Math.max(0, dias - 1) * PRECO_EXTRA_DIA;
}

export const PLANOS_DIAS: PlanoDias[] = [
  { dias: 1, preco: precoLinear(1) },
  { dias: 2, preco: precoLinear(2), desconto: true },
  { dias: 3, preco: precoLinear(3) },
  { dias: 4, preco: precoLinear(4) },
  { dias: 5, preco: precoLinear(5) },
  { dias: 6, preco: precoLinear(6) },
  { dias: 7, preco: precoLinear(7), desconto: true },
  { dias: 10, preco: precoLinear(10), desconto: true },
  { dias: 15, preco: precoLinear(15), desconto: true },
];

export function precoPorDias(dias: number) {
  const d = Math.max(1, Math.floor(dias || 1));
  const plano = PLANOS_DIAS.find((p) => p.dias === d);
  if (plano) return plano.preco;
  return precoLinear(d);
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
