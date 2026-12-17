# Roadmap de Implementação — Meu Atestado 2.0

**Versão:** 1.0 (Pós-Auditoria Fase 0)  
**Data:** 17/12/2026  
**Referência:** [PROJECT_AUDIT.md](file:///C:/Users/User/.gemini/antigravity/scratch/AtestadoOnline/docs/PROJECT_AUDIT.md)  

---

## 1. Princípios Arquiteturais e Regras Inegociáveis

1. **Preservação Visual Absoluta (Regra 1.1):** O site público (`www.meuatestado.co` / `/solicitar-atestado`) não pode sofrer alterações de logo, cores, tipografia, layout ou aparência do formulário.
2. **CRM Independente (Regra 1.2):** O CRM (`crm.meuatestado.co`) terá aplicação frontend/backend própria, identidade visual independente, navegação, autenticação, RBAC e integração com o Meu Atestado via API documentada e webhooks autenticados.
3. **Banco Relacional + Redis (Regra 1.3 e Seção 10):** Introduzir **PostgreSQL** (ex.: Neon Postgres via Vercel Marketplace) com migrations versionadas e reversíveis para entidades relacionais do núcleo e do CRM, mantendo **Upstash Redis** para locks distribuídos, rate limiting e cache efêmero. O Meu Atestado permanece *source of truth* para solicitações médicas, documentos e pagamentos; o CRM permanece *source of truth* para leads comerciais, pipeline, conversas e automações.
4. **Segurança & LGPD desde a Base (Seção 11):** Separação estrita entre dados clínicos (`cid`, `doenca`, prontuário) e dados de marketing/CRM; consentimento explícito antes de pixels; remoção de alegações falsas de ICP-Brasil.
5. **Execução Sequencial (Seção 14):** Nenhuma fase deve ser iniciada antes da conclusão e aprovação da anterior.

---

## 2. Visão Geral das Fases (0 a 13)

| Fase | Nome | Objetivo Principal | Entregáveis-Chave |
| :--- | :--- | :--- | :--- |
| **0** | Auditoria do Repositório e Produção | Mapear código, dados, integrações, riscos e dependências | `docs/PROJECT_AUDIT.md`, `docs/IMPLEMENTATION_ROADMAP.md` |
| **1** | Documentação da Arquitetura Alvo | Especificar arquitetura, schema SQL, APIs, eventos, LGPD e testes antes de codar | `SYSTEM_ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `API_DOCUMENTATION.md`, `EVENT_CATALOG.md`, `LGPD_COMPLIANCE.md`, `TEST_PLAN.md`, `DEPLOYMENT_GUIDE.md` |
| **2** | Correções de Conversão, Segurança e Base Técnica | Corrigir falhas confirmadas sem redesign público; provisionar Postgres + base de eventos | Fix `Meta Pixel` LGPD, persistência de `pixOrderId`, vínculo `orderId ↔ solicitacaoId`, remoção de delay artificial/ruído, rotação de `.env` histórico, remoção de código morto SigiloPay |
| **3** | Melhorias Admin e Gestão CID | Estender `/MfcgzQhVNZkBWLL` e estruturar base oficial CID-10 | Dashboard operacional ampliado (sem exposição clínica desnecessária), catálogo CID-10 versionado com busca/categorias/auditoria, RBAC inicial |
| **4** | Verificação Independente de Documentos & QR | Estudar UX de referência via browser/REA e construir portal autêntico e seguro | Estudo funcional de `cfm-prescricao-medica.vercel.app`, `VERIFICATION_SECURITY.md`, tokens alta entropia, estados (`valid`, `revoked`, `expired`, `not_found`, `invalid`, `unavailable`), rate limit, remoção de texto falso ICP-Brasil |
| **5** | Gerador de Mensagens X1 (`Sales Communication Center`) | Módulo administrativo de comunicação comercial estruturada | `Sales Communication Center` no admin com 12 categorias, variáveis dinâmicas, preview ao vivo, cópia, versionamento, favoritos e histórico |
| **6** | Fundação do CRM Independente | Criar aplicação separada `crm.meuatestado.co` | App CRM próprio, design system próprio, login/RBAC próprio, dashboard inicial com dados reais, API/webhooks integrados ao Meu Atestado, `CRM_SPECIFICATION.md` |
| **7** | Gestão de Leads e Pipeline | Operação comercial completa sem dados clínicos sensíveis | Deduplicação de leads, 9 estágios configuráveis, histórico auditável, atribuição de atendentes, referências protegidas às solicitações |
| **8** | Avaliação e Integração WhatsApp (Free-First) | Integrar WhatsApp oficial com menor custo possível | Relatório de custos (`WHATSAPP_INTEGRATION.md`), Meta WhatsApp Cloud API direta, webhooks HMAC idempotentes, inbox completo com takeover humano |
| **9** | Suporte Híbrido com IA | Assistente de IA sob supervisão humana estrita | Base de conhecimento editável, classificação de intenção, sugestão de resposta, handoff/pausa automática quando humano assume, guardrails anti-diagnóstico |
| **10** | Motor de Automação Baseado em Eventos | Ingestão confiável de eventos e executor de regras | Ingestão dos 17+ eventos do catálogo, detecção de abandono com janelas configuráveis, builder de fluxos, travas de frequência e opt-out |
| **11** | Workflows de Remarketing | Recuperação automatizada com LGPD e atribuição real | Templates discretos aprovados (sem CID/doença), opt-out, analytics de recuperação e atribuição documentada |
| **12** | Analytics, Segurança Final e Integração Completa | Hardening ponta a ponta e observabilidade | Testes de penetração/segurança automatizados, auditoria LGPD (exportação/exclusão), logging estruturado, métricas finais |
| **13** | Staging, Regressão e Release Controlado | Validar em 3 ambientes e liberar com feature flags | `CHANGELOG.md`, `DEPLOYMENT_GUIDE.md` validado, suite completa de regressão, rollout gradual em produção |

---

## 3. Detalhamento por Fase, Critérios de Aceitação e Testes

### Fase 0 — Auditoria do Repositório e Produção *(Concluída neste entregável)*
- **Escopo:** Inspeção estática do repositório, variáveis/domínios Vercel, armazenamento Redis, fluxos de pagamento, PDF, validação e segurança.
- **Critério de aceitação:** `docs/PROJECT_AUDIT.md` e `docs/IMPLEMENTATION_ROADMAP.md` criados sem qualquer alteração no código de produção; linha de base `npm run test:security` e `npx tsc --noEmit` verde.

### Fase 1 — Documentação da Arquitetura e Contratos
- **Entregáveis (`docs/`):**
  - `SYSTEM_ARCHITECTURE.md` (monólito modular + CRM independente + barreiras de dados clínicos vs. marketing)
  - `DATABASE_SCHEMA.md` (tabelas existentes migradas + entidades `crm_*` + FKs + índices + migrations reversíveis)
  - `API_DOCUMENTATION.md` (endpoints de integração Meu Atestado ↔ CRM + webhooks assinados)
  - `EVENT_CATALOG.md` (contrato dos eventos `lead.created` até `lead.unsubscribed` sem dados clínicos)
  - `LGPD_COMPLIANCE.md` (bases legais, minimização, retenção, exportação/exclusão)
  - `TEST_PLAN.md` e `DEPLOYMENT_GUIDE.md` (Dev / Staging / Production + feature flags)
- **Critério de aceitação:** Todos os contratos revisados e aprovados antes de alterar o banco ou criar rotas de produção.

### Fase 2 — Correções Confirmadas de Conversão, Segurança e Base Técnica (Sem Redesign Visual)
- **Ações técnicas (sem alterar layout/CSS público):**
  - Condicionar o Meta Pixel em `__root.tsx` e `trackMetaEvent` ao consentimento explícito LGPD e bloquear disparo em `/validar/*` e `/MfcgzQhVNZkBWLL*`.
  - Persistir `pixOrderId` no estado local do funil para sobreviver a refresh de página nas etapas 9 e 10.
  - Vincular explicitamente `PagamentoRegistro.solicitacaoId` ao registro em `SolicitacaoAdmin` (eliminando dependência exclusiva de `marcarPagoPorCpf`).
  - Corrigir `convite-store.ts` para não executar `redis.del` antes de `redis.hset`.
  - Avaliar e corrigir `MIN_EMIT_DURATION_MS` (5,4s artificiais), reconciliar comportamento real dos order bumps (`ORDER_BUMP_QR` / `ORDER_BUMP_PACOTE3`) e substituir fallback inglês de `error-page.ts` + singleton de `error-capture.ts`.
  - Remover código morto do SigiloPay e corrigir fallbacks `meuatestado.xyz` → `www.meuatestado.co` (após checar env vars).
  - Provisionar PostgreSQL e implementar camada de abstração + migrations iniciais com compatibilidade retroativa ao Redis.
- **Testes exigidos:** Regressão do funil, cálculo de preços, vínculo pagamento→solicitação, consentimento Meta Pixel, webhook Cyberhub e zero regressão visual no site público.

### Fase 3 — Melhorias Administrativas e Gestão de CID
- **Ações:**
  - Estender dashboard admin com totais reais (pendentes, concluídos, cancelados, status de pagamento/documento, atividade de leads, eventos recentes, alertas operacionais) evitando exposição desnecessária de dados médicos nas telas de visão geral.
  - Estruturar módulo de classificação **CID-10** com importação de fonte oficial autorizada (ex.: DATASUS/OMS CID-10), mantendo fonte, versão e data de atualização, busca por código/descrição, categorias/subcategorias, status ativo/inativo, permissões admin e histórico de alterações.
  - Proibir uso de CID como critério de segmentação de marketing.
  - Implementar suporte a acesso via `painel.meuatestado.co` (se desejado pelo usuário) e RBAC inicial para equipe.
- **Testes exigidos:** Permissões administrativas, busca/filtro CID, histórico de alterações e integridade dos PDFs gerados.

### Fase 4 — Arquitetura Independente de Verificação de Documentos & QR
- **Pesquisa prévia obrigatória:** Usar inspeção de browser e a ferramenta **REA** (`C:\Users\User\.gemini\antigravity\scratch\rea`) sobre `https://cfm-prescricao-medica.vercel.app/` para documentar padrões de UX/interação (input de código, botão de busca, leitura via QR, preview, estados de erro, responsividade, loading). **Proibido** copiar marca, identidade ou alegações institucionais do CFM.
- **Implementação:**
  - Remover imediatamente a alegação falsa de ICP-Brasil em `/validar/$token` (`VERIFICATION_SECURITY.md`).
  - Criar portal independente com identidade própria **Meu Atestado** (consulta manual por código/token + acesso via QR Code).
  - Tokens criptográficos de alta entropia (mínimo 128–256 bits) + compatibilidade retroativa segura para tokens legados já emitidos.
  - Estados distintos no backend e na UI: `valid`, `revoked`, `expired`, `not_found`, `invalid`, `verification_unavailable`.
  - Distinguir explicitamente: existência do documento, emissor registrado, integridade do documento, validade da assinatura digital (quando aplicável com provedor legalmente reconhecido) e status ativo/revogado.
  - Proteções: rate limiting por IP/token, prevenção de enumeração/força bruta, auditoria de consultas e minimização/mascaramento de dados pessoais/clínicos em URLs públicas e na tela pública.
- **Testes exigidos:** Todos os cenários da Seção 12 (documento válido, token inválido, revogado, expirado, acesso não autorizado, payload adulterado, assinatura inválida, consulta via QR, proteção contra enumeração).

### Fase 5 — Gerador de Mensagens X1 (`Sales Communication Center`)
- **Ações:**
  - Criar módulo no admin com as 12 categorias sugeridas (boas-vindas, apresentação, instruções de cadastro, informações necessárias, preços, planos, FAQ, objeções de preço, instruções de pagamento, suporte, follow-up, pós-atendimento).
  - Suporte a variáveis dinâmicas, preview ao vivo, cópia com 1 clique, edição, versionamento, busca, favoritos e histórico de uso.
  - Regras de compliance nos templates: proibido prometer aprovação médica ou emissão garantida; distinguir atendimento administrativo de avaliação médica.
- **Testes exigidos:** Renderização de variáveis, versionamento, busca/favoritos, registro de histórico e validação contra claims proibidos.

### Fase 6 — Fundação do CRM Independente (`crm.meuatestado.co`)
- **Ações:**
  - Criar aplicação CRM separada com visual e navegação próprios, tela de login própria, RBAC (`crm_users`, `crm_teams`, `crm_permissions`), auditoria (`crm_audit_logs`) e dashboard operacional calculado 100% sobre registros reais do Postgres.
  - Implementar API de integração autenticada + webhooks assinados entre Meu Atestado e CRM.
  - Documentar em `docs/CRM_SPECIFICATION.md`.
- **Critério de aceitação:** CRM rodando de forma isolada em ambiente de desenvolvimento/staging sem impactar `www.meuatestado.co`.

### Fase 7 — Gestão de Leads e Pipeline
- **Ações:**
  - Implementar `crm_leads`, deduplicação, `crm_pipeline_stages` (9 estágios configuráveis), `crm_lead_events`, `crm_assignments` e `crm_contact_preferences`.
  - Manter dados clínicos fora do CRM (apenas referência protegida ao ID da solicitação).
  - Movimentação manual autorizada + transições automáticas a partir de eventos verificados do sistema.
- **Testes exigidos:** Criação/deduplicação de leads, transições de pipeline, atribuição de atendentes, enforcement de permissões e isolamento de dados clínicos.

### Fase 8 — Avaliação e Integração WhatsApp (Estratégia Free-First)
- **Ações:**
  - Avaliar **Meta WhatsApp Cloud API direta** vs. integrações oficiais vs. WhatsApp Business App click-to-chat; produzir relatório transparente de custos em `docs/WHATSAPP_INTEGRATION.md` (custos mensais, tarifas Meta por categoria de conversa/template, franquias gratuitas, hospedagem).
  - **Proibido** usar automação não-oficial de WhatsApp Web, scraping de QR ou bibliotecas de imitação de sessão.
  - Implementar webhooks autenticados (validação de assinatura `X-Hub-Signature-256`, idempotência, anti-duplicação, retries, logs) e Inbox no CRM (`crm_conversations`, `crm_messages`, `crm_internal_notes`, atribuição, notas internas, status de entrega, takeover humano).
- **Testes exigidos:** Autenticação de webhook, recebimento/envio, idempotência em eventos duplicados, falhas de entrega, retry e takeover humano.

### Fase 9 — Suporte Híbrido com IA
- **Ações:**
  - Base de conhecimento editável por administradores (serviços, preços, planos, políticas, FAQ, instruções de cadastro, reembolso, suporte).
  - Agente de IA supervisionado: identifica intenção, classifica conversa, responde **somente** com base no conhecimento aprovado, sugere respostas a atendentes e escala quando não sabe.
  - Controles operacionais: escalonamento automático, takeover manual, bloqueio/pausa imediata da IA quando humano assume.
  - Guardrails rígidos: IA nunca diagnostica, nunca recomenda tratamento, nunca garante emissão/aprovação, nunca altera dados clínicos e nunca acessa prontuário irrestritamente.
- **Testes exigidos:** Prompt injection, recusa fora da base de conhecimento, pausa da IA após takeover humano e bloqueio de acesso a dados clínicos.

### Fase 10 — Motor de Automação Baseado em Eventos
- **Ações:**
  - Implementar barramento/ingestão persistente e idempotente para o catálogo completo (`lead.created`, `lead.consent.updated`, `form.started`, `form.step_completed`, `form.abandoned`, `checkout.started`, `payment.pending`, `payment.confirmed`, `request.completed`, `conversation.received`, `conversation.assigned`, `message.sent`, `message.delivered`, `message.failed`, `lead.converted`, `lead.unsubscribed`).
  - Detecção de abandono com janelas configuráveis e revalidação do estado atual antes de disparar qualquer ação.
  - Construtor de automações (`crm_automations`, `crm_automation_runs`) com gatilhos, condições, esperas, ações, exclusões, limites de frequência e condições de parada.

### Fase 11 — Workflows de Remarketing
- **Ações:**
  - Templates de remarketing discretos, verdadeiros, sem menção a diagnósticos/CID ou exposição do pedido médico, respeitando `crm_contact_preferences` e `crm_suppression_list` (opt-out obrigatório).
  - Dashboard de analytics de recuperação com atribuição documentada (não contabilizar lead como recuperado apenas pelo envio de mensagem).
- **Testes exigidos:** Abandono de formulário, exclusão de formulário concluído, exclusão de pagamento confirmado, ausência de permissão, opt-out, anti-duplicidade e limite de frequência.

### Fase 12 — Analytics, Segurança Final e Integração Completa
- **Ações:**
  - Consolidar `LGPD_COMPLIANCE.md` com fluxos de exportação e exclusão/anonimização de dados, políticas de retenção, incident logging e revisão de acessos.
  - Executar bateria completa de testes de segurança (autenticação, autorização, XSS, CSRF, validação de input, SQLi parametrizado, rate limit, exposição de segredos e controle de dados sensíveis).

### Fase 13 — Staging, Regressão e Liberação Controlada
- **Ações:**
  - Configurar pipeline com 3 ambientes separados (`Development`, `Staging`, `Production`), credenciais isoladas por ambiente, feature flags para ativação gradual, backups, health checks e plano de rollback.
  - Atualizar `docs/CHANGELOG.md` e `docs/DEPLOYMENT_GUIDE.md`.
  - Executar regressão completa em Staging antes de qualquer liberação de tráfego em Produção.

---

## 4. Dependências Externas e Decisões Necessárias do Usuário

Antes da execução das fases correspondentes, será necessário confirmar ou provisionar:

| Item | Fase Impactada | Status Atual |
| :--- | :--- | :--- |
| Provedor PostgreSQL (ex.: Neon Postgres via Vercel Marketplace) e string de conexão por ambiente | Fase 2 / Fase 6 | **Não provisionado** |
| Decisão comercial sobre `ORDER_BUMP_QR` (R$ 9,99) e `ORDER_BUMP_PACOTE3` (R$ 39,00) + `SalesPopup` | Fase 2 | **Pendente de alinhamento** |
| Rotação de segredos eventualmente expostos no histórico Git (`c75a7e1`) | Fase 2 | **Ação recomendada urgente** |
| Fonte oficial autorizada da tabela CID-10 (ex.: arquivo oficial DATASUS/OMS) | Fase 3 | **A definir** |
| Decisão jurídica sobre assinatura digital eletrônica real (provedor ICP-Brasil credenciado vs. verificação interna simples) | Fase 4 | **A definir** |
| Configuração DNS/Vercel para `crm.meuatestado.co` e definição sobre `painel.meuatestado.co` | Fase 3 / Fase 6 | **Não configurado** |
| Conta Meta Business verificada, WABA ID, Phone Number ID e tokens da WhatsApp Cloud API | Fase 8 | **Não configurado** |
| Provedor de LLM / chave de API (ex.: Vercel AI Gateway / OpenAI / Gemini) para agente de suporte | Fase 9 | **Não configurado** |
| Definição de ambiente de Staging separado na Vercel | Fase 13 | **Não configurado** |
