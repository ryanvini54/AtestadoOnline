-- Migração 0002 — Gestão de Vendas X1, Reembolsos e Auditoria Financeira

CREATE TABLE IF NOT EXISTS ma_x1_sales (
  id TEXT PRIMARY KEY,
  lead_id TEXT NULL,
  customer_name TEXT NOT NULL,
  customer_phone_e164 TEXT NULL,
  customer_email TEXT NULL,
  customer_cpf_masked TEXT NULL,
  assigned_rep_id TEXT NOT NULL,
  assigned_rep_name TEXT NOT NULL,
  plan_days INTEGER NOT NULL,
  plan_label TEXT NOT NULL,
  original_price_cents INTEGER NOT NULL,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  final_amount_cents INTEGER NOT NULL,
  payment_method TEXT NOT NULL,
  payment_transaction_id TEXT NULL,
  payment_status TEXT NOT NULL CHECK (payment_status IN ('pending', 'confirmed', 'cancelled', 'refunded')),
  payment_proof_verified BOOLEAN NOT NULL DEFAULT FALSE,
  confirmed_at TIMESTAMPTZ NULL,
  refunded_at TIMESTAMPTZ NULL,
  refund_amount_cents INTEGER NOT NULL DEFAULT 0,
  refund_reason TEXT NULL,
  deductions_cents INTEGER NOT NULL DEFAULT 0,
  acquisition_source TEXT NOT NULL DEFAULT 'whatsapp_x1',
  whatsapp_conversation_id TEXT NULL,
  internal_notes TEXT NULL,
  origin TEXT NOT NULL DEFAULT 'manual_admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ma_x1_sales_txn_id
  ON ma_x1_sales (payment_transaction_id)
  WHERE payment_transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ma_x1_sales_lead_id ON ma_x1_sales (lead_id);
CREATE INDEX IF NOT EXISTS idx_ma_x1_sales_rep ON ma_x1_sales (assigned_rep_id);
CREATE INDEX IF NOT EXISTS idx_ma_x1_sales_status_created ON ma_x1_sales (payment_status, created_at DESC);

CREATE TABLE IF NOT EXISTS ma_financial_refunds (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('checkout', 'x1')),
  amount_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ma_financial_refunds_txn ON ma_financial_refunds (transaction_id);

CREATE TABLE IF NOT EXISTS ma_financial_audit_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ma_financial_audit_created ON ma_financial_audit_logs (created_at DESC);
