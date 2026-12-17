import { randomBytes, scryptSync } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getRedis } from "../../src/lib/redis.ts";
import type {
  CrmKbArticle,
  CrmPermission,
  CrmPermissionCode,
  CrmPipelineStage,
  CrmRole,
  CrmStoreShape,
  CrmTeam,
  CrmTemplate,
  CrmUser,
} from "./types.ts";

const CRM_REDIS_KEY = "meuatestado:crm-store-v1";

export const ROLE_PERMISSIONS_MAP: Record<CrmRole, CrmPermissionCode[]> = {
  super_admin: [
    "dashboard.read",
    "leads.read",
    "leads.write",
    "leads.assign",
    "pipeline.move",
    "inbox.read",
    "inbox.reply",
    "inbox.takeover",
    "kb.read",
    "kb.manage",
    "ai.suggest",
    "automations.read",
    "automations.manage",
    "templates.read",
    "templates.manage",
    "users.manage",
    "audit.read",
  ],
  manager: [
    "dashboard.read",
    "leads.read",
    "leads.write",
    "leads.assign",
    "pipeline.move",
    "inbox.read",
    "inbox.reply",
    "inbox.takeover",
    "kb.read",
    "kb.manage",
    "ai.suggest",
    "automations.read",
    "automations.manage",
    "templates.read",
    "templates.manage",
    "audit.read",
  ],
  sales_agent: [
    "dashboard.read",
    "leads.read",
    "leads.write",
    "pipeline.move",
    "inbox.read",
    "inbox.reply",
    "inbox.takeover",
    "kb.read",
    "ai.suggest",
    "automations.read",
    "templates.read",
  ],
  support_agent: [
    "dashboard.read",
    "leads.read",
    "inbox.read",
    "inbox.reply",
    "inbox.takeover",
    "kb.read",
    "ai.suggest",
    "templates.read",
  ],
  auditor: [
    "dashboard.read",
    "leads.read",
    "inbox.read",
    "kb.read",
    "automations.read",
    "templates.read",
    "audit.read",
  ],
};

export function hashPasswordScrypt(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

function buildSeedPermissions(): CrmPermission[] {
  const out: CrmPermission[] = [];
  for (const [role, codes] of Object.entries(ROLE_PERMISSIONS_MAP) as Array<
    [CrmRole, CrmPermissionCode[]]
  >) {
    for (const code of codes) {
      out.push({
        id: `perm_${role}_${code}`,
        role,
        code,
        description: `${role} -> ${code}`,
      });
    }
  }
  return out;
}

function buildSeedStages(now: string): CrmPipelineStage[] {
  const specs: Array<[string, string, number, boolean, string | null]> = [
    ["new_lead", "Novo Lead", 1, false, "lead.created"],
    ["first_contact", "Primeiro Contato", 2, false, null],
    ["in_progress", "Em Atendimento", 3, false, "form.started"],
    ["interest_identified", "Interesse Identificado", 4, false, "form.step_completed"],
    ["offer_presented", "Oferta Apresentada", 5, false, "checkout.started"],
    ["awaiting_payment", "Aguardando Pagamento", 6, false, "payment.pending"],
    ["sale_confirmed", "Venda Confirmada", 7, true, "payment.confirmed"],
    ["lost", "Perdido", 8, true, "lead.unsubscribed"],
    ["remarketing", "Remarketing", 9, false, "form.abandoned"],
  ];
  return specs.map(([slug, name, position, isTerminal, autoEventTrigger]) => ({
    id: `stage_${slug}`,
    slug,
    name,
    position,
    isTerminal,
    isActive: true,
    autoEventTrigger,
    createdAt: now,
  }));
}

function buildSeedKbArticles(now: string): CrmKbArticle[] {
  return [
    {
      id: "kb_services",
      slug: "servicos-disponiveis",
      category: "services",
      title: "Como funciona o atendimento no Meu Atestado",
      keywords: ["como funciona", "atendimento", "serviço", "servico", "avaliação", "avaliacao"],
      contentMd:
        "O Meu Atestado organiza seus dados cadastrais e encaminha sua solicitação para avaliação médica individual por profissional com CRM ativo. A emissão de qualquer documento depende exclusivamente da análise clínica e não é garantida.",
      isApproved: true,
      version: 1,
      updatedByUserId: null,
      updatedAt: now,
    },
    {
      id: "kb_pricing",
      slug: "precos-e-valores",
      category: "pricing",
      title: "Valores e formas de pagamento",
      keywords: ["preço", "preco", "valor", "quanto custa", "pix", "pagamento"],
      contentMd:
        "Os valores dependem do período solicitado: 1 dia por R$ 28,90; 2 dias por R$ 38,90; 3 dias por R$ 48,90; dias adicionais por R$ 9,00 cada. O pagamento é processado via Pix oficial com confirmação automática pelo provedor.",
      isApproved: true,
      version: 1,
      updatedByUserId: null,
      updatedAt: now,
    },
    {
      id: "kb_plans",
      slug: "planos-e-periodos",
      category: "plans",
      title: "Escolha de dias e extras opcionais",
      keywords: ["plano", "dias", "pacote", "extra", "qr"],
      contentMd:
        "Você seleciona livremente o período desejado na etapa de escolha de dias. Extras opcionais não vêm pré-selecionados e só são incluídos caso o cliente opte por eles no checkout.",
      isApproved: true,
      version: 1,
      updatedByUserId: null,
      updatedAt: now,
    },
    {
      id: "kb_registration",
      slug: "instrucoes-cadastro",
      category: "instructions",
      title: "Instruções de preenchimento do cadastro",
      keywords: ["cadastro", "como preencher", "etapa", "cep", "formulário", "formulario"],
      contentMd:
        "Acesse www.meuatestado.co/solicitar-atestado e informe o motivo principal, endereço (CEP), dados de identificação, período pretendido e unidade de preferência para gerar sua prévia de conferência antes do pagamento.",
      isApproved: true,
      version: 1,
      updatedByUserId: null,
      updatedAt: now,
    },
    {
      id: "kb_refunds",
      slug: "politica-reembolso",
      category: "refunds",
      title: "Política de reembolso",
      keywords: ["reembolso", "estorno", "cancelamento", "devolução", "devolucao"],
      contentMd:
        "Solicitações de reembolso são avaliadas pela equipe administrativa conforme os termos informados no atendimento. Caso tenha realizado um pagamento e precise solicitar análise de estorno, um atendente humano assumirá seu caso por aqui.",
      isApproved: true,
      version: 1,
      updatedByUserId: null,
      updatedAt: now,
    },
    {
      id: "kb_faq",
      slug: "duvidas-verificacao",
      category: "faq",
      title: "Verificação de autenticidade de documentos",
      keywords: ["validar", "verificar", "qr code", "autenticidade", "código", "codigo"],
      contentMd:
        "Todo documento emitido possui código único e QR Code que apontam para o portal independente de verificação do Meu Atestado (/validar), permitindo confirmar emissão, integridade SHA-256 e status ativo.",
      isApproved: true,
      version: 1,
      updatedByUserId: null,
      updatedAt: now,
    },
    {
      id: "kb_policies",
      slug: "politica-privacidade-lgpd",
      category: "policies",
      title: "Privacidade e LGPD",
      keywords: ["privacidade", "lgpd", "dados", "sigilo", "descadastrar", "parar"],
      contentMd:
        "Seus dados são tratados com minimização e sigilo conforme a LGPD. Você pode revogar o consentimento de comunicações a qualquer momento respondendo PARAR.",
      isApproved: true,
      version: 1,
      updatedByUserId: null,
      updatedAt: now,
    },
    {
      id: "kb_support",
      slug: "suporte-humano",
      category: "support",
      title: "Horário e canal de suporte",
      keywords: ["suporte", "ajuda", "atendente", "humano", "problema", "erro"],
      contentMd:
        "Se você encontrou alguma dificuldade técnica no formulário, no pagamento Pix ou no download do PDF, informe sua dúvida aqui e nossa equipe humana assume o atendimento imediatamente.",
      isApproved: true,
      version: 1,
      updatedByUserId: null,
      updatedAt: now,
    },
  ];
}

function buildSeedTemplates(now: string): CrmTemplate[] {
  return [
    {
      id: "crm_tpl_retomada",
      name: "retomada_atendimento_discreto",
      category: "remarketing",
      channel: "whatsapp_cloud",
      metaTemplateName: "retomada_atendimento_discreto",
      metaLanguage: "pt_BR",
      metaStatus: "approved",
      bodyText:
        "Olá {{primeiro_nome}}, você iniciou um atendimento no Meu Atestado e ainda não concluiu. Se precisar de ajuda administrativa para continuar, responda esta mensagem. Para não receber lembretes, responda PARAR.",
      variables: ["primeiro_nome"],
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "crm_tpl_checkout_pendente",
      name: "lembrete_pagamento_pendente",
      category: "utility",
      channel: "whatsapp_cloud",
      metaTemplateName: "lembrete_pagamento_pendente",
      metaLanguage: "pt_BR",
      metaStatus: "approved",
      bodyText:
        "Olá {{primeiro_nome}}, seu pedido no Meu Atestado está aguardando confirmação do Pix para seguir com a etapa administrativa. Se precisar de suporte, responda por aqui. Responda PARAR para não receber avisos.",
      variables: ["primeiro_nome"],
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function createInitialCrmStore(): CrmStoreShape {
  const now = new Date().toISOString();
  const teams: CrmTeam[] = [
    {
      id: "team_comercial",
      name: "Comercial X1",
      description: "Atendimento de leads e recuperação",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "team_suporte",
      name: "Suporte Operacional",
      description: "Suporte técnico e escalonamentos",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const users: CrmUser[] = [];
  if (process.env.NODE_ENV !== "production") {
    const devPass = process.env.CRM_DEV_PASSWORD?.trim() || "CrmDevAdmin2026!";
    users.push({
      id: "usr_dev_super_admin",
      email: "admin@crm.meuatestado.local",
      name: "Administrador CRM",
      passwordHash: hashPasswordScrypt(devPass),
      role: "super_admin",
      teamId: "team_comercial",
      isActive: true,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  return {
    teams,
    users,
    permissions: buildSeedPermissions(),
    pipelineStages: buildSeedStages(now),
    leads: [],
    leadRequestRefs: [],
    leadEvents: [],
    assignments: [],
    conversations: [],
    messages: [],
    internalNotes: [],
    templates: buildSeedTemplates(now),
    contactPreferences: [],
    suppressionList: [],
    automations: [],
    automationRuns: [],
    integrations: [
      {
        id: "int_core",
        provider: "meuatestado_core",
        status: "active",
        configPublic: { endpoint: "/api/v1/crm/events/ingest" },
        lastHealthcheckAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "int_wa",
        provider: "meta_whatsapp_cloud",
        status: process.env.META_WA_ACCESS_TOKEN ? "active" : "inactive",
        configPublic: { apiVersion: "v21.0", mode: "free_first_direct" },
        lastHealthcheckAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    auditLogs: [],
    kbArticles: buildSeedKbArticles(now),
    revokedSessionHashes: [],
  };
}

const g = globalThis as typeof globalThis & {
  __meuatestadoCrmStore?: CrmStoreShape;
  __meuatestadoCrmFileDisabled?: boolean;
};

function isAutomatedTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT) || process.argv.includes("--test");
}

function isPersistenceDisabled(): boolean {
  return Boolean(g.__meuatestadoCrmFileDisabled) || isAutomatedTestRuntime();
}

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "crm", "data");
  return { dir: base, file: join(base, "store.json") };
}

export function resetCrmStoreForTests(custom?: Partial<CrmStoreShape>): CrmStoreShape {
  const fresh = { ...createInitialCrmStore(), ...custom };
  g.__meuatestadoCrmStore = fresh;
  g.__meuatestadoCrmFileDisabled = true;
  return fresh;
}

function syncStoreSeeds(store: CrmStoreShape): boolean {
  let dirty = false;
  const pricingKb = store.kbArticles.find((a) => a.id === "kb_pricing");
  if (pricingKb && pricingKb.contentMd.includes("1 dia por R$ 19,90")) {
    pricingKb.contentMd =
      "Os valores dependem do período solicitado: 1 dia por R$ 28,90; 2 dias por R$ 38,90; 3 dias por R$ 48,90; dias adicionais por R$ 9,00 cada. O pagamento é processado via Pix oficial com confirmação automática pelo provedor.";
    dirty = true;
  }
  const hasNewStages = store.pipelineStages.some((s) => s.slug === "sale_confirmed");
  if (!hasNewStages) {
    store.pipelineStages = buildSeedStages(new Date().toISOString());
    dirty = true;
  }
  return dirty;
}

export async function loadCrmStore(): Promise<CrmStoreShape> {
  if (g.__meuatestadoCrmStore) return g.__meuatestadoCrmStore;

  if (!isPersistenceDisabled()) {
    const redis = getRedis();
    if (redis) {
      try {
        const remote = await redis.get<CrmStoreShape>(CRM_REDIS_KEY);
        if (remote && Array.isArray(remote.pipelineStages)) {
          if (syncStoreSeeds(remote)) await saveCrmStore(remote);
          else g.__meuatestadoCrmStore = remote;
          return remote;
        }
      } catch (err) {
        console.error("[crm-store] falha ao ler Redis", err);
      }
    }

    try {
      const { file } = storePath();
      const raw = await readFile(file, "utf8");
      const parsed = JSON.parse(raw) as CrmStoreShape;
      if (Array.isArray(parsed?.pipelineStages)) {
        if (syncStoreSeeds(parsed)) await saveCrmStore(parsed);
        else g.__meuatestadoCrmStore = parsed;
        return parsed;
      }
    } catch {
      /* inicializa seed */
    }
  }

  const initial = createInitialCrmStore();
  g.__meuatestadoCrmStore = initial;
  return initial;
}

export async function saveCrmStore(store: CrmStoreShape): Promise<void> {
  if (store.auditLogs.length > 2000) store.auditLogs.length = 2000;
  if (store.leadEvents.length > 5000) store.leadEvents.length = 5000;
  if (store.revokedSessionHashes.length > 1000) store.revokedSessionHashes.length = 1000;

  g.__meuatestadoCrmStore = store;
  if (isPersistenceDisabled()) return;

  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(CRM_REDIS_KEY, store);
      return;
    } catch (err) {
      console.error("[crm-store] falha ao gravar Redis", err);
    }
  }

  try {
    const { dir, file } = storePath();
    await mkdir(dir, { recursive: true });
    await writeFile(file, JSON.stringify(store), "utf8");
  } catch {
    /* ignore disk write failure */
  }
}
