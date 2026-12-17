# Catálogo de Eventos — Meu Atestado 2.0

**Fase:** 1 — Documentação da Arquitetura Alvo  
**Data:** 17/12/2026  

---

## 1. Envelope Canônico de Eventos

Todo evento emitido pelo Core ou gerado internamente no CRM segue o contrato único abaixo:

```json
{
  "event_id": "evt_01J...",
  "event_type": "form.abandoned",
  "occurred_at": "2026-12-17T03:55:00.000Z",
  "source": "meuatestado_core",
  "lead_ref": {
    "phone_e164": "+5511999999999",
    "email": "cliente@exemplo.com",
    "lead_id": null
  },
  "request_ref": "req_01J...",
  "metadata": {
    "step": 8,
    "days_requested": 2,
    "amount_cents": 2990,
    "has_recovery_consent": true
  },
  "processing_status": "pending"
}
```

### Regra Absoluta de Higienização Clínica (*Clinical Data Scrubbing*)

O produtor (`ma_outbox_events`) e o consumidor (`POST /api/v1/crm/events/ingest`) aplicam validação Zod estrita e uma **denylist recursiva** que **bloqueia o envio ou ingestão** caso qualquer chave contenha dados clínicos ou identificadores sensíveis:
- Chaves proibidas: `cid`, `cidCode`, `doenca`, `disease`, `diagnostico`, `diagnosis`, `cpf`, `cpfDigits`, `dataNascimento`, `birthDate`, `medico`, `crm`, `pdf`, `sintomasTextoLivre`.

---

## 2. Catálogo Completo de Eventos

| Evento | Origem | Disparo | Metadados Permitidos (Não-Clínicos) | Efeito no CRM / Automação |
| :--- | :--- | :--- | :--- | :--- |
| `lead.created` | Core / CRM | Primeiro contato identificado (etapa 4, `/c/$slug`, `/pagar/$code`, WhatsApp inbound) | `source`, `utm_*`, `has_recovery_consent` | Cria/deduplica `crm_leads` (estágio `new_lead`) |
| `lead.consent.updated` | Core / CRM | Alteração de consentimento de cookies/recuperação/opt-out | `analytics_consent`, `recovery_consent`, `marketing_opt_in` | Atualiza `crm_contact_preferences`; se revogado, cancela runs pendentes |
| `form.started` | Core | Início do funil (etapa 1 → 2) | `session_hash`, `utm_*`, `invite_slug?` | Telemetria de entrada (pseudônima se sem lead) |
| `form.step_completed` | Core | Avanço de etapa (1..9) | `step`, `session_hash`, `request_ref?` | Atualiza última etapa do funil; move para `request_started` / `request_pending_completion` |
| `form.abandoned` | Job / Core | Janela de inatividade configurável expirada sem conclusão | `last_step`, `inactivity_minutes`, `request_ref?` | Dispara workflows de remarketing elegíveis após revalidação |
| `checkout.started` | Core | Clique em "Gerar Pix" (etapa 9) ou abertura de `/pagar/$code` | `request_ref`, `order_id`, `amount_cents` | Move lead para `payment_pending` |
| `payment.pending` | Core | Cobrança PIX criada na Cyberhub | `order_id`, `request_ref`, `amount_cents`, `expires_at` | Registra cobrança pendente e agenda verificação |
| `payment.confirmed` | Core | Webhook `pix.in.confirmation` ou polling verificado no gateway | `order_id`, `request_ref`, `amount_cents`, `paid_at` | Move lead para `request_completed` / `converted`; **cancela automações de abandono** |
| `request.completed` | Core | PDF final gerado/entregue ao cliente | `request_ref`, `document_code`, `completed_at` | Atualiza referência protegida; marca conversão |
| `conversation.received` | CRM (WhatsApp) | Mensagem recebida via Meta Cloud API | `conversation_id`, `channel`, `message_id` | Abre/reabre conversa; aciona triagem IA (se não pausada) |
| `conversation.assigned` | CRM | Atribuição automática ou manual de atendente | `conversation_id`, `from_user_id`, `to_user_id` | Registra em `crm_assignments` e histórico |
| `message.sent` | CRM (WhatsApp) | Mensagem enviada via Cloud API | `conversation_id`, `message_id`, `sender_type`, `template_name?` | Registra status inicial de envio |
| `message.delivered` | CRM (WhatsApp) | Webhook de status Meta `delivered` / `read` | `conversation_id`, `message_id`, `status_at` | Atualiza métricas de entrega e atribuição |
| `message.failed` | CRM (WhatsApp) | Falha de envio ou erro webhook Meta | `conversation_id`, `message_id`, `error_code` | Marca falha, aciona retry controlado ou alerta |
| `lead.converted` | CRM | Lead conclui pagamento e pedido verificado | `request_ref`, `order_id`, `attributed_run_id?` | Contabiliza conversão e atribuição real de remarketing |
| `lead.unsubscribed` | CRM / Core | Opt-out explícito do cliente ("PARAR", botão, revogação) | `channel`, `reason` | Insere em `crm_suppression_list` e interrompe todas as automações |
| `document.issued` | Core | Emissão definitiva de documento verificável | `document_code`, `request_ref`, `issued_at` | Auditoria interna (sem dados clínicos) |
| `document.revoked` | Core | Revogação administrativa de documento | `document_code`, `revoked_at` | Auditoria interna |
| `document.verified` | Core | Consulta ao portal `/validar/$token` | `document_code`, `result_status`, `lookup_type` | Auditoria e detecção de abuso |

---

## 3. Garantias de Entrega, Idempotência e Anti-Falso-Abandono

1. **Outbox Transacional:** Eventos do Core são gravados em `ma_outbox_events` na mesma transação da mudança de estado, garantindo que nenhum pagamento confirmado deixe de notificar o CRM.
2. **Idempotência no Consumidor:** `crm_lead_events.event_id` possui índice `UNIQUE`. Reentregas do mesmo `event_id` retornam `200 OK` (`duplicate: true`) sem reexecutar pipelines ou automações.
3. **Retry com Backoff Exponencial:** Falhas temporárias na entrega Core → CRM seguem backoff (`10s`, `30s`, `2m`, `10m`, `30m`) até 5 tentativas antes de ir para `dead_letter` com alerta operacional.
4. **Revalidação Obrigatória de Abandono:** Antes de executar qualquer ação após a espera de `form.abandoned`, o motor do CRM consulta `GET /api/v1/internal/requests/:requestRef/summary`. Se `paymentStatus === "paid"` ou `status === "completed"`, ou se não houver permissão/houver opt-out, a execução é cancelada (`cancelled_by_stop_condition`).
