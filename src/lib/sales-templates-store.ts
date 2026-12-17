import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getRedis, REDIS_KEYS } from "./redis.ts";
import {
  renderizarTemplate,
  SALES_TEMPLATE_CATEGORIES,
  type SalesTemplate,
  type SalesTemplateCategoryId,
  type SalesTemplateUsage,
  type SalesTemplateVersion,
} from "./sales-templates-shared.ts";

export {
  renderizarTemplate,
  SALES_TEMPLATE_CATEGORIES,
  type SalesTemplate,
  type SalesTemplateCategoryId,
  type SalesTemplateUsage,
  type SalesTemplateVersion,
};

type StoreShape = {
  templates: SalesTemplate[];
  historicoUso: SalesTemplateUsage[];
};

const PROHIBITED_CLAIMS: Array<{ regex: RegExp; reason: string }> = [
  {
    regex: /\b(aprova[cç][aã]o\s+garantida|garantimos\s+(a\s+)?aprova[cç][aã]o|100%\s+aprovado)\b/i,
    reason: "Proibido prometer aprovação médica garantida.",
  },
  {
    regex: /\b(emiss[aã]o\s+garantida|garantimos\s+(o\s+|a\s+)?(atestado|emiss[aã]o)|atestado\s+garantido|sai\s+na\s+hora\s+sem\s+avalia[cç][aã]o)\b/i,
    reason: "Proibido prometer emissão garantida ou sem avaliação médica.",
  },
  {
    regex: /\b(diagn[oó]stico\s+garantido|resultado\s+cl[ií]nico\s+garantido|cid\s+garantido)\b/i,
    reason: "Proibido prometer resultado clínico predeterminado.",
  },
];

export function validarComplianceTemplate(
  conteudo: string,
): { ok: true } | { ok: false; motivo: string } {
  const texto = conteudo.trim();
  if (!texto) return { ok: false, motivo: "O conteúdo do template não pode ficar vazio." };
  for (const rule of PROHIBITED_CLAIMS) {
    if (rule.regex.test(texto)) {
      return { ok: false, motivo: rule.reason };
    }
  }
  return { ok: true };
}

export function extrairVariaveisTemplate(conteudo: string): string[] {
  const matches = conteudo.match(/\{\{([a-zA-Z0-9_]+)\}\}/g) || [];
  const names = matches.map((m) => m.slice(2, -2));
  return [...new Set(names)];
}

const SEED_ITEMS: Array<{
  id: string;
  categoria: SalesTemplateCategoryId;
  titulo: string;
  conteudo: string;
  favorito?: boolean;
}> = [
  {
    id: "tpl-boas-vindas",
    categoria: "boas_vindas",
    titulo: "Boas-vindas inicial",
    favorito: true,
    conteudo:
      "Olá, {{primeiro_nome}}! Tudo bem? Aqui é da equipe de atendimento administrativo do Meu Atestado. Como posso ajudar a orientar sua solicitação hoje?",
  },
  {
    id: "tpl-apresentacao",
    categoria: "apresentacao",
    titulo: "Como funciona o atendimento",
    conteudo:
      "O Meu Atestado organiza seus dados e encaminha sua solicitação para avaliação médica individual por profissional habilitado (CRM ativo). O atendimento administrativo auxilia nas etapas, mas a decisão clínica cabe sempre ao médico avaliador.",
  },
  {
    id: "tpl-instrucoes-cadastro",
    categoria: "instrucoes_cadastro",
    titulo: "Passo a passo para solicitar",
    favorito: true,
    conteudo:
      "Para iniciar seu cadastro, acesse {{link_solicitacao}}, preencha o motivo do atendimento, seu endereço, seus dados pessoais e o período desejado para avaliação. Leva poucos minutos e você acompanha tudo pelo navegador.",
  },
  {
    id: "tpl-info-necessarias",
    categoria: "informacoes_necessarias",
    titulo: "Lista de dados necessários",
    conteudo:
      "Para adiantar seu atendimento administrativo, tenha em mãos: nome completo, CPF, data de nascimento, e-mail, telefone/WhatsApp, CEP completo e o período que deseja submeter para avaliação médica.",
  },
  {
    id: "tpl-precos",
    categoria: "precos",
    titulo: "Tabela de valores transparente",
    conteudo:
      "Os valores variam conforme o período solicitado na avaliação: 1 dia por R$ 28,90; 2 dias por R$ 38,90; 3 dias por R$ 48,90; e dias adicionais por R$ 9,00 cada. O valor exato para {{dias}} é {{valor}}.",
  },
  {
    id: "tpl-planos",
    categoria: "planos",
    titulo: "Explicação de períodos e extras",
    conteudo:
      "Você escolhe exatamente quantos dias precisa submeter à avaliação (de 1 a 15 dias ou período personalizado). Opcionais extras nunca vêm marcados por padrão e só entram no total se você selecionar.",
  },
  {
    id: "tpl-faq",
    categoria: "faq",
    titulo: "Dúvidas frequentes (avaliação e reembolso)",
    conteudo:
      "Importante: a avaliação é individual e não há emissão garantida sem critério clínico. Caso o atendimento não resulte em documento aceito ou aprovado na avaliação, você conta com suporte e política de reembolso conforme os termos.",
  },
  {
    id: "tpl-objecao-preco",
    categoria: "objecoes_preco",
    titulo: "Esclarecimento sobre custo-benefício",
    conteudo:
      "Entendo sua dúvida sobre o valor de {{valor}}, {{primeiro_nome}}. Esse valor cobre toda a triagem administrativa, a avaliação clínica individual online e o suporte pelo WhatsApp {{whatsapp_suporte}}, sem deslocamento ou fila presencial.",
  },
  {
    id: "tpl-pagamento",
    categoria: "instrucoes_pagamento",
    titulo: "Envio de link Pix seguro",
    favorito: true,
    conteudo:
      "Olá, {{primeiro_nome}}! Segue o link seguro para pagamento via Pix referente à sua solicitação ({{dias}} · {{valor}}):\n{{link_pagamento}}\nAssim que o provedor confirmar o Pix, nosso sistema identifica automaticamente.",
  },
  {
    id: "tpl-suporte",
    categoria: "suporte",
    titulo: "Atendimento de suporte técnico",
    conteudo:
      "Olá, {{primeiro_nome}}! Recebemos seu chamado de suporte. Pode me informar em qual etapa do formulário ou verificação você teve dificuldade para que nossa equipe verifique agora?",
  },
  {
    id: "tpl-followup",
    categoria: "followup",
    titulo: "Retomada discreta de solicitação",
    conteudo:
      "Olá, {{primeiro_nome}}! Notamos que você iniciou um cadastro no Meu Atestado e não concluiu. Se precisar de ajuda para finalizar ou tirar dúvidas administrativas, é só responder aqui ou continuar em {{link_solicitacao}}.",
  },
  {
    id: "tpl-pos-atendimento",
    categoria: "pos_atendimento",
    titulo: "Pós-atendimento e verificação",
    conteudo:
      "Olá, {{primeiro_nome}}! Caso precise conferir a autenticidade ou status de um documento emitido pela plataforma, basta acessar nosso portal independente de verificação com o código ou QR Code do documento.",
  },
];

const g = globalThis as typeof globalThis & {
  __meuatestadoSalesTemplates?: StoreShape;
};

const MAX_USAGE_HISTORY = 300;

function seedStore(): StoreShape {
  const now = new Date().toISOString();
  return {
    templates: SEED_ITEMS.map((item) => ({
      id: item.id,
      categoria: item.categoria,
      titulo: item.titulo,
      conteudo: item.conteudo,
      variaveis: extrairVariaveisTemplate(item.conteudo),
      favorito: Boolean(item.favorito),
      versaoAtual: 1,
      versoes: [
        {
          versao: 1,
          conteudo: item.conteudo,
          editadoEm: now,
          editadoPor: "sistema",
        },
      ],
      totalUsos: 0,
      criadoEm: now,
      atualizadoEm: now,
    })),
    historicoUso: [],
  };
}

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "sales-templates");
  return { dir: base, file: join(base, "store.json") };
}

async function loadDisk(): Promise<StoreShape | null> {
  try {
    const { file } = storePath();
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as StoreShape;
    if (!Array.isArray(parsed?.templates) || !Array.isArray(parsed?.historicoUso)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function saveDisk(store: StoreShape) {
  try {
    const { dir, file } = storePath();
    await mkdir(dir, { recursive: true });
    await writeFile(file, JSON.stringify(store), "utf8");
  } catch {
    /* ignore */
  }
}

function syncUpdatedPricingTemplate(store: StoreShape): boolean {
  const tpl = store.templates.find((t) => t.id === "tpl-precos");
  if (!tpl) return false;
  if (tpl.conteudo.includes("1 dia por R$ 19,90")) {
    tpl.conteudo =
      "Os valores variam conforme o período solicitado na avaliação: 1 dia por R$ 28,90; 2 dias por R$ 38,90; 3 dias por R$ 48,90; e dias adicionais por R$ 9,00 cada. O valor exato para {{dias}} é {{valor}}.";
    return true;
  }
  return false;
}

async function hydrate(): Promise<StoreShape> {
  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<StoreShape>(REDIS_KEYS.salesTemplates);
      if (remote && Array.isArray(remote.templates) && remote.templates.length > 0) {
        if (syncUpdatedPricingTemplate(remote)) await persist(remote);
        else g.__meuatestadoSalesTemplates = remote;
        return remote;
      }
    } catch (err) {
      console.error("[sales-templates-store] falha ao ler Redis", err);
    }
  }

  if (g.__meuatestadoSalesTemplates && g.__meuatestadoSalesTemplates.templates.length > 0) {
    return g.__meuatestadoSalesTemplates;
  }

  const disk = await loadDisk();
  if (disk && disk.templates.length > 0) {
    if (syncUpdatedPricingTemplate(disk)) await persist(disk);
    else g.__meuatestadoSalesTemplates = disk;
    return disk;
  }

  const seeded = seedStore();
  await persist(seeded);
  return seeded;
}

async function persist(store: StoreShape) {
  if (store.historicoUso.length > MAX_USAGE_HISTORY) {
    store.historicoUso.length = MAX_USAGE_HISTORY;
  }
  g.__meuatestadoSalesTemplates = store;
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.salesTemplates, store);
      return;
    } catch (err) {
      console.error("[sales-templates-store] falha ao gravar Redis", err);
    }
  }
  await saveDisk(store);
}

function norm(v: string) {
  return v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export async function listarSalesTemplates(filtro?: {
  busca?: string;
  categoria?: string;
  somenteFavoritos?: boolean;
}) {
  const store = await hydrate();
  const q = norm(filtro?.busca || "");
  const cat = (filtro?.categoria || "").trim();
  const onlyFav = Boolean(filtro?.somenteFavoritos);

  const templates = store.templates.filter((t) => {
    if (onlyFav && !t.favorito) return false;
    if (cat && cat !== "todas" && t.categoria !== cat) return false;
    if (!q) return true;
    return norm(t.titulo).includes(q) || norm(t.conteudo).includes(q);
  });

  return {
    templates,
    historicoUso: store.historicoUso.slice(0, 40),
  };
}

export async function criarSalesTemplate(
  input: {
    categoria: SalesTemplateCategoryId;
    titulo: string;
    conteudo: string;
    favorito?: boolean;
  },
  ator = "admin",
): Promise<{ success: true; template: SalesTemplate } | { success: false; message: string }> {
  const compliance = validarComplianceTemplate(input.conteudo);
  if (!compliance.ok) {
    return { success: false, message: compliance.motivo };
  }

  const store = await hydrate();
  const now = new Date().toISOString();
  const template: SalesTemplate = {
    id: `tpl-${randomBytes(6).toString("hex")}`,
    categoria: input.categoria,
    titulo: input.titulo.trim(),
    conteudo: input.conteudo.trim(),
    variaveis: extrairVariaveisTemplate(input.conteudo),
    favorito: Boolean(input.favorito),
    versaoAtual: 1,
    versoes: [
      {
        versao: 1,
        conteudo: input.conteudo.trim(),
        editadoEm: now,
        editadoPor: ator,
      },
    ],
    totalUsos: 0,
    criadoEm: now,
    atualizadoEm: now,
  };

  store.templates.unshift(template);
  await persist(store);
  return { success: true, template };
}

export async function atualizarSalesTemplate(
  id: string,
  patch: {
    categoria?: SalesTemplateCategoryId;
    titulo?: string;
    conteudo?: string;
  },
  ator = "admin",
): Promise<{ success: true; template: SalesTemplate } | { success: false; message: string }> {
  const store = await hydrate();
  const idx = store.templates.findIndex((t) => t.id === id);
  if (idx < 0) return { success: false, message: "Template não encontrado." };

  const prev = store.templates[idx]!;
  const novoConteudo = patch.conteudo !== undefined ? patch.conteudo.trim() : prev.conteudo;
  const compliance = validarComplianceTemplate(novoConteudo);
  if (!compliance.ok) {
    return { success: false, message: compliance.motivo };
  }

  const now = new Date().toISOString();
  const contentChanged = novoConteudo !== prev.conteudo;
  const nextVersion = contentChanged ? prev.versaoAtual + 1 : prev.versaoAtual;
  const nextVersions = contentChanged
    ? [
        {
          versao: nextVersion,
          conteudo: novoConteudo,
          editadoEm: now,
          editadoPor: ator,
        },
        ...prev.versoes,
      ]
    : prev.versoes;

  const updated: SalesTemplate = {
    ...prev,
    categoria: patch.categoria ?? prev.categoria,
    titulo: patch.titulo !== undefined ? patch.titulo.trim() : prev.titulo,
    conteudo: novoConteudo,
    variaveis: extrairVariaveisTemplate(novoConteudo),
    versaoAtual: nextVersion,
    versoes: nextVersions,
    atualizadoEm: now,
  };

  store.templates[idx] = updated;
  await persist(store);
  return { success: true, template: updated };
}

export async function alternarFavoritoSalesTemplate(
  id: string,
  favorito: boolean,
): Promise<{ success: true; template: SalesTemplate } | { success: false; message: string }> {
  const store = await hydrate();
  const idx = store.templates.findIndex((t) => t.id === id);
  if (idx < 0) return { success: false, message: "Template não encontrado." };
  const updated: SalesTemplate = {
    ...store.templates[idx]!,
    favorito,
    atualizadoEm: new Date().toISOString(),
  };
  store.templates[idx] = updated;
  await persist(store);
  return { success: true, template: updated };
}

export async function registrarUsoSalesTemplate(
  id: string,
  canal: "clipboard" | "whatsapp" = "clipboard",
  ator = "admin",
): Promise<{ success: true; usage: SalesTemplateUsage } | { success: false; message: string }> {
  const store = await hydrate();
  const idx = store.templates.findIndex((t) => t.id === id);
  if (idx < 0) return { success: false, message: "Template não encontrado." };

  const tpl = store.templates[idx]!;
  const now = new Date().toISOString();
  store.templates[idx] = {
    ...tpl,
    totalUsos: tpl.totalUsos + 1,
    atualizadoEm: now,
  };

  const usage: SalesTemplateUsage = {
    id: randomBytes(8).toString("hex"),
    templateId: tpl.id,
    titulo: tpl.titulo,
    categoria: tpl.categoria,
    canal,
    usadoEm: now,
    usadoPor: ator,
  };
  store.historicoUso.unshift(usage);
  await persist(store);
  return { success: true, usage };
}
