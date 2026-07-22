export const PIX_PAGAMENTO = {
  /** Mantido só como fallback legado — o Pix dinâmico vem do gateway */
  chave: "b5182bd1-b63c-47c8-b694-1cacd72637a3",
  nome: "Dra. Julia Strovit",
  banco: "Banco Inter",
  whatsapp: "5531973397142",
  whatsappDisplay: "(31) 97339-7142",
} as const;

export function montarMensagemWhatsAppComprovante(params: {
  nome: string;
  valor: string;
  doenca: string;
  dias: string;
}) {
  return [
    "Olá! Acabei de realizar o pagamento do atestado.",
    "",
    `Nome: ${params.nome}`,
    `Valor: ${params.valor}`,
    `Motivo: ${params.doenca}`,
    `Período: ${params.dias}`,
    "",
    "Pode me confirmar o pagamento e o PDF final?",
  ].join("\n");
}

export function linkWhatsAppComprovante(mensagem: string) {
  return `https://wa.me/${PIX_PAGAMENTO.whatsapp}?text=${encodeURIComponent(mensagem)}`;
}
