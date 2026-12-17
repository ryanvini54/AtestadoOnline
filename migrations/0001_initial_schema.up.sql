-- Meu Atestado 2.0 — Initial Schema (Core ma_* + Independent CRM crm_*)
-- Reversible migration (see 0001_initial_schema.down.sql)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- CORE TABLES (ma_*)
-- ============================================================================

CREATE TABLE IF NOT EXISTS ma_admin_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('super_admin', 'operator', 'medical_reviewer', 'auditor')),
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_admin_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES ma_admin_users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  ip_hash text,
  user_agent_hash text,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_cid_classifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  category_code text NOT NULL,
  category_name text NOT NULL,
  subcategory_name text NOT NULL,
  official_description text NOT NULL,
  lay_label text,
  source_name text NOT NULL,
  source_version text NOT NULL,
  source_updated_at date NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_cid_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cid_id uuid NOT NULL REFERENCES ma_cid_classifications(id) ON DELETE CASCADE,
  admin_user_id uuid REFERENCES ma_admin_users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('create', 'update', 'activate', 'deactivate', 'import')),
  diff_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_ref text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('draft', 'preview', 'payment_pending', 'paid', 'under_review', 'completed', 'cancelled')),
  modelo_pdf text NOT NULL DEFAULT 'hospital' CHECK (modelo_pdf IN ('hospital', 'meuatestado')),
  hospital_id text NOT NULL DEFAULT '',
  tipo_atestado text NOT NULL DEFAULT 'Atestado para Trabalho',
  cid_code text NOT NULL DEFAULT '',
  disease_label text NOT NULL DEFAULT '',
  start_date date,
  end_date date,
  arrival_time text,
  days_requested integer NOT NULL DEFAULT 1 CHECK (days_requested >= 0 AND days_requested <= 365),
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  patient_name text NOT NULL,
  cpf_digits text NOT NULL DEFAULT '',
  cpf_hash text NOT NULL DEFAULT '',
  birth_date date,
  phone_e164 text,
  email text,
  city text,
  uf text,
  recovery_consent_at timestamptz,
  recovery_revoked_at timestamptz,
  analytics_session_hash text,
  delivered_at timestamptz,
  final_pdf_generated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_pix_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  cpf_hash text NOT NULL,
  cpf_encrypted text,
  whatsapp_e164 text,
  uf text NOT NULL,
  days integer NOT NULL CHECK (days >= 1 AND days <= 365),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  payment_status text NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid')),
  active_order_id text,
  pix_generated_at timestamptz,
  paid_at timestamptz,
  created_by_admin_id uuid REFERENCES ma_admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL UNIQUE,
  request_id uuid REFERENCES ma_requests(id) ON DELETE SET NULL,
  pix_link_id uuid REFERENCES ma_pix_links(id) ON DELETE SET NULL,
  provider text NOT NULL DEFAULT 'cyberhub',
  provider_txn_id text NOT NULL UNIQUE,
  provider_external_id text,
  reference_code text,
  status text NOT NULL CHECK (status IN ('pending', 'paid', 'expired', 'failed', 'refunded')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  fee_cents integer NOT NULL DEFAULT 0,
  net_cents integer NOT NULL DEFAULT 0,
  emv text NOT NULL,
  qr_image text,
  products_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  tracking_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  analytics_consent boolean NOT NULL DEFAULT false,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_payment_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  order_id text,
  signature_valid boolean NOT NULL DEFAULT false,
  processed_status text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE TABLE IF NOT EXISTS ma_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  hospital_id text,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by_admin_id uuid REFERENCES ma_admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_code text NOT NULL UNIQUE,
  request_id uuid REFERENCES ma_requests(id) ON DELETE SET NULL,
  token_hash text NOT NULL UNIQUE,
  legacy_token text,
  status text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'revoked', 'expired')),
  issuer_name text NOT NULL,
  issuer_crm text NOT NULL,
  issuer_uf text,
  hospital_name text,
  integrity_sha256 text NOT NULL,
  signature_type text NOT NULL DEFAULT 'platform_hmac' CHECK (signature_type IN ('none', 'platform_hmac', 'icp_brasil')),
  signature_metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by_admin_id uuid REFERENCES ma_admin_users(id) ON DELETE SET NULL,
  revocation_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_document_verification_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid REFERENCES ma_documents(id) ON DELETE SET NULL,
  lookup_type text NOT NULL CHECK (lookup_type IN ('qr', 'code')),
  result_status text NOT NULL CHECK (result_status IN ('valid', 'revoked', 'expired', 'not_found', 'invalid', 'unavailable')),
  requester_ip_hash text,
  user_agent_hash text,
  verified_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_sales_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL,
  title text NOT NULL,
  content text NOT NULL,
  variables_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_favorite boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  current_version integer NOT NULL DEFAULT 1,
  created_by_admin_id uuid REFERENCES ma_admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_sales_template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES ma_sales_templates(id) ON DELETE CASCADE,
  version_number integer NOT NULL,
  content text NOT NULL,
  edited_by_admin_id uuid REFERENCES ma_admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, version_number)
);

CREATE TABLE IF NOT EXISTS ma_sales_template_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES ma_sales_templates(id) ON DELETE CASCADE,
  admin_user_id uuid REFERENCES ma_admin_users(id) ON DELETE SET NULL,
  used_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ma_outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id text NOT NULL,
  payload_json jsonb NOT NULL,
  delivery_status text NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'delivered', 'failed', 'dead_letter')),
  attempts integer NOT NULL DEFAULT 0,
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);

CREATE TABLE IF NOT EXISTS ma_analytics_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_hash text NOT NULL,
  path text NOT NULL,
  step text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- INDEPENDENT CRM TABLES (crm_*)
-- ============================================================================

CREATE TABLE IF NOT EXISTS crm_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('super_admin', 'manager', 'sales_agent', 'support_agent', 'auditor')),
  team_id uuid REFERENCES crm_teams(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  role text NOT NULL,
  description text NOT NULL DEFAULT '',
  UNIQUE (code, role)
);

CREATE TABLE IF NOT EXISTS crm_pipeline_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  position integer NOT NULL,
  is_terminal boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  auto_event_trigger text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_code text NOT NULL UNIQUE,
  name text,
  whatsapp_e164 text,
  email text,
  source text NOT NULL DEFAULT 'direct',
  acquisition_campaign text,
  current_stage_id uuid NOT NULL REFERENCES crm_pipeline_stages(id),
  assigned_user_id uuid REFERENCES crm_users(id) ON DELETE SET NULL,
  customer_status text NOT NULL DEFAULT 'lead' CHECK (customer_status IN ('lead', 'active', 'customer', 'inactive', 'unsubscribed')),
  last_interaction_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_leads_whatsapp_unique
  ON crm_leads (whatsapp_e164) WHERE whatsapp_e164 IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_leads_email_unique
  ON crm_leads (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS crm_lead_request_refs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  core_request_ref text NOT NULL UNIQUE,
  request_status_summary text NOT NULL,
  payment_status_summary text NOT NULL DEFAULT 'pending',
  days_requested integer,
  amount_cents integer,
  last_synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_lead_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL UNIQUE,
  lead_id uuid NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  source text NOT NULL,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  processing_status text NOT NULL DEFAULT 'processed' CHECK (processing_status IN ('received', 'processed', 'ignored', 'failed')),
  occurred_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  from_user_id uuid REFERENCES crm_users(id) ON DELETE SET NULL,
  to_user_id uuid NOT NULL REFERENCES crm_users(id) ON DELETE CASCADE,
  assigned_by_user_id uuid REFERENCES crm_users(id) ON DELETE SET NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  channel text NOT NULL DEFAULT 'whatsapp_cloud',
  external_phone_e164 text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waiting_human', 'ai_active', 'resolved', 'closed')),
  assigned_user_id uuid REFERENCES crm_users(id) ON DELETE SET NULL,
  ai_paused boolean NOT NULL DEFAULT false,
  ai_paused_reason text,
  ai_paused_at timestamptz,
  locked_by_user_id uuid REFERENCES crm_users(id) ON DELETE SET NULL,
  last_message_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES crm_conversations(id) ON DELETE CASCADE,
  provider_message_id text,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  sender_type text NOT NULL CHECK (sender_type IN ('customer', 'human_agent', 'ai_agent', 'automation', 'system')),
  sender_user_id uuid REFERENCES crm_users(id) ON DELETE SET NULL,
  message_type text NOT NULL DEFAULT 'text',
  content_text text NOT NULL,
  template_name text,
  delivery_status text NOT NULL DEFAULT 'queued' CHECK (delivery_status IN ('queued', 'sent', 'delivered', 'read', 'failed')),
  failure_reason text,
  sent_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_messages_provider_id
  ON crm_messages (provider_message_id) WHERE provider_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS crm_internal_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES crm_conversations(id) ON DELETE CASCADE,
  author_user_id uuid NOT NULL REFERENCES crm_users(id) ON DELETE CASCADE,
  note_text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  category text NOT NULL CHECK (category IN ('utility', 'marketing', 'support', 'remarketing')),
  channel text NOT NULL DEFAULT 'whatsapp_cloud',
  meta_template_name text,
  meta_language text NOT NULL DEFAULT 'pt_BR',
  meta_status text NOT NULL DEFAULT 'draft' CHECK (meta_status IN ('draft', 'pending', 'approved', 'rejected')),
  body_text text NOT NULL,
  variables_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_contact_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL UNIQUE REFERENCES crm_leads(id) ON DELETE CASCADE,
  whatsapp_opt_in boolean NOT NULL DEFAULT false,
  remarketing_opt_in boolean NOT NULL DEFAULT false,
  preferred_channel text NOT NULL DEFAULT 'whatsapp',
  consent_source text,
  consent_updated_at timestamptz,
  opt_out_at timestamptz
);

CREATE TABLE IF NOT EXISTS crm_suppression_list (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  identifier_hash text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('user_opt_out', 'bounce', 'blocked', 'lgpd_erasure')),
  source_event_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel, identifier_hash)
);

CREATE TABLE IF NOT EXISTS crm_automations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  trigger_event text NOT NULL,
  wait_minutes integer NOT NULL DEFAULT 30 CHECK (wait_minutes >= 0),
  conditions_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  exclusions_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  actions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  stop_conditions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  max_runs_per_lead integer NOT NULL DEFAULT 1,
  cooldown_hours integer NOT NULL DEFAULT 24,
  is_active boolean NOT NULL DEFAULT false,
  created_by_user_id uuid REFERENCES crm_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_automation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  automation_id uuid NOT NULL REFERENCES crm_automations(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  trigger_event_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('scheduled', 'waiting', 'cancelled_by_stop_condition', 'executed', 'skipped_suppression', 'failed')),
  scheduled_for timestamptz NOT NULL,
  executed_at timestamptz,
  cancel_reason text,
  attributed_conversion_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (automation_id, trigger_event_id)
);

CREATE TABLE IF NOT EXISTS crm_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'inactive',
  config_public_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  secret_ref text,
  last_healthcheck_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES crm_users(id) ON DELETE SET NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('user', 'system', 'ai', 'webhook')),
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text NOT NULL,
  ip_hash text,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_kb_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  category text NOT NULL CHECK (category IN ('services', 'pricing', 'plans', 'policies', 'faq', 'instructions', 'refunds', 'support')),
  title text NOT NULL,
  content_md text NOT NULL,
  is_approved boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_by_user_id uuid REFERENCES crm_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- PERFORMANCE INDEXES & DEFAULT SEEDS
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_ma_requests_cpf_created ON ma_requests (cpf_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ma_requests_status_created ON ma_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ma_payments_request ON ma_payments (request_id);
CREATE INDEX IF NOT EXISTS idx_ma_payments_status_created ON ma_payments (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ma_documents_status ON ma_documents (status);
CREATE INDEX IF NOT EXISTS idx_ma_outbox_pending ON ma_outbox_events (delivery_status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_ma_analytics_expires ON ma_analytics_events (expires_at);

CREATE INDEX IF NOT EXISTS idx_crm_leads_stage_updated ON crm_leads (current_stage_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_leads_assigned_last ON crm_leads (assigned_user_id, last_interaction_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_lead_events_lead_time ON crm_lead_events (lead_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_messages_conv_time ON crm_messages (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_crm_automation_runs_due ON crm_automation_runs (status, scheduled_for) WHERE status IN ('scheduled', 'waiting');

INSERT INTO crm_pipeline_stages (slug, name, position, is_terminal, auto_event_trigger)
VALUES
  ('new_lead', 'Novo lead', 1, false, 'lead.created'),
  ('initial_contact', 'Contato inicial', 2, false, NULL),
  ('info_requested', 'Informações solicitadas', 3, false, NULL),
  ('request_started', 'Solicitação iniciada', 4, false, 'form.started'),
  ('request_pending_completion', 'Pendente de conclusão', 5, false, 'form.abandoned'),
  ('payment_pending', 'Pagamento pendente', 6, false, 'payment.pending'),
  ('request_completed', 'Solicitação concluída', 7, true, 'request.completed'),
  ('closed', 'Encerrado', 8, true, NULL),
  ('unsubscribed', 'Descadastrado', 9, true, 'lead.unsubscribed')
ON CONFLICT (slug) DO NOTHING;
