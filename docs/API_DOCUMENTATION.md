# Documentação de APIs — Meu Atestado 2.0

**Fase:** 1 — Documentação da Arquitetura Alvo  
**Data:** 17/12/2026  

---

## 1. Convenções Gerais para Novas APIs (`/api/v1/`)

- **Formato:** JSON UTF-8 (`Content-Type: application/json`).
- **Envelope de Erro Padronizado:**
  ```json
  {
    "ok": false,
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Mensagem segura ao cliente",
      "requestId": "req_01J..."
    }
  }
  ```
- **Paginação Padrão:** `?page=1&limit=25` (máximo `limit=100`), retornando `{ ok: true, data: [...], meta: { page, limit, total } }`.
- **Autenticação Admin / CRM:** Cookies `HttpOnly`, `Secure`, `SameSite=Lax` + cabeçalho `X-CSRF-Token` em mutações (substituindo tokens legados em `sessionStorage`).
- **Assinatura Entre Serviços e Webhooks Internos:**
  - `X-MA-Event-Id`: UUID único para idempotência.
  - `X-MA-Timestamp`: Unix epoch em segundos (rejeitar desvios > 300s contra replay).
  - `X-MA-Signature`: `sha256=<hmac_hex(secret, timestamp + "." + rawBody)>`.

---

## 2. Inventário de Rotas e RPCs Existentes (Preservados)

| Superfície | Endpoint / ServerFn | Arquivo Atual | Status no 2.0 |
| :--- | :--- | :--- | :--- |
| Webhook Pagamento Cyberhub | `POST /api/webhooks/pagamento` | `src/routes/api.webhooks.pagamento.ts` | Preservado e estendido com FK `request_id` + Outbox |
| Webhook Legado SigiloPay | `POST /api/webhooks/sigilopay` | `src/routes/api.webhooks.sigilopay.ts` | Retorna `410 Gone` (remover em limpeza programada ou manter stub 410) |
| Sitemap | `GET /sitemap.xml` | `src/routes/sitemap[.]xml.ts` | Preservado |
| Funil Público RPCs | `gerarPreview`, `obterValidacao`, `buscarClinicas`, `criarPagamentoPix`, `consultarPagamentoPix`, `baixarPdfAposPagamento` | `src/lib/*.functions.ts` | Preservados sem quebrar interface do funil |
| Links/Convites RPCs | `obterConviteSlug`, `obterLinkPagamentoPublico`, `gerarPixDoLink`, `consultarStatusLinkPagamento` | `src/lib/convite.functions.ts`, `link-pagamento.functions.ts` | Preservados e migrados para PostgreSQL |
| Admin RPCs atuais | `adminLogin`, `adminDashboard`, `adminGerarPdfFinal`, `adminMarcarStatus`, `adminExcluirLead`, `adminRevogarConsentimento`, `adminCriarManual`, `adminRegistrarAcesso`, `adminRemoverSessaoAnalytics` | `src/lib/admin.functions.ts` | Preservados com RBAC e novos módulos |

---

## 3. API de Integração Core ↔ CRM (`/api/v1/internal/*`)

Autenticada via **Service Token (`Authorization: Bearer <token>`)** + assinatura HMAC e restrita à comunicação servidor-a-servidor entre `www.meuatestado.co` e `crm.meuatestado.co`.

| Método & Rota | Finalidade | Dados Retornados / Aceitos |
| :--- | :--- | :--- |
| `POST /api/v1/crm/events/ingest` (no CRM) | Recebe eventos do Outbox do Core | Envelope canônico de `EVENT_CATALOG.md` (rejeita com `422` se contiver campo clínico) |
| `GET /api/v1/internal/requests/:requestRef/summary` (no Core) | Consulta resumo operacional atualizado antes de disparo de automação | `requestRef`, `status`, `paymentStatus`, `daysRequested`, `amountCents`, `hasRecoveryConsent`, `completedAt` (**sem `cid`, `doenca` ou `cpf`**) |
| `POST /api/v1/internal/payment-links` (no Core) | Permite ao atendente no CRM gerar link `/pagar/<code>` autorizado | `name`, `cpf`, `whatsapp`, `days`, `uf`, `amountCents?` → retorna `{ code, url }` |

---

## 4. API do Portal Independente de Verificação (`/api/v1/verifications/*`)

| Método & Rota | Acesso | Finalidade |
| :--- | :--- | :--- |
| `GET /api/v1/verifications/:token` | Público (com rate limit por IP) | Verifica token via QR Code; retorna estado (`valid`, `revoked`, `expired`, `not_found`, `invalid`, `unavailable`), metadados não-sensíveis (emissor, CRM, data de emissão, timestamp da validação, status de integridade/assinatura) e **CPF mascarado** |
| `POST /api/v1/verifications/lookup` | Público (com rate limit estrito) | Consulta por código legível (`MA-2026-XXXXXX`) + fator adicional anti-enumeração (ex.: 4 últimos dígitos ou CPF parcial, definido na Fase 4) |
| `POST /api/v1/admin/documents/:id/revoke` | Admin autenticado (`documents.revoke`) | Revoga documento com motivo obrigatório e registra trilha de auditoria + evento `document.revoked` |

---

## 5. APIs Administrativas Estendidas (Core — Fases 3 e 5)

| Método & Rota | Permissão | Finalidade |
| :--- | :--- | :--- |
| `GET /api/v1/admin/cids` | `cids.read` | Busca paginada por código/descrição, filtro por categoria e status ativo/inativo |
| `POST /api/v1/admin/cids` / `PATCH /api/v1/admin/cids/:id` | `cids.manage` | Atualização controlada de classificações e histórico (`ma_cid_audit_logs`) |
| `POST /api/v1/admin/cids/import` | `cids.manage` | Importação versionada de dataset oficial autorizado (fonte, versão, data) |
| `GET/POST/PATCH /api/v1/admin/sales-templates` | `sales_center.read/manage` | CRUD de templates X1 (`Sales Communication Center`), categorias (12), favoritos |
| `POST /api/v1/admin/sales-templates/:id/use` | `sales_center.read` | Registra histórico de uso e renderiza preview com variáveis dinâmicas |

---

## 6. APIs do CRM Independente (`crm.meuatestado.co` — Fases 6 a 11)

| Grupo | Rotas Principais | Finalidade |
| :--- | :--- | :--- |
| **Auth & Equipe** | `POST /api/v1/crm/auth/login`, `POST /logout`, `GET /me`, `CRUD /users`, `CRUD /teams` | Login individual, RBAC, revogação de sessão |
| **Dashboard** | `GET /api/v1/crm/dashboard` | Retorna os 12 KPIs reais calculados diretamente do PostgreSQL |
| **Leads & Pipeline** | `GET/POST /api/v1/crm/leads`, `GET/PATCH /leads/:id`, `POST /leads/:id/stage`, `POST /leads/:id/assign`, `GET /leads/:id/history`, `GET /pipeline/stages` | Gestão completa, deduplicação, movimentação auditável e histórico |
| **WhatsApp Cloud** | `GET /api/v1/crm/whatsapp/webhook` (challenge Meta), `POST /api/v1/crm/whatsapp/webhook` (assinado `X-Hub-Signature-256`) | Recebimento de mensagens e status (`sent`, `delivered`, `read`, `failed`) |
| **Inbox** | `GET /api/v1/crm/conversations`, `GET /conversations/:id/messages`, `POST /conversations/:id/messages`, `POST /takeover`, `POST /release-ai`, `POST /notes` | Atendimento humano, notas internas, bloqueio/pausa da IA |
| **IA & Base de Conhecimento** | `GET/POST/PATCH /api/v1/crm/kb`, `POST /conversations/:id/ai-suggest` | Gestão da KB aprovada e sugestão/resposta supervisionada |
| **Automações & Remarketing** | `CRUD /api/v1/crm/automations`, `GET /automations/:id/runs`, `POST /leads/:id/opt-out`, `GET /analytics/recovery` | Regras de abandono, lista de supressão e métricas de recuperação |
| **Saúde** | `GET /api/v1/health` | Verificação de conectividade PostgreSQL/Redis para monitoração e deploy |
