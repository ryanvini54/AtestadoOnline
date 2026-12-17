# Changelog — Meu Atestado 2.0

Todas as alterações relevantes do ecossistema **Meu Atestado 2.0** são documentadas neste arquivo por fase de execução.

---

## [Overhaul Visual CRM & Auditoria Pré-Deploy] — 2026-12-17

### Adicionado / Alterado
- **Overhaul Visual Futurista do CRM (`crm/src/crm.css`, `crm/src/components/ui.tsx`, `crm/src/components/Charts.tsx`, `crm/src/App.tsx`)**:
  - Novo tema grafite profundo com glassmorphism, gradientes mint green (`#2ee6a6`) e electric blue (`#3b82f6`), contadores animados, gráficos Recharts (`AreaChart` + `BarChart`), skeletons, modais, drawers, `@media (prefers-reduced-motion: reduce)` e todas as 13 seções na sidebar (`Overview`, `Leads`, `Pipeline`, `Conversations`, `WhatsApp`, `Automation`, `Remarketing`, `Analytics`, `Sales Center`, `Templates`, `Integrations`, `Team`, `Settings`).
- **Remoção Completa do Popup Falso de Prova Social**:
  - Removidos `src/components/SalesPopup.tsx`, import/render em `src/routes/solicitar-atestado.index.tsx` e 124 linhas CSS `.sales-popup*` de `src/styles/funnel.css`.
- **Auditoria Core ↔ CRM & WhatsApp Centralizado**:
  - Corrigida compatibilidade de headers `X-MA-*` em `crm/server/http-server.ts`, adicionados retry/backoff e métricas de outbox (`listarOutboxEventos`, `obterSaudeOutboxCore`, `reprocessarEventosFalhos`) em `src/lib/integration-events.ts`, endpoint centralizado `GET /api/v1/crm/integrations/health`, emissão de eventos no funil/admin e nova aba `Integrações & WhatsApp` em [AdminIntegrationsHealth.tsx](file:///C:/Users/User/.gemini/antigravity/scratch/AtestadoOnline/src/components/AdminIntegrationsHealth.tsx).
- **Analytics Reais, Última Etapa Concluída & Sanitização Pixel**:
  - Criado `crm/server/analytics.ts` com filtros `daily`/`weekly`/`monthly`/`all` e definições documentadas; rastreamento de `lastCompletedStep` confirmado pelo servidor; sanitização anti-clínica/PII + `eventID` em `src/lib/tracking-events.ts` e [PIXEL_EVENT_VALIDATION_REPORT.md](file:///C:/Users/User/.gemini/antigravity/scratch/AtestadoOnline/docs/PIXEL_EVENT_VALIDATION_REPORT.md).
- **API Segura de Validação de CPF**:
  - Criados `src/lib/cpf-validation.ts` (validação Módulo 11, máscara, hash SHA-256 e rate limit por IP) e `POST /api/v1/cpf/validate` (`src/routes/api.v1.cpf.validate.ts`) sem alterar o visual do formulário público.
- **Master Command Compliance Checker (`tools/master-compliance-check/`)**:
  - Comando `npm run audit:master` executando verificações reais e gerando relatórios JSON/Markdown em `reports/`.

---

## [Fases 10–13] — Motor de Automação, Remarketing, LGPD DSAR e Frontend CRM Independente — 2026-12-17

### Adicionado
- **Motor de Automação e Remarketing (`crm/server/automation-engine.ts`)**:
  - Detecção configurável de abandono de formulário e checkout (`detectAbandonedLeads`) com exclusão automática de leads recentes, pagos ou concluídos.
  - Construtor de automações com `waitMinutes`, `maxRunsPerLead`, `cooldownHours` e re-verificação estrita antes da execução (`executeDueAutomationRuns`).
  - Validação anti-clínica de templates WhatsApp (`validateRemarketingTemplate`) exigindo ausência de termos clínicos/promessas e presença explícita de opt-out (`PARAR`/`SAIR`).
  - Analytics conservadores de recuperação (`getRecoveryAnalytics`) que atribuem conversão apenas mediante evento verificado pós-envio dentro da janela de 72h.
- **Fluxos DSAR LGPD (`crm/server/lgpd.ts`)**:
  - Exportação auditada (`exportLeadData`) e eliminação/anonimização (`eraseOrAnonymizeLeadData`) com supressão permanente por hash.
- **Servidor HTTP API & Frontend CRM Independente (`crm/server/http-server.ts`, `crm/`)**:
  - API Node segregada (porta `8083`) com autenticação em cookie `HttpOnly`, CSRF `X-CRM-CSRF`, cabeçalhos de segurança e RBAC em todas as rotas.
  - Aplicação React 19 + Vite independente (`crm.meuatestado.co` / `http://localhost:8082/`) com identidade Slate/Indigo própria, 6 módulos operacionais (Dashboard, Pipeline 9 etapas & Leads, Inbox WhatsApp & IA, Base de Conhecimento, Automações & Remarketing, Auditoria & Equipe) e `crm/vercel.json`.
- **Suíte de Testes Fases 10–13 (`tests/phase10-phase13.test.ts`)**:
  - Testes automatizados cobrindo compliance de templates, abandono, stop conditions, exclusões, freq-cap, atribuição, LGPD DSAR, HTTP 401/403/CSRF, simetria de migrações SQL e invariância visual do site público (Regra 1.1).

---

## [Fases 6–9] — Fundação CRM Independente, Pipeline, WhatsApp Cloud API e IA Híbrida — 2026-12-17

### Adicionado
- **Integração Core ↔ CRM:** `src/lib/integration-events.ts` (envelope canônico, HMAC-SHA256 com janela anti-replay de 5 min, *Clinical Data Scrubbing* proibindo `cid`/`doenca`/`cpf`) e `GET /api/v1/internal/requests/$id/summary` (resumo não-clínico autenticado por `INTERNAL_API_TOKEN`).
- **Relatório de Custos WhatsApp:** `docs/WHATSAPP_INTEGRATION.md` (avaliação free-first da Meta WhatsApp Cloud API direta vs. BSPs, tabela transparente de custos e credenciais necessárias).
- **Backend CRM Independente (`crm/server/`):**
  - `types.ts` e `store.ts`: modelagem e store persistente cobrindo todas as 17+ entidades `crm_*`, estágios configuráveis do pipeline, matriz RBAC e artigos aprovados da base de conhecimento.
  - `auth.ts`: login `scrypt`, sessões HMAC com revogação, CSRF e controle RBAC (`super_admin`, `manager`, `sales_agent`, `support_agent`, `auditor`).
  - `leads.ts`: criação e deduplicação de leads, transições manuais/automáticas auditáveis, atribuição, ingestão idempotente de eventos assinados e cálculo dos 12 KPIs reais do dashboard.
  - `whatsapp.ts`: verificação `X-Hub-Signature-256` da Meta Cloud API, deduplicação por `wamid`, atualização de status (`sent`/`delivered`/`read`/`failed`), opt-out automático (`PARAR`), retries e takeover humano.
  - `ai-support.ts`: classificação de intenção, proteção contra prompt injection, respostas restritas à base de conhecimento aprovada, escalonamento clínico imediato e bloqueio da IA após takeover humano.
- `tests/phase6-phase9.test.ts`: suíte automatizada de integração, CRM, WhatsApp Cloud e IA híbrida.

---

## [Fase 5] — Central de Comunicação de Vendas X1 (`Sales Communication Center`) — 2026-12-17

### Adicionado
- `src/lib/sales-templates-store.ts`, `src/lib/sales-templates.functions.ts` e `src/components/AdminSalesCenter.tsx`: módulo administrativo com as 12 categorias comerciais, busca, favoritos, preview ao vivo com variáveis dinâmicas, cópia com registro no histórico de uso, versionamento e trava automática de compliance contra promessas de aprovação/emissão garantida.
- Nova aba **Central de Vendas X1** integrada ao painel administrativo (`/MfcgzQhVNZkBWLL`).

---

## [Fase 4] — Portal Independente de Verificação e QR — 2026-12-17

### Adicionado / Alterado
- `docs/VERIFICATION_SECURITY.md`: estudo funcional da referência UX + arquitetura criptográfica independente (sem copiar marca ou credenciais de terceiros).
- `src/lib/validacao-store.ts` e `src/lib/verification-rate-limit.ts`: tokens aleatórios de 192 bits armazenados via SHA-256 em Redis Hash (`meuatestado:validacoes-v2`) sem limite de 2.000 registros, códigos legíveis (`MA-YYYY-XXXXXXXX`), digest de integridade SHA-256, 5 asserções separadas, 6 estados (`valid`, `revoked`, `expired`, `not_found`, `invalid`, `verification_unavailable`), auditoria de consultas e proteção contra enumeração (20/5min por IP).
- `src/routes/validar.index.tsx`, `src/routes/validar.$token.tsx`, `src/components/VerificationResultView.tsx` e `GET /api/v1/verifications/$token`: portal independente **Meu Atestado** com CPF mascarado, zero exposição clínica (`cid`/`doenca`), remoção total da declaração falsa de ICP-Brasil e suporte a `?code=`.
- Ação **Revogar documento** adicionada ao modal de detalhes no painel admin (`adminRevogarDocumento`).
- `tests/phase4-phase5.test.ts`: suíte automatizada cobrindo verificação e Sales Communication Center.

---

## [Fase 3] — Melhorias Administrativas e Gestão CID-10 — 2026-12-17

### Adicionado
- `src/lib/cid-catalog-official.ts`, `src/lib/cid-store.ts`, `src/lib/cid.functions.ts` e `src/components/AdminCidManager.tsx`: gestão oficial de classificações CID-10 com fonte/versão/data, busca por código/descrição, categorias/subcategorias, status ativo/inativo e histórico auditável.
- Eventos operacionais recentes (`eventosRecentes`), alertas operacionais (`alertas`) e novos KPIs no painel admin (`pendentes`, `concluidos`, `cancelados`, `pagamentosPendentes`, `pagamentosFalhos`), além do status `cancelado`.
- `mascararCpfAdmin` na tabela de visão geral do painel administrativo, evitando exposição desnecessária de dados sensíveis/clínicos na listagem principal.
- Integração do catálogo CID-10 ativo no formulário manual de emissão (`FormularioManual`).

---

## [Fase 2] — Correções de Conversão, Segurança, LGPD e Base Técnica — 2026-12-17

### Alterado / Corrigido
- **LGPD Meta Pixel:** removido o script incondicional do `<head>` global em `src/routes/__root.tsx`; Meta Pixel (`fbevents.js`) e `trackMetaEvent`/`trackFunnelEvent` agora executam apenas após consentimento explícito e fora de `/validar/*` e `/MfcgzQhVNZkBWLL*`.
- **Vínculo Pagamento ↔ Solicitação:** `gerarPreview` retorna `solicitacaoId`, persistido em `localStorage` (`funnel-persist.ts`) junto com `pixOrderId` (evitando perda da cobrança PIX em refresh nas etapas 9/10) e gravado em `PagamentoRegistro` / Cyberhub metadata. Confirmação via webhook e polling priorizam `solicitacaoId` antes do fallback por CPF.
- **Conversão:** reduzido atraso artificial de prévia (`MIN_EMIT_DURATION_MS` de `5400ms` para `1400ms`) mantendo a interface pública visualmente intacta (Regra 1.1).
- **Confiabilidade & Limpeza:** corrigida escrita concorrente em `convite-store.ts` (`redis.hset` individual sem `redis.del`); página de erro (`error-page.ts`) traduzida para `pt-BR`; removidas referências `meuatestado.xyz` em fallbacks/PDFs e removido arquivo acidental `Attached Element Context from Integrated.txt`.

### Adicionado
- `src/lib/feature-flags.ts` e `src/routes/api.health.ts` (`GET /api/health`).
- `migrations/0001_initial_schema.up.sql` e `migrations/0001_initial_schema.down.sql` (schema completo `ma_*` + `crm_*` reversível).
- `tests/phase2-phase3.test.ts` e script `npm test`.

---

## [Fase 1] — Documentação da Arquitetura Alvo — 2026-12-17

### Adicionado
- `docs/SYSTEM_ARCHITECTURE.md`: arquitetura modular separando Core (`www.meuatestado.co` / `painel.meuatestado.co`) e CRM independente (`crm.meuatestado.co`), com fronteira estrita entre dados clínicos e marketing.
- `docs/DATABASE_SCHEMA.md`: modelagem PostgreSQL (`ma_*` e todas as 17+ entidades `crm_*`), mapeamento das 7 chaves Redis atuais, índices, transações e migrations reversíveis.
- `docs/API_DOCUMENTATION.md`: contratos `/api/v1/` internos, de verificação, admin estendido, WhatsApp e CRM, além do inventário de rotas preservadas.
- `docs/EVENT_CATALOG.md`: especificação dos 16 eventos canônicos + eventos de documentos, outbox idempotente e higienização contra vazamento de dados clínicos.
- `docs/CRM_SPECIFICATION.md`: especificação funcional, RBAC, 12 KPIs reais, pipeline de 9 estágios, inbox, suporte híbrido com IA e motor de remarketing.
- `docs/LGPD_COMPLIANCE.md`: inventário de dados, bases legais, plano de remediação de consentimento/verificação, retenção de 60 dias e fluxos DSAR.
- `docs/TEST_PLAN.md`: plano para as 6 suítes obrigatórias (regressão, verificação, CRM, WhatsApp, remarketing e segurança).
- `docs/DEPLOYMENT_GUIDE.md`: topologia Dev/Staging/Production na Vercel, variáveis de ambiente, feature flags, backups e rollback.

*(Nota: `docs/VERIFICATION_SECURITY.md` e `docs/WHATSAPP_INTEGRATION.md` serão produzidos respectivamente na Fase 4 e na Fase 8, conforme o roadmap.)*

---

## [Fase 0] — Auditoria Técnica e Roadmap — 2026-12-17

### Adicionado
- `docs/PROJECT_AUDIT.md`: auditoria completa do repositório `AtestadoOnline`, projeto Vercel `lc-hj`, armazenamento Upstash Redis, integrações (Cyberhub, Google Maps, Utmify, Meta Pixel, Google Ads), resolução CID vs. SID, dívida técnica e riscos críticos de segurança/LGPD.
- `docs/IMPLEMENTATION_ROADMAP.md`: roteiro sequencial das Fases 0 a 13 com critérios de aceitação, dependências e testes.
