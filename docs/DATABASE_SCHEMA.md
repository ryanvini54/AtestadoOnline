# Schema do Banco de Dados e Migração — Meu Atestado 2.0

**Fase:** 1 — Documentação da Arquitetura Alvo  
**Data:** 17/12/2026  
**Engine Alvo:** PostgreSQL 16+ (Neon Postgres via Vercel Marketplace) + Upstash Redis (locks/rate-limit)  

---

## 1. Mapeamento das Chaves Redis Existentes para PostgreSQL

Atualmente, todo o estado reside em 7 chaves Redis (`src/lib/redis.ts`) sem transações ou FKs. O plano de migração substitui essas chaves por tabelas relacionais normalizadas:

| Chave Redis Atual | Conteúdo Atual | Destino no PostgreSQL | Status Redis Pós-Migração |
| :--- | :--- | :--- | :--- |
| `meuatestado:admin-v1` | Array `SolicitacaoAdmin[]` (cap 2.000) | `ma_requests` | Removida após cutover |
| `meuatestado:pagamentos-v1` | `{ byOrder, byTxn }` | `ma_payments` + `ma_payment_webhook_events` | Apenas lock `confirmation-lock:*` |
| `meuatestado:validacoes-v1` | `{ byToken: ValidacaoAtestado }` (cap 2.000) | `ma_documents` + `ma_document_verification_logs` | Cache/rate-limit de validação |
| `meuatestado:pix-links-v1` | Hash `PixLinkRecord` por `code` | `ma_pix_links` | Removida após cutover |
| `meuatestado:convites-v1` | Hash `ConviteGravado` por `slug` | `ma_invites` | Removida após cutover |
| `meuatestado:analytics-v1` | Array `AcessoAdmin[]` (cap 20.000, 60d) | `ma_analytics_events` (TTL 60d via job) | Removida após cutover |
| `meuatestado:checkout-links-v1` | Hash legado SigiloPay | Arquivado/descartado (SigiloPay desativado) | Removida na Fase 2 |

---

## 2. Convenções Obrigatórias de Modelagem

- **Chaves Primárias:** `uuid` (`gen_random_uuid()`).
- **Timestamps:** `timestamptz` sempre em UTC (`now()`).
- **Valores Monetários:** `integer` em **centavos** (`amount_cents`), evitando erros de ponto flutuante.
- **PII e Dados Sensíveis:** CPF armazenado normalizado (11 dígitos) com `cpf_hmac_sha256` indexado para lookup sem expor índice direto desnecessário; dados clínicos isolados em `ma_requests` e `ma_documents`.
- **Integridade:** `FOREIGN KEY` explícitas, constraints `CHECK` para enums, índices compostos para paginação e filtros, transações (`BEGIN ... COMMIT`) em mudanças de estado críticas.
- **Migrations:** Versionadas em `migrations/NNNN_descricao.up.sql` e `migrations/NNNN_descricao.down.sql` (reversíveis).

---

## 3. Tabelas do Núcleo Meu Atestado (`ma_*`)

### 3.1 Administração e Catálogo CID-10
- **`ma_admin_users`**: `id`, `email` (unique), `name`, `password_hash`, `role` (`super_admin|operator|medical_reviewer|auditor`), `is_active`, `last_login_at`, `created_at`, `updated_at`.
- **`ma_admin_sessions`**: `id`, `admin_user_id` (FK → `ma_admin_users`), `token_hash` (unique), `ip_hash`, `user_agent_hash`, `expires_at`, `revoked_at`, `created_at`.
- **`ma_cid_classifications`**: `id`, `code` (unique, ex: `J00`, `M54.5`), `category_code`, `category_name`, `subcategory_name`, `official_description`, `lay_label`, `source_name` (ex: `DATASUS/OMS CID-10`), `source_version`, `source_updated_at`, `is_active`, `created_at`, `updated_at`.
- **`ma_cid_audit_logs`**: `id`, `cid_id` (FK), `admin_user_id` (FK), `action` (`create|update|activate|deactivate|import`), `diff_json`, `created_at`.

### 3.2 Solicitações, Pagamentos, Links e Convites
- **`ma_requests`** (substitui `SolicitacaoAdmin`):
  - `id` (uuid PK), `external_ref` (unique, ex: `req_...`), `status` (`draft|preview|payment_pending|paid|under_review|completed|cancelled`), `modelo_pdf` (`hospital|meuatestado`), `hospital_id`, `tipo_atestado`.
  - **Dados clínicos isolados:** `cid_code`, `disease_label`, `start_date`, `end_date`, `arrival_time`, `days_requested`, `payload_json` (dados do formulário).
  - **Dados do solicitante:** `patient_name`, `cpf_digits`, `cpf_hash`, `birth_date`, `phone_e164`, `email`, `city`, `uf`.
  - **Privacidade/telemetria:** `recovery_consent_at`, `recovery_revoked_at`, `analytics_session_hash`, `delivered_at`, `final_pdf_generated_at`, `created_at`, `updated_at`.
- **`ma_payments`** (substitui `PagamentoRegistro`, corrigindo vínculo):
  - `id` (uuid PK), `order_id` (unique), `request_id` (FK nullable → `ma_requests.id`, preenchido no funil!), `pix_link_id` (FK nullable → `ma_pix_links.id`), `provider` (`cyberhub`), `provider_txn_id` (unique), `provider_external_id`, `reference_code`, `status` (`pending|paid|expired|failed|refunded`), `amount_cents`, `fee_cents`, `net_cents`, `emv`, `qr_image`, `products_json`, `tracking_json`, `analytics_consent` (`boolean`), `paid_at`, `created_at`, `updated_at`.
- **`ma_payment_webhook_events`**: `id`, `provider`, `event_id` (unique), `event_type`, `order_id`, `signature_valid`, `processed_status`, `received_at`, `processed_at`.
- **`ma_pix_links`** (substitui `PixLinkRecord`): `id`, `code` (unique), `name`, `cpf_hash`, `cpf_encrypted`, `whatsapp_e164`, `uf`, `days`, `amount_cents`, `payment_status` (`pending|paid`), `active_order_id`, `pix_generated_at`, `paid_at`, `created_by_admin_id` (FK nullable), `created_at`, `updated_at`.
- **`ma_invites`** (substitui `ConviteGravado`): `id`, `slug` (unique), `hospital_id`, `payload_json`, `created_by_admin_id`, `created_at`, `updated_at`.

### 3.3 Documentos, Verificação Independente e Sales Communication Center
- **`ma_documents`** (substitui `ValidacaoAtestado`, sem cap de 2.000 e sem perda de históricos):
  - `id` (uuid PK), `document_code` (unique legível, ex: `MA-2026-XXXXXX`), `request_id` (FK nullable → `ma_requests.id`), `token_hash` (SHA-256 do token de 256 bits, unique), `legacy_token` (nullable, compatibilidade para tokens curtos existentes), `status` (`valid|revoked|expired`), `issuer_name`, `issuer_crm`, `issuer_uf`, `hospital_name`, `integrity_sha256`, `signature_type` (`none|platform_hmac|icp_brasil`), `signature_metadata_json`, `issued_at`, `expires_at`, `revoked_at`, `revoked_by_admin_id` (FK nullable), `revocation_reason`, `created_at`.
- **`ma_document_verification_logs`**: `id`, `document_id` (FK nullable), `lookup_type` (`qr|code`), `result_status` (`valid|revoked|expired|not_found|invalid|unavailable`), `requester_ip_hash`, `user_agent_hash`, `verified_at`.
- **`ma_sales_templates`**, **`ma_sales_template_versions`**, **`ma_sales_template_usage`**: templates do *Sales Communication Center*, categorias (12), conteúdo com variáveis, favoritos, versionamento e log de uso por operador.
- **`ma_outbox_events`**: `id` (uuid PK), `event_id` (unique), `event_type`, `aggregate_type`, `aggregate_id`, `payload_json` (validado contra dados clínicos), `delivery_status` (`pending|delivered|failed|dead_letter`), `attempts`, `next_retry_at`, `last_error`, `created_at`, `delivered_at`.
- **`ma_analytics_events`**: `id`, `session_hash`, `path`, `step`, `utm_source`, `utm_medium`, `utm_campaign`, `expires_at` (retenção máxima de 60 dias), `created_at`.

---

## 4. Tabelas do CRM Independente (`crm_*`)

Todas as 17 entidades obrigatórias da Seção 10 do Prompt, além de entidades de apoio para referência protegida e base de conhecimento da IA:

| Tabela | Colunas Principais & Restrições |
| :--- | :--- |
| **`crm_teams`** | `id`, `name` (unique), `description`, `is_active`, `created_at`, `updated_at` |
| **`crm_users`** | `id`, `email` (unique), `name`, `password_hash`, `role` (`super_admin|manager|sales_agent|support_agent|auditor`), `team_id` (FK → `crm_teams`), `is_active`, `last_login_at`, `created_at`, `updated_at` |
| **`crm_permissions`** | `id`, `code` (unique, ex: `leads.read`, `leads.write`, `inbox.takeover`, `automations.manage`), `role`, `description` |
| **`crm_pipeline_stages`** | `id`, `slug` (unique), `name`, `position` (int), `is_terminal`, `is_active`, `auto_event_trigger`, `created_at` (9 estágios iniciais da Seção 6.3) |
| **`crm_leads`** | `id`, `lead_code` (unique), `name`, `whatsapp_e164` (unique parcial onde não nulo), `email` (unique parcial lower), `source`, `acquisition_campaign`, `current_stage_id` (FK → `crm_pipeline_stages`), `assigned_user_id` (FK → `crm_users`), `customer_status` (`lead|active|customer|inactive|unsubscribed`), `last_interaction_at`, `created_at`, `updated_at` (**ZERO colunas clínicas**) |
| **`crm_lead_request_refs`** | `id`, `lead_id` (FK → `crm_leads`), `core_request_ref` (unique), `request_status_summary`, `payment_status_summary`, `days_requested`, `amount_cents`, `last_synced_at` (referência protegida não-clínica) |
| **`crm_lead_events`** | `id`, `event_id` (unique idempotente), `lead_id` (FK → `crm_leads`), `event_type`, `source`, `metadata_json` (validado sem dados clínicos), `processing_status` (`received|processed|ignored|failed`), `occurred_at`, `created_at` |
| **`crm_assignments`** | `id`, `lead_id` (FK), `from_user_id` (FK nullable), `to_user_id` (FK), `assigned_by_user_id` (FK nullable), `reason`, `created_at` |
| **`crm_conversations`** | `id`, `lead_id` (FK), `channel` (`whatsapp_cloud`), `external_phone_e164`, `status` (`open|waiting_human|ai_active|resolved|closed`), `assigned_user_id` (FK nullable), `ai_paused`, `ai_paused_reason`, `ai_paused_at`, `locked_by_user_id`, `last_message_at`, `created_at`, `updated_at` |
| **`crm_messages`** | `id`, `conversation_id` (FK), `provider_message_id` (unique parcial), `direction` (`inbound|outbound`), `sender_type` (`customer|human_agent|ai_agent|automation|system`), `sender_user_id` (FK nullable), `message_type` (`text|template|interactive|image|document`), `content_text`, `template_name`, `delivery_status` (`queued|sent|delivered|read|failed`), `failure_reason`, `sent_at`, `delivered_at`, `created_at` |
| **`crm_internal_notes`** | `id`, `lead_id` (FK), `conversation_id` (FK nullable), `author_user_id` (FK), `note_text`, `created_at` |
| **`crm_templates`** | `id`, `name` (unique), `category` (`utility|marketing|support|remarketing`), `channel` (`whatsapp_cloud`), `meta_template_name`, `meta_language`, `meta_status` (`draft|pending|approved|rejected`), `body_text`, `variables_json`, `is_active`, `created_at`, `updated_at` |
| **`crm_contact_preferences`** | `id`, `lead_id` (FK unique), `whatsapp_opt_in` (`boolean`), `remarketing_opt_in` (`boolean`), `preferred_channel`, `consent_source`, `consent_updated_at`, `opt_out_at` |
| **`crm_suppression_list`** | `id`, `channel` (`whatsapp|email`), `identifier_hash` (unique por canal), `reason` (`user_opt_out|bounce|blocked|lgpd_erasure`), `source_event_id`, `created_at` |
| **`crm_automations`** | `id`, `name`, `description`, `trigger_event`, `wait_minutes`, `conditions_json`, `exclusions_json`, `actions_json`, `stop_conditions_json`, `max_runs_per_lead`, `cooldown_hours`, `is_active`, `created_by_user_id` (FK), `created_at`, `updated_at` |
| **`crm_automation_runs`** | `id`, `automation_id` (FK), `lead_id` (FK), `trigger_event_id`, `status` (`scheduled|waiting|cancelled_by_stop_condition|executed|skipped_suppression|failed`), `scheduled_for`, `executed_at`, `cancel_reason`, `attributed_conversion_at`, `created_at` |
| **`crm_integrations`** | `id`, `provider` (`meuatestado_core|meta_whatsapp_cloud|llm_gateway`), `status`, `config_public_json`, `secret_ref`, `last_healthcheck_at`, `created_at`, `updated_at` |
| **`crm_audit_logs`** | `id`, `actor_user_id` (FK nullable), `actor_type` (`user|system|ai|webhook`), `action`, `resource_type`, `resource_id`, `ip_hash`, `metadata_json`, `created_at` |
| **`crm_kb_articles`** | `id`, `slug` (unique), `category` (`services|pricing|plans|policies|faq|instructions|refunds|support`), `title`, `content_md`, `is_approved`, `version`, `updated_by_user_id`, `updated_at` (base de conhecimento da IA) |

---

## 5. Índices Críticos e Regras Transacionais

- **Índices obrigatórios:**
  - `ma_requests (cpf_hash, created_at DESC)`, `ma_requests (status, created_at DESC)`.
  - `ma_payments (request_id)`, `ma_payments (status, created_at DESC)`.
  - `ma_documents (token_hash)`, `ma_documents (document_code)`, `ma_documents (status)`.
  - `ma_outbox_events (delivery_status, next_retry_at)`.
  - `crm_leads (current_stage_id, updated_at DESC)`, `crm_leads (assigned_user_id, last_interaction_at DESC)`.
  - `crm_lead_events (lead_id, occurred_at DESC)`, `crm_messages (conversation_id, created_at ASC)`.
  - `crm_automation_runs (status, scheduled_for) WHERE status IN ('scheduled', 'waiting')`.
- **Transações obrigatórias:**
  1. Confirmação de pagamento (`ma_payments` → `paid` + `ma_requests` → `paid` + inserção em `ma_outbox_events` na mesma transação).
  2. Emissão/revogação de documento (`ma_documents` + `ma_outbox_events`).
  3. Mudança de estágio no pipeline (`crm_leads` + `crm_lead_events` + `crm_audit_logs`).
  4. Ingestão de webhook WhatsApp (`crm_messages` + `crm_conversations` + `crm_lead_events`).
