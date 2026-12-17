# Guia de Deploy, Ambientes e Liberação Controlada — Meu Atestado 2.0

**Fase:** 1 — Documentação da Arquitetura Alvo  
**Data:** 17/12/2026  

---

## 1. Topologia de Três Ambientes

| Ambiente | Propósito | Banco & Redis | Domínios / Projetos Vercel |
| :--- | :--- | :--- | :--- |
| **1. Development** | Desenvolvimento local (`localhost:8081` Core, porta dedicada CRM) | Postgres local/branch dev + fallback ou Redis dev | Localhost |
| **2. Staging** | Validação ponta a ponta com dados sintéticos e credenciais sandbox antes de produção | Branch/DB Staging isolado + Redis Staging | `staging.meuatestado.co` / Preview Vercel dedicada + `staging-crm.meuatestado.co` |
| **3. Production** | Tráfego real de clientes e operação | Neon Postgres Production + Upstash Redis Production | `www.meuatestado.co`, `painel.meuatestado.co` (`lc-hj`) + `crm.meuatestado.co` (novo projeto Vercel) |

**Regra de Segurança Operacional:** Nunca executar testes de automação, remarketing ou IA contra clientes reais em produção.

---

## 2. Matriz de Variáveis de Ambiente

### Core (`lc-hj`)
- **Obrigatórias Atuais:** `APP_URL`, `VITE_APP_URL` (alinhar para `https://www.meuatestado.co`), `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `VALIDACAO_SECRET`, `CYBERHUB_API_KEY`, `CYBERHUB_WEBHOOK_SECRET`, `GOOGLE_MAPS_API_KEY`, `UTMIFY_API_TOKEN`.
- **Novas (Fases 2–6):** `DATABASE_URL`, `DATABASE_URL_UNPOOLED` (migrations), `CORE_CRM_WEBHOOK_URL`, `CORE_CRM_WEBHOOK_SECRET`, `INTERNAL_API_TOKEN`, `FF_POSTGRES_DUAL_WRITE`, `FF_POSTGRES_PRIMARY`, `FF_VERIFICATION_V2`, `FF_CRM_EVENTS`.
- **A Descontinuar (Limpeza Fase 2):** `SIGILOPAY_PUBLIC_KEY`, `SIGILOPAY_SECRET_KEY`, `SIGILOPAY_WEBHOOK_TOKEN`, `UPSTASH_VECTOR_REST_URL`, `UPSTASH_VECTOR_REST_TOKEN`, `APICPF_API_KEY` (somente após confirmar que nada externo depende delas).

### CRM Independente (`crm.meuatestado.co` — Fases 6–11)
- `CRM_APP_URL`, `CRM_DATABASE_URL`, `CRM_REDIS_URL`, `CRM_REDIS_TOKEN`, `CRM_SESSION_SECRET`, `CORE_INTERNAL_API_URL`, `CORE_INTERNAL_API_TOKEN`, `CORE_CRM_WEBHOOK_SECRET`.
- Fase 8+: `META_WA_APP_SECRET`, `META_WA_VERIFY_TOKEN`, `META_WA_ACCESS_TOKEN`, `META_WA_PHONE_NUMBER_ID`, `META_WA_WABA_ID`.
- Fase 9+: `LLM_API_KEY`, `LLM_MODEL`.
- Feature Flags: `FF_WHATSAPP_CLOUD`, `FF_AI_SUPPORT`, `FF_REMARKETING_ENGINE`.

---

## 3. Feature Flags e Estratégia de Rollout

| Flag | Default Inicial | Função |
| :--- | :--- | :--- |
| `FF_POSTGRES_DUAL_WRITE` | `false` → `true` (Staging) | Grava no PostgreSQL em paralelo ao Redis durante backfill |
| `FF_POSTGRES_PRIMARY` | `false` | Passa leituras principais do Core ao PostgreSQL |
| `FF_VERIFICATION_V2` | `false` | Ativa tokens 256-bit, estados estendidos e UI independente em `/validar/$token` |
| `FF_CRM_EVENTS` | `false` | Ativa envio de eventos do Outbox para `crm.meuatestado.co` |
| `FF_WHATSAPP_CLOUD` | `false` | Ativa recepção/envio pela Meta Cloud API |
| `FF_AI_SUPPORT` | `false` | Ativa sugestões/respostas supervisionadas (inicia em modo sugestão antes de envio assistido) |
| `FF_REMARKETING_ENGINE` | `false` | Ativa disparos automáticos de recuperação após validação em Staging |

---

## 4. Pipeline de Release, Backups e Rollback

1. **Checklist Pré-Deploy:**
   - Executar `npx tsc --noEmit`, `npm run lint`, `npm test` e `npm run build`.
   - Aplicar migrations SQL em Staging primeiro (`up` + verificação de reversibilidade `down` em ambiente de teste).
   - Validar health check `GET /api/v1/health` (DB + Redis).
2. **Backups:**
   - Backups automáticos pontuais (PITR) do Neon Postgres antes de cada migration de produção.
   - Exportação snapshot das chaves Redis (`admin-v1`, `validacoes-v1`, `pagamentos-v1`, `pix-links-v1`, `convites-v1`) antes do cutover na Fase 2.
3. **Procedimento de Rollback:**
   - **Aplicação:** Rollback instantâneo de deployment via Vercel (`request_rollback` para o deployment `READY` anterior).
   - **Funcionalidade:** Desligar a Feature Flag correspondente (`true` → `false`) sem redeploy completo.
   - **Banco:** Executar `down` migration somente se compatível com dados gravados, ou restaurar snapshot PITR em caso de corrupção.

---

## 5. Configuração Independente de Staging do CRM (`crm-staging.meuatestado.co`)
- Arquivo dedicado criado em [crm/vercel.staging.json](file:///C:/Users/User/.gemini/antigravity/scratch/AtestadoOnline/crm/vercel.staging.json) com `main: false`, `staging: true` e header `X-Environment: staging-crm`.
- Ao provisionar o projeto CRM na Vercel para a branch `staging`, conectar o domínio `crm-staging.meuatestado.co` apontando exclusivamente para credenciais de Staging (`CRM_SESSION_SECRET`, `META_WA_*` sandbox, `CORE_CRM_WEBHOOK_SECRET` de teste).
- Deploy em produção (`crm.meuatestado.co` / `www.meuatestado.co`) **só pode ser autorizado após aprovação explícita**.
