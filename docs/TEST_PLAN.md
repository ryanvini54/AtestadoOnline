# Plano de Testes e Garantia de Qualidade — Meu Atestado 2.0

**Fase:** 1 — Documentação da Arquitetura Alvo  
**Data:** 17/12/2026  

---

## 1. Princípios de Teste

- **Zero Dados Reais em Testes:** Nunca executar testes automatizados, webhooks simulados ou disparos de WhatsApp/automação contra dados de clientes reais ou credenciais de produção.
- **Portões de Qualidade por Fase:** Nenhuma fase é considerada concluída sem `npx tsc --noEmit`, `npm run lint`, `npm run test:security` e os testes específicos da fase passando sem relaxar asserções.

---

## 2. As 6 Suítes Obrigatórias (Seção 12)

### 2.1 Regressão da Plataforma Existente (Fases 2, 3, 5, 13)
- Login administrativo (configuração ausente, senha correta/incorreta, rate limit, bloqueio sem Redis em prod).
- Criação de solicitação no funil, cálculo de preços (`precos-atestado.ts`), geração de prévia PDF e geração manual admin.
- Fluxo completo de pagamento Cyberhub (criação PIX, consulta, webhook assinado, idempotência, liberação de PDF final sem marca d'água).
- Links `/c/$slug` e `/pagar/$code` (janela de 25 min, projeção pública sem PII).
- **Verificação de Preservação Visual (Regra 1.1):** Comparação estrutural/DOM e snapshot visual das rotas `/solicitar-atestado` garantindo zero alteração de layout, cores, logo, tipografia e formulário.

### 2.2 Verificação Independente de Documentos (Fase 4)
- Documento `valid` com token novo de 256 bits e compatibilidade retroativa com tokens legados.
- Token inexistente (`not_found`) e formato inválido (`invalid`).
- Documento `revoked` (após ação administrativa de revogação).
- Documento `expired` (quando aplicável).
- Dados adulterados / falha de integridade ou assinatura inválida.
- Acesso não autorizado a endpoints de revogação/emissão.
- Consulta via QR Code e lookup manual.
- Proteção contra enumeração e brute force (rate limit por IP retornando `429`).

### 2.3 CRM Independente (Fases 6 e 7)
- Criação de lead a partir de evento e deduplicação por telefone/e-mail.
- Transições manuais e automáticas pelos 9 estágios do pipeline + gravação em `crm_lead_events` e `crm_audit_logs`.
- Atribuição de atendente e histórico completo de eventos.
- Enforcement de RBAC (ex.: `sales_agent` não altera automações; `auditor` apenas lê; nenhum papel lê dados clínicos).
- Ingestão de eventos idempotente + rejeição (`422`) de payloads contendo campos clínicos proibidos.

### 2.4 Integração WhatsApp Cloud API (Fase 8)
- Desafio `GET` de verificação e assinatura `X-Hub-Signature-256` no `POST` do webhook (rejeita assinatura ausente/inválida).
- Recepção de mensagem inbound, identificação de contato e criação de conversa.
- Envio de mensagem outbound e atualização de status (`sent` → `delivered` → `read`).
- Eventos duplicados de webhook (idempotência por `provider_message_id`).
- Falhas de entrega e lógica de retry com backoff.
- Takeover humano pausando imediatamente a IA (`ai_paused = true`).

### 2.5 Motor de Automação & Remarketing (Fases 10 e 11)
- Disparo após `form.abandoned` respeitando janela configurada de inatividade.
- Exclusão automática quando `request.completed` ou `payment.confirmed` ocorreu antes da execução.
- Bloqueio quando `has_recovery_consent === false` ou sem opt-in.
- Bloqueio imediato para leads em `crm_suppression_list` (`lead.unsubscribed`).
- Prevenção de duplicidade (`max_runs_per_lead`) e respeito ao cooldown/frequência.
- Atribuição correta de recuperação (mensagem enviada **sem** pagamento não conta como conversão).

### 2.6 Segurança Transversal (Contínua / Fase 12)
- Autenticação, expiração/revogação de sessão e RBAC em todas as rotas protegidas.
- Validação estrita de entrada com Zod; proteção contra SQL injection (queries parametrizadas 100%).
- Proteção XSS e CSRF (especialmente após adoção de cookies `HttpOnly`).
- Rate limiting em login, verificação e endpoints públicos.
- Varredura automatizada de exposição de segredos no bundle público (`dist/` / `.output/public/`).
- Auditoria automatizada garantindo que `cid`, `doenca` e `cpf` não vazam em respostas do CRM ou eventos de marketing.

---

## 3. Comandos Previstos

- Linha de base atual: `npm run test:security`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.
- A partir da Fase 2: expansão para `tests/` segmentados (`tests/regression/`, `tests/verification/`, `tests/crm/`, `tests/whatsapp/`, `tests/remarketing/`, `tests/security/`) executados via script unificado `npm test`.
