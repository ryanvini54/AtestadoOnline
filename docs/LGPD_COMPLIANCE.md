# Conformidade LGPD e Proteção de Dados — Meu Atestado 2.0

**Fase:** 1 — Documentação da Arquitetura Alvo  
**Data:** 17/12/2026  
**Referência Legal:** Lei nº 13.709/2018 (LGPD — especialmente Art. 5º II, Art. 7º, Art. 11 e Art. 18)  

---

## 1. Classificação de Dados e Minimização

| Categoria | Exemplos de Campos | Onde Reside | Pode ir ao CRM / Marketing? |
| :--- | :--- | :--- | :--- |
| **Dados Clínicos / Sensíveis (Art. 5º II)** | `cid`, `doenca`, sintomas, período médico, PDF clínico | Exclusivamente Core (`ma_requests`, `ma_documents`) | **NUNCA** |
| **PII Operacional / Identificação** | `cpf`, `dataNascimento`, endereço residencial | Exclusivamente Core (`ma_requests`, `ma_payments`) | **NUNCA** (CRM usa apenas `lead_id` e `request_ref`) |
| **Contato Comercial (Com Consentimento)** | `nome`, `whatsapp_e164`, `email`, `source`, `utm_*` | Core + CRM (`crm_leads`) | Sim, respeitando finalidade e opt-out |
| **Telemetria Pseudônima** | `session_hash` (SHA-256 de UUID), etapa do funil | Core (`ma_analytics_events`) | Apenas agregados / após consentimento |

---

## 2. Bases Legais por Fluxo

- **Execução da Solicitação e Processamento de Pagamento:** Execução de contrato / procedimentos preliminares a pedido do titular (Art. 7º, V) e cumprimento de obrigação legal/regulatória quando aplicável.
- **Analytics, Pixels (Meta, Google Ads, Utmify) e UTMs:** **Consentimento explícito** (Art. 7º, I), revogável a qualquer momento pelo banner de privacidade.
- **Comunicação de Recuperação / Remarketing:** **Consentimento / permissão específica de comunicação** verificada em `crm_contact_preferences`, com opt-out imediato e registro obrigatório em `crm_suppression_list`.
- **Proibição Absoluta:** É terminantemente proibido usar `cid`, `doenca` ou qualquer dado de saúde para segmentação de público, remarketing ou campanhas publicitárias (Art. 11).

---

## 3. Remediações Obrigatórias Identificadas na Fase 0

| Achado na Auditoria | Ação Obrigatória | Fase Planejada |
| :--- | :--- | :--- |
| Meta Pixel inicializado no `<head>` global de `__root.tsx` antes do consentimento e em `/validar/*` e admin | Remover script incondicional do `<head>`; carregar Meta Pixel somente após `analyticsConsent === "granted"` e fora de `/validar/*` e rotas administrativas | **Fase 2** |
| Histórico Git com `.env` no commit `c75a7e1` | Rotacionar todas as chaves de API e segredos na Vercel/provedores | **Fase 2** |
| `/validar/$token` exibindo CPF completo, CID e doença publicamente + texto falso de ICP-Brasil | Remover declaração falsa ICP-Brasil; minimizar/mascarar dados pessoais na tela pública; proteger contra enumeração; gerar verificação definitiva com token de alta entropia | **Fase 4** |
| Ausência de fluxo estruturado de exclusão/exportação (DSAR) além de revogação pontual | Implementar endpoints e fluxos administrativos para exportação e anonimização/exclusão conforme prazos legais | **Fase 12** |

---

## 4. Segurança Técnica e Controles de Acesso

1. **Criptografia:** TLS 1.2+ obrigatório em trânsito; armazenamento em repouso criptografado no Neon Postgres e Upstash Redis; segredos gerenciados exclusivamente via variáveis de ambiente da Vercel por ambiente (nunca em código ou repositório).
2. **Controle de Acesso (Least Privilege):**
   - CRM não tem acesso a dados médicos nem à tabela `ma_requests` completa.
   - IA de suporte recebe apenas mensagens da conversa atual e artigos aprovados da Base de Conhecimento (`crm_kb_articles`), sem acesso a CPF, histórico médico ou banco completo de pacientes.
3. **Retenção e Expurgo:**
   - Eventos pseudônimos de analytics (`ma_analytics_events`): retenção máxima de **60 dias** com limpeza automática.
   - Logs de auditoria (`ma_cid_audit_logs`, `ma_document_verification_logs`, `crm_audit_logs`): retenção controlada para rastreabilidade e investigação de incidentes, sem armazenar senhas, tokens em claro ou IPs brutos (usar `ip_hash`).
4. **Direitos do Titular (Art. 18 — DSAR):**
   - Procedimento documentado e operável no painel para **confirmação e exportação** dos dados cadastrais e **revogação/exclusão/anonimização** de dados de marketing/contato (preservando apenas o mínimo exigido por obrigação legal/fiscal em pagamentos).
