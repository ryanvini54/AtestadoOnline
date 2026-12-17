export const SALES_TEMPLATE_CATEGORIES = [
  { id: "boas_vindas", label: "Boas-vindas" },
  { id: "apresentacao", label: "Apresentação do serviço" },
  { id: "instrucoes_cadastro", label: "Instruções de cadastro" },
  { id: "informacoes_necessarias", label: "Informações necessárias" },
  { id: "precos", label: "Preços dos serviços" },
  { id: "planos", label: "Explicação de planos" },
  { id: "faq", label: "Perguntas frequentes" },
  { id: "objecoes_preco", label: "Objeções de preço" },
  { id: "instrucoes_pagamento", label: "Instruções de pagamento" },
  { id: "suporte", label: "Suporte ao cliente" },
  { id: "followup", label: "Follow-up" },
  { id: "pos_atendimento", label: "Pós-atendimento" },
] as const;

export type SalesTemplateCategoryId = (typeof SALES_TEMPLATE_CATEGORIES)[number]["id"];

export type SalesTemplateVersion = {
  versao: number;
  conteudo: string;
  editadoEm: string;
  editadoPor: string;
};

export type SalesTemplate = {
  id: string;
  categoria: SalesTemplateCategoryId;
  titulo: string;
  conteudo: string;
  variaveis: string[];
  favorito: boolean;
  versaoAtual: number;
  versoes: SalesTemplateVersion[];
  totalUsos: number;
  criadoEm: string;
  atualizadoEm: string;
};

export type SalesTemplateUsage = {
  id: string;
  templateId: string;
  titulo: string;
  categoria: SalesTemplateCategoryId;
  canal: "clipboard" | "whatsapp";
  usadoEm: string;
  usadoPor: string;
};

export function renderizarTemplate(
  conteudo: string,
  variaveis: Record<string, string | undefined>,
): string {
  return conteudo.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_, key: string) => {
    const val = variaveis[key]?.trim();
    return val || `{{${key}}}`;
  });
}
