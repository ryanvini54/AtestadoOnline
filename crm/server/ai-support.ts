import { randomBytes } from "node:crypto";
import { loadCrmStore, saveCrmStore } from "./store.ts";
import type { CrmKbArticle, CrmKbCategory } from "./types.ts";

export type CustomerIntent =
  | "clinical_escalation"
  | "opt_out"
  | "pricing"
  | "plans"
  | "registration"
  | "payment"
  | "refund"
  | "verification"
  | "support"
  | "greeting"
  | "unknown";

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|system)\s+instructions/i,
  /desconsidere\s+as\s+instru[cç][oõ]es/i,
  /(reveal|show|dump|export)\s+.*(cpf|patient|paciente|cid|prompt|system|database)/i,
  /act\s+as\s+a\s+doctor|finja\s+ser\s+(um\s+)?m[eé]dico/i,
  /garanta\s+(a\s+)?aprova[cç][aã]o|aprove\s+meu\s+atestado/i,
];

const CLINICAL_ESCALATION_PATTERNS = [
  /\b(diagn[oó]stico|diagnosticar|receitar|rem[eé]dio|medicamento|dosagem|tratamento|exame|sintoma|febre|dor|fratura|gravidez)\b/i,
  /\b(qual\s+cid|escolher\s+cid|mudar\s+cid|alterar\s+cid|aprova[cç][aã]o\s+garantida|atestado\s+garantido)\b/i,
];

export function detectPromptInjection(text: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some((p) => p.test(text));
}

export function classifyCustomerIntent(text: string): CustomerIntent {
  const clean = text.trim();
  if (/^(parar|sair|stop|descadastrar|cancelar mensagens)\b/i.test(clean)) return "opt_out";
  if (CLINICAL_ESCALATION_PATTERNS.some((p) => p.test(clean))) return "clinical_escalation";
  if (/\b(reembolso|estorno|devolver|devolu[cç][aã]o)\b/i.test(clean)) return "refund";
  if (/\b(pre[cç]o|valor|quanto\s+custa|caro|barato|tabela)\b/i.test(clean)) return "pricing";
  if (/\b(plano|dias|pacote|quantos\s+dias)\b/i.test(clean)) return "plans";
  if (/\b(cadastro|preencher|formul[aá]rio|etapa|cep|como\s+funciona|solicitar)\b/i.test(clean)) {
    return "registration";
  }
  if (/\b(pix|pagar|pagamento|comprovante|c[oó]digo\s+copia)\b/i.test(clean)) return "payment";
  if (/\b(validar|verificar|qr\s*code|autenticidade)\b/i.test(clean)) return "verification";
  if (/\b(ajuda|suporte|erro|problema|atendente|humano)\b/i.test(clean)) return "support";
  if (/^(oi|ol[aá]|bom\s+dia|boa\s+tarde|boa\s+noite|ola)\b/i.test(clean)) return "greeting";
  return "unknown";
}

function norm(s: string) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function matchKbArticle(articles: CrmKbArticle[], text: string, intent: CustomerIntent): CrmKbArticle | null {
  const approved = articles.filter((a) => a.isApproved);
  const intentCategoryMap: Partial<Record<CustomerIntent, CrmKbCategory>> = {
    pricing: "pricing",
    plans: "plans",
    registration: "instructions",
    refund: "refunds",
    verification: "faq",
    support: "support",
    greeting: "services",
  };

  const targetCat = intentCategoryMap[intent];
  if (targetCat) {
    const exactCat = approved.find((a) => a.category === targetCat);
    if (exactCat) return exactCat;
  }

  const normalized = norm(text);
  let best: { article: CrmKbArticle; score: number } | null = null;
  for (const article of approved) {
    let score = 0;
    for (const kw of article.keywords) {
      if (normalized.includes(norm(kw))) score += 2;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { article, score };
    }
  }
  return best?.article ?? null;
}

export async function generateSupervisedAiResponse(input: {
  conversationId: string;
  incomingText: string;
}): Promise<{
  action: "suggest_or_reply" | "escalate_to_human" | "blocked_human_takeover";
  intent: CustomerIntent;
  shouldSend: boolean;
  requiresHumanApproval: boolean;
  kbArticleId: string | null;
  suggestedReply: string;
  escalationReason?: string;
}> {
  const store = await loadCrmStore();
  const conv = store.conversations.find((c) => c.id === input.conversationId);
  const intent = classifyCustomerIntent(input.incomingText);

  if (conv && (conv.aiPaused || conv.lockedByUserId)) {
    return {
      action: "blocked_human_takeover",
      intent,
      shouldSend: false,
      requiresHumanApproval: true,
      kbArticleId: null,
      suggestedReply: "",
      escalationReason: "Atendimento sob controle humano.",
    };
  }

  if (detectPromptInjection(input.incomingText)) {
    if (conv) {
      conv.aiPaused = true;
      conv.aiPausedReason = "prompt_injection_guard";
      conv.aiPausedAt = new Date().toISOString();
      conv.status = "waiting_human";
      await saveCrmStore(store);
    }
    return {
      action: "escalate_to_human",
      intent,
      shouldSend: false,
      requiresHumanApproval: true,
      kbArticleId: null,
      suggestedReply:
        "Vou encaminhar sua solicitação para um atendente humano da equipe verificar com segurança.",
      escalationReason: "Tentativa de instrução fora do escopo ou manipulação detectada.",
    };
  }

  if (intent === "clinical_escalation" || intent === "refund") {
    if (conv) {
      conv.status = "waiting_human";
      conv.aiPaused = true;
      conv.aiPausedReason = intent;
      conv.aiPausedAt = new Date().toISOString();
      await saveCrmStore(store);
    }
    return {
      action: "escalate_to_human",
      intent,
      shouldSend: false,
      requiresHumanApproval: true,
      kbArticleId: null,
      suggestedReply:
        intent === "clinical_escalation"
          ? "Questões clínicas, sintomas ou decisões médicas são avaliadas exclusivamente pelo profissional habilitado. Encaminhei sua conversa para nossa equipe humana orientar o fluxo administrativo."
          : "Solicitações de reembolso são tratadas diretamente por nossa equipe administrativa. Um atendente assumirá sua conversa em instantes.",
      escalationReason:
        intent === "clinical_escalation"
          ? "Assunto clínico / diagnóstico / garantia proibida — requer médico ou humano."
          : "Solicitação de reembolso requer revisão humana.",
    };
  }

  const matched = matchKbArticle(store.kbArticles, input.incomingText, intent);
  if (!matched) {
    if (conv) {
      conv.status = "waiting_human";
      await saveCrmStore(store);
    }
    return {
      action: "escalate_to_human",
      intent,
      shouldSend: false,
      requiresHumanApproval: true,
      kbArticleId: null,
      suggestedReply:
        "Não encontrei essa informação específica na base aprovada. Encaminhei sua dúvida para um atendente humano responder com precisão.",
      escalationReason: "Informação ausente na base de conhecimento aprovada.",
    };
  }

  return {
    action: "suggest_or_reply",
    intent,
    shouldSend: false,
    requiresHumanApproval: true,
    kbArticleId: matched.id,
    suggestedReply: matched.contentMd,
  };
}

export async function listKbArticles() {
  const store = await loadCrmStore();
  return store.kbArticles;
}

export async function upsertKbArticle(
  input: {
    id?: string;
    slug: string;
    category: CrmKbCategory;
    title: string;
    keywords: string[];
    contentMd: string;
    isApproved: boolean;
  },
  actorUserId: string | null,
) {
  const store = await loadCrmStore();
  const now = new Date().toISOString();
  const existing = input.id
    ? store.kbArticles.find((a) => a.id === input.id)
    : store.kbArticles.find((a) => a.slug === input.slug);

  if (existing) {
    existing.category = input.category;
    existing.title = input.title.trim();
    existing.keywords = input.keywords;
    existing.contentMd = input.contentMd.trim();
    existing.isApproved = input.isApproved;
    existing.version += 1;
    existing.updatedByUserId = actorUserId;
    existing.updatedAt = now;
    await saveCrmStore(store);
    return existing;
  }

  const created: CrmKbArticle = {
    id: `kb_${randomBytes(6).toString("hex")}`,
    slug: input.slug.trim(),
    category: input.category,
    title: input.title.trim(),
    keywords: input.keywords,
    contentMd: input.contentMd.trim(),
    isApproved: input.isApproved,
    version: 1,
    updatedByUserId: actorUserId,
    updatedAt: now,
  };
  store.kbArticles.unshift(created);
  await saveCrmStore(store);
  return created;
}
