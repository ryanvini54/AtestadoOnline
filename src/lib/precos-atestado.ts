export type PlanoDias = {
  dias: number;
  preco: number;
};

const PRECO_1_DIA = 28.9;
const PRECO_DIA_2_E_3 = 10;
const PRECO_EXTRA_DIA = 9;

function precoLinear(dias: number) {
  const diasAdicionais = Math.max(0, dias - 1);
  const primeirosAdicionais = Math.min(diasAdicionais, 2);
  const adicionaisRestantes = Math.max(0, diasAdicionais - 2);
  return (
    Math.round(
      (PRECO_1_DIA + primeirosAdicionais * PRECO_DIA_2_E_3 + adicionaisRestantes * PRECO_EXTRA_DIA) *
        100,
    ) / 100
  );
}

export const PLANOS_DIAS: PlanoDias[] = [
  { dias: 1, preco: precoLinear(1) },
  { dias: 2, preco: precoLinear(2) },
  { dias: 3, preco: precoLinear(3) },
  { dias: 4, preco: precoLinear(4) },
  { dias: 5, preco: precoLinear(5) },
  { dias: 6, preco: precoLinear(6) },
  { dias: 7, preco: precoLinear(7) },
  { dias: 10, preco: precoLinear(10) },
  { dias: 15, preco: precoLinear(15) },
];

export const PLANO_MELHOR_CUSTO_DIA = PLANOS_DIAS.reduce((melhor, plano) =>
  plano.preco / plano.dias < melhor.preco / melhor.dias ? plano : melhor,
);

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
  titulo: "Verificação digital por QR Code",
  preco: 9.99,
  descricao:
    "Compartilhe o código para que a empresa consulte a autenticidade do documento online.",
} as const;

export const ORDER_BUMP_PACOTE3 = {
  id: "pacote3",
  titulo: "Pacote com 3 avaliações",
  preco: 39,
  economia: 19,
  descricao:
    "Três solicitações para usar em outros momentos. Cada atendimento é avaliado individualmente; a emissão não é garantida.",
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
