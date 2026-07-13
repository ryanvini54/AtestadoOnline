export const PIX_PAGAMENTO = {
  chave: "b5182bd1-b63c-47c8-b694-1cacd72637a3",
  nome: "Luiz Felipe",
  banco: "Banco Inter",
  whatsapp: "5516981048999",
  whatsappDisplay: "+55 16 98104-8999",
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
    "Segue o comprovante em anexo. Por favor, confirmar o pagamento e enviar o PDF final do atestado.",
  ].join("\n");
}

export function linkWhatsAppComprovante(mensagem: string) {
  return `https://wa.me/${PIX_PAGAMENTO.whatsapp}?text=${encodeURIComponent(mensagem)}`;
}
