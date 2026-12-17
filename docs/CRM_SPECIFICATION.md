# Especificação do CRM Independente (`crm.meuatestado.co`)

**Fase:** 1 — Documentação da Arquitetura Alvo  
**Data:** 17/12/2026  

---

## 1. Identidade Visual e Separação de Aplicação (Regra 1.2)

- **Domínio:** `crm.meuatestado.co` (projeto Vercel independente do `lc-hj`, sem compartilhamento de bundle público).
- **Identidade Própria:** Interface operacional própria (sidebar fixa, paleta corporativa dedicada Slate/Indigo + badges operacionais sem copiar a landing page médica pública, componentes próprios, sistema de login próprio).
- **Comunicação:** Exclusivamente via API v1 documentada e webhooks HMAC assinados com o Meu Atestado Core (`www.meuatestado.co`).

---

## 2. Papéis e Matriz de Permissões (RBAC)

| Papel | Leads & Pipeline | Dados Clínicos | Inbox WhatsApp | IA & KB | Automações | Admin / Equipe |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`super_admin`** | Total | **Sem acesso** (isolado no Core) | Total | Total | Total | Total |
| **`manager`** | Total + Atribuição | **Sem acesso** | Total + Takeover | Editar KB + Aprovar | Criar/Pausar | Gerenciar equipe |
| **`sales_agent`** | Ver atribuídos / equipe + Mover estágio | **Sem acesso** | Responder / Takeover | Usar sugestões | Somente leitura | Não |
| **`support_agent`** | Ver atribuídos + Notas | **Sem acesso** | Responder / Takeover | Usar sugestões | Somente leitura | Não |
| **`auditor`** | Somente leitura | **Sem acesso** | Somente leitura | Somente leitura | Somente leitura + Logs | Ver Audit Logs |

---

## 3. Dashboard do CRM (Seção 6.1 — 100% Dados Reais)

Todos os 12 indicadores são calculados dinamicamente sobre consultas SQL em `crm_*` (proibido usar valores fixos/mockados em produção):
1. Total de leads (`COUNT` em `crm_leads`).
2. Novos leads (período selecionável).
3. Leads ativos (estágios não terminais com interação recente).
4. Leads aguardando contato (`new_lead` / `initial_contact` sem mensagem outbound).
5. Solicitações em andamento (`request_started` / `request_pending_completion`).
6. Solicitações abandonadas (`form.abandoned` sem conclusão posterior).
7. Solicitações concluídas (`request_completed`).
8. Solicitações com pagamento pendente (`payment_pending`).
9. Taxa de conversão (`converted / total_eligible * 100`).
10. Origens de leads (`source` + `acquisition_campaign`).
11. Conversas recentes (`crm_conversations` ordenadas por `last_message_at DESC`).
12. Atividade de automações (`crm_automation_runs` nas últimas 24h/7d).

---

## 4. Gestão de Leads e Pipeline Configurável (Seções 6.2–6.4)

### 4.1 Campos do Lead e Deduplicação
- Campos mantidos em `crm_leads`: ID, nome (quando fornecido), WhatsApp E.164 (quando fornecido), e-mail (quando fornecido), origem, campanha, criação, última interação, estágio atual, responsável, permissão/preferência de comunicação, status do cliente e referência protegida `core_request_ref` (sem `cid`, `doenca` ou `cpf`).
- **Regra de Deduplicação:** Match prioritário por `whatsapp_e164` normalizado; fallback por `email` (lowercase) quando WhatsApp ausente; conflitos geram vínculo de histórico sem duplicar contato.

### 4.2 Estágios Padrão do Pipeline (Configuráveis via `crm_pipeline_stages`)
1. `new_lead` — Novo lead
2. `initial_contact` — Contato inicial
3. `info_requested` — Informações do serviço solicitadas
4. `request_started` — Solicitação iniciada
5. `request_pending_completion` — Solicitação pendente de conclusão
6. `payment_pending` — Pagamento pendente
7. `request_completed` — Solicitação concluída
8. `closed` — Encerrado
9. `unsubscribed` — Descadastrado (opt-out)

Toda mudança (manual autorizada ou automática por evento verificado) grava entrada imutável em `crm_lead_events` e `crm_audit_logs`.

---

## 5. Inbox WhatsApp, Suporte Híbrido com IA e Remarketing (Seções 7–9)

1. **WhatsApp Oficial (Free-First):**
   - Prioridade para **Meta WhatsApp Cloud API direta** (sem mensalidade de intermediário; detalhamento de tarifas Meta na Fase 8).
   - Inbox com identificação de contato, histórico completo, atribuição, notas internas, status de entrega (`sent`/`delivered`/`read`/`failed`), templates oficiais aprovados e botão de **Takeover Humano**.
2. **IA Supervisionada (`ai_active` vs. `ai_paused`):**
   - Responde apenas dúvidas administrativas usando artigos aprovados de `crm_kb_articles` (serviços, preços, planos, políticas, FAQ, cadastro, reembolso, suporte).
   - Ao clicar em **Assumir conversa (Takeover)** ou quando o atendente envia mensagem manual, `ai_paused = true` é gravado atomicamente — a IA é silenciada imediatamente.
   - **Guardrails absolutos:** Nunca diagnostica, nunca recomenda tratamento, nunca garante emissão/aprovação médica, nunca inventa validade de documento.
3. **Motor de Automação & Analytics de Recuperação:**
   - Regras configuráveis (`Trigger` → `Wait` → `Checks` [pedido já concluído? permissão ativa? não está em `crm_suppression_list`? limite de frequência respeitado?] → `Action`).
   - Atribuição de recuperação exige pagamento confirmado (`payment.confirmed`) dentro da janela configurada após envio/entrega da mensagem de remarketing, nunca apenas pelo disparo da mensagem.
