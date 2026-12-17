# Arquitetura do Sistema — Meu Atestado 2.0

**Fase:** 1 — Documentação da Arquitetura Alvo  
**Data:** 17/12/2026  
**Referências:** [PROJECT_AUDIT.md](file:///C:/Users/User/.gemini/antigravity/scratch/AtestadoOnline/docs/PROJECT_AUDIT.md) · [IMPLEMENTATION_ROADMAP.md](file:///C:/Users/User/.gemini/antigravity/scratch/AtestadoOnline/docs/IMPLEMENTATION_ROADMAP.md)  

---

## 1. Visão Geral do Ecossistema

O **Meu Atestado 2.0** evolui a plataforma atual (`AtestadoOnline`) para um ecossistema integrado composto por **duas aplicações independentes** com responsabilidades, identidades visuais e domínios claramente separados, conectadas por **API de Integração autenticada** e **Event Outbox assinado**.

### Regras Estruturais Inegociáveis

1. **Site Público Congelado Visualmente (Regra 1.1):** A experiência pública em `www.meuatestado.co` (`/solicitar-atestado`, `/c/$slug`, `/pagar/$code`) mantém exatamente o mesmo layout, logo, cores, tipografia, mascote e formulário.
2. **CRM Independente (Regra 1.2):** `crm.meuatestado.co` é uma aplicação separada (frontend próprio, navegação própria, autenticação própria, design system próprio, painel próprio e deploy próprio na Vercel), sem dependência visual do site público.
3. **Separação Clínica vs. Marketing (Seção 11):** Dados clínicos sensíveis (`cid`, `doenca`, PDFs, prontuários) residem exclusivamente no **Core Meu Atestado** e **nunca** são replicados em registros de marketing, payloads de eventos ou tabelas operacionais de vendas do CRM.

---

## 2. Diagrama de Arquitetura

```text
+---------------------------------------------------------------------------------+
|                         APLICACAO 1: MEU ATESTADO CORE                          |
|                 www.meuatestado.co  |  painel.meuatestado.co                    |
|               (Vercel Project: lc-hj | TanStack Start + React 19)               |
+---------------------------------------------------------------------------------+
|  [Site Publico Preservado]    [Admin Estendido]      [Portal Verificacao]       |
|   /solicitar-atestado          /MfcgzQhVNZkBWLL       /validar/$token           |
|   /c/$slug                     - Dashboard            - Validacao server-side   |
|   /pagar/$code                 - CID-10 Oficial       - Estados e Revogacao     |
|                                - Sales Center X1      - Auditoria + Rate Limit  |
+---------------------------------------------------------------------------------+
|  Servicos Internos (Monolito Modular):                                          |
|  - Requests Service   - Documents & QR Service   - Payments Service (Cyberhub)  |
|  - CID Catalog        - Verification Service     - Outbox & Integration API     |
+-------------------------------+-------------------------------+-----------------+
                                |                               |
                                v                               v
                  +---------------------------+   +---------------------------+
                  |  PostgreSQL (Neon) - Core |   |  Upstash Redis            |
                  |  (ma_requests,            |   |  (Locks NX, Rate Limits,  |
                  |   ma_payments,            |   |   Cache efemero)          |
                  |   ma_documents,           |   +---------------------------+
                  |   ma_cid_*, ma_outbox)    |
                  +-------------+-------------+
                                |
                    Outbox Events + /api/v1/internal/*
                   (HMAC-SHA256 + Timestamp + Event ID)
                                |
                                v
+---------------------------------------------------------------------------------+
|                           APLICACAO 2: CRM INDEPENDENTE                         |
|                               crm.meuatestado.co                                |
|                   (Projeto Vercel dedicado | App React/TS proprio)              |
+---------------------------------------------------------------------------------+
|  [Auth & RBAC]   [Dashboard Real]   [Leads & Pipeline]   [WhatsApp Inbox]       |
|  [AI Support]    [Knowledge Base]   [Automation Builder] [Recovery Analytics]   |
+---------------------------------------------------------------------------------+
|  Backend Modular do CRM:                                                        |
|  - Event Ingestion (idempotente + scrubbing clinico)                            |
|  - Leads & Pipeline (9 estagios, deduplicacao, crm_lead_request_refs)           |
|  - WhatsApp Cloud API Service (Meta Oficial Free-First + Webhook HMAC)          |
|  - Hybrid AI Agent (KB aprovada, handoff e pausa automatica)                    |
|  - Automation & Remarketing Engine (janelas de abandono, opt-out, frequencia)   |
+-----------------------------------------------+---------------------------------+
                                                |
                                                v
                                  +---------------------------+
                                  |  PostgreSQL (Neon) - CRM  |
                                  |  (crm_users, crm_leads,   |
                                  |   crm_conversations,      |
                                  |   crm_automations, ...)   |
                                  +-------------+-------------+
                                                |
                    +---------------------------+---------------------------+
                    |                                                       |
                    v                                                       v
      +---------------------------+                           +---------------------------+
      |  Meta WhatsApp Cloud API  |                           |  Provedor LLM Supervisionado|
      |  (Oficial, sem scraping)  |                           |  (Apenas KB aprovada)     |
      +---------------------------+                           +---------------------------+
```

---

## 3. Fronteiras dos Serviços (Monólito Modular)

Opta-se por **dois monólitos modulares** (Core + CRM) em vez de microsserviços fragmentados, reduzindo latência, custo operacional e complexidade de deploy na Vercel, mantendo fronteiras rígidas por domínio de módulo:

| Componente | Responsabilidade | Fonte de Verdade |
| :--- | :--- | :--- |
| **A. Meu Atestado Core** | Funil público, cálculo de preços, geração de prévia/PDF, links `/c/$slug` e `/pagar/$code` | Core (`ma_requests`, `ma_invites`, `ma_pix_links`) |
| **B. Administração Estendida** | Dashboard operacional, catálogo CID-10 oficial, `Sales Communication Center`, gestão de solicitações e revogação | Core (`ma_cid_*`, `ma_sales_templates*`, `ma_admin_*`) |
| **C. Serviço de Verificação** | Emissão de tokens de alta entropia, portal independente `/validar/$token`, estados (`valid`, `revoked`, `expired`, `not_found`, `invalid`, `unavailable`), auditoria | Core (`ma_documents`, `ma_document_verification_logs`) |
| **D. Serviço de Pagamentos** | Integração Cyberhub PIX v1.6.0, idempotência com lock distribuído, webhook HMAC, vínculo explícito `request_id` | Core (`ma_payments`) |
| **E. Outbox & Integration API** | Publicação garantida de eventos não-clínicos para o CRM e consulta protegida de resumo de pedido | Core (`ma_outbox_events`) |
| **F. CRM Independente** | Gestão de leads, pipeline configurável de 9 estágios, atribuição, histórico, RBAC próprio | CRM (`crm_leads`, `crm_pipeline_stages`, `crm_assignments`) |
| **G. Serviço WhatsApp Cloud** | Recepção de webhooks Meta assinados, envio de mensagens/templates oficiais, inbox com takeover humano | CRM (`crm_conversations`, `crm_messages`, `crm_templates`) |
| **H. Suporte Híbrido IA** | Classificação de intenção, rascunhos/respostas restritas à KB aprovada, pausa imediata no takeover humano | CRM (`crm_kb_articles`) |
| **I. Motor de Automação & Remarketing** | Detecção de abandono, executor de workflows, trava de frequência, lista de supressão/opt-out e atribuição de recuperação | CRM (`crm_automations`, `crm_automation_runs`, `crm_suppression_list`) |

---

## 4. Estratégia de Persistência e Migração do Redis

1. **PostgreSQL (Neon Postgres via Vercel Marketplace):**
   - Banco relacional principal com transações ACID, FKs, índices, paginação por cursor/offset e migrations SQL versionadas e reversíveis.
   - Separação lógica por prefixo/schema: `ma_*` (Core) e `crm_*` (CRM). O CRM não possui permissões de leitura direta sobre `ma_requests.cid` ou `ma_requests.doenca`.
2. **Upstash Redis (Mantido para Estado Efêmero e Concorrência):**
   - Locks distribuídos (`confirmation-lock:<orderId>`, locks de disparo de automação).
   - Rate limiting por IP/rota/token (login admin, login CRM, `/validar/$token`, webhooks).
   - Cache efêmero de leitura quando necessário.
3. **Estratégia de Migração Zero-Downtime (Fase 2):**
   - Fase A (`FF_POSTGRES_DUAL_WRITE`): gravações no Core escrevem no PostgreSQL e espelham no Redis enquanto ocorre backfill idempotente das 7 chaves atuais.
   - Fase B (`FF_POSTGRES_PRIMARY`): leituras passam ao PostgreSQL com fallback controlado para dados ainda em Redis.
   - Fase C: desativação dos blobs JSON monolíticos (`admin-v1`, `validacoes-v1`, `pagamentos-v1`) no Redis.

---

## 5. Fronteiras de Segurança e Privacidade (Data Minimization)

- **Barreira Clínica:** Eventos enviados do Core ao CRM passam por um filtro estrito (*Clinical Scrubbing Filter*) que bloqueia qualquer campo clínico (`cid`, `doenca`, `diagnostico`, `cpf`, `dataNascimento`, `pdf`). O CRM recebe apenas `request_ref`, `funnel_stage`, `hospital_label` (opcional não clínico), `days_requested`, `amount_cents`, `payment_status` e `has_recovery_consent`.
- **Segurança de Sessões:** Migração gradual de token admin em `sessionStorage` para cookies `HttpOnly`, `Secure`, `SameSite=Lax` com proteção CSRF.
- **Consentimento LGPD:** Scripts de marketing (Meta Pixel, Google Ads, Utmify) e captura de UTMs executam **exclusivamente** após consentimento explícito em rotas públicas elegíveis (nunca em `/validar/*`, `/MfcgzQhVNZkBWLL*` ou `crm.meuatestado.co`).
