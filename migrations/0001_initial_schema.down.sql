-- Rollback for 0001_initial_schema.up.sql

DROP TABLE IF EXISTS crm_kb_articles;
DROP TABLE IF EXISTS crm_audit_logs;
DROP TABLE IF EXISTS crm_integrations;
DROP TABLE IF EXISTS crm_automation_runs;
DROP TABLE IF EXISTS crm_automations;
DROP TABLE IF EXISTS crm_suppression_list;
DROP TABLE IF EXISTS crm_contact_preferences;
DROP TABLE IF EXISTS crm_templates;
DROP TABLE IF EXISTS crm_internal_notes;
DROP TABLE IF EXISTS crm_messages;
DROP TABLE IF EXISTS crm_conversations;
DROP TABLE IF EXISTS crm_assignments;
DROP TABLE IF EXISTS crm_lead_events;
DROP TABLE IF EXISTS crm_lead_request_refs;
DROP TABLE IF EXISTS crm_leads;
DROP TABLE IF EXISTS crm_pipeline_stages;
DROP TABLE IF EXISTS crm_permissions;
DROP TABLE IF EXISTS crm_users;
DROP TABLE IF EXISTS crm_teams;

DROP TABLE IF EXISTS ma_analytics_events;
DROP TABLE IF EXISTS ma_outbox_events;
DROP TABLE IF EXISTS ma_sales_template_usage;
DROP TABLE IF EXISTS ma_sales_template_versions;
DROP TABLE IF EXISTS ma_sales_templates;
DROP TABLE IF EXISTS ma_document_verification_logs;
DROP TABLE IF EXISTS ma_documents;
DROP TABLE IF EXISTS ma_invites;
DROP TABLE IF EXISTS ma_payment_webhook_events;
DROP TABLE IF EXISTS ma_payments;
DROP TABLE IF EXISTS ma_pix_links;
DROP TABLE IF EXISTS ma_requests;
DROP TABLE IF EXISTS ma_cid_audit_logs;
DROP TABLE IF EXISTS ma_cid_classifications;
DROP TABLE IF EXISTS ma_admin_sessions;
DROP TABLE IF EXISTS ma_admin_users;
