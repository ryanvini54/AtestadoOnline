# Guia Completo de Conexão — Meu Atestado 2.0 + CRM Independente

Este tutorial explica exatamente como conectar o **CRM (`crm-staging.meuatestado.co` / `crm.meuatestado.co`)** usando **o mesmo backend (Upstash Redis) e a mesma senha do Painel Admin (`ADMIN_PASSWORD`)** já configurados no projeto principal da Vercel (**`lc-hj` / Meu Atestado**), além de conectar o **WhatsApp** e o **Staging** sem dados falsos.

---

## 1. Reaproveitar o mesmo Backend e Senha do Meu Atestado

Você **não** precisa pagar outro banco de dados nem criar outra senha de administrador se já usa o **Upstash Redis** no projeto principal (`lc-hj`):

1. Acesse a [Vercel](https://vercel.com/) → selecione o time → abra o projeto **`lc-hj`**.
2. Vá em **Settings → Environment Variables**.
3. Copie estas **4 variáveis** que já existem aí para o projeto/ambiente do **CRM**:
   - `ADMIN_PASSWORD` → permite entrar no CRM usando **exatamente a mesma senha** do Painel Admin (`/MfcgzQhVNZkBWLL`), com e-mail `admin@meuatestado.co` (ou deixando o e-mail em branco).
   - `ADMIN_SESSION_SECRET` → usada para assinar o cookie HttpOnly do CRM (ou crie `CRM_SESSION_SECRET` com 64+ caracteres se preferir isolar sessões).
   - `UPSTASH_REDIS_REST_URL` e `UPSTASH_REDIS_REST_TOKEN` *(ou `KV_REST_API_URL` e `KV_REST_API_TOKEN`)* → o CRM grava todos os leads, pipeline e conversas reais na chave `meuatestado:crm-store-v1` dentro do **mesmo Redis**, junto com as chaves `meuatestado:pagamentos-v1`, `meuatestado:x1-sales-v1` e `meuatestado:outbox-events-v1`.

> **Importante:** Todos os ambientes começam com **0 leads, 0 conversas e R$ 0,00**. Os números só sobem quando clientes reais acessarem o site ou quando um atendente registrar um atendimento real.

---

## 2. Conectar Site/Admin (Core) ↔ CRM (Sincronização Automática)

Para que todo evento real do site (`/solicitar-atestado`, pagamento Pix aprovado, webhook da Cyberhub, geração de PDF e Venda X1) chegue ao CRM automaticamente:

### No projeto principal (`lc-hj`) na Vercel:
```env
FF_CRM_EVENTS="true"
CORE_CRM_WEBHOOK_URL="https://crm-staging.meuatestado.co/api/v1/crm/events/ingest"
CORE_CRM_WEBHOOK_SECRET="<gere-uma-chave-aleatoria-32-chars>"
CRM_API_INTERNAL_URL="https://crm-staging.meuatestado.co"
INTERNAL_API_TOKEN="<gere-outra-chave-aleatoria-32-chars>"
```

### No projeto/servidor do CRM:
Coloque exatamente os **mesmos** segredos:
```env
CORE_CRM_WEBHOOK_SECRET="<mesma-chave-acima>"
INTERNAL_API_TOKEN="<mesma-chave-interna-acima>"
CRM_FRONTEND_ORIGIN="https://crm-staging.meuatestado.co"
CRM_APP_URL="https://crm-staging.meuatestado.co"
```

*Como conferir se conectou:* entre no Painel Admin (`/MfcgzQhVNZkBWLL`) → aba **Integrações** → deve mostrar **Sincronização Core ↔ CRM: Conectado**, espelhando o mesmo número exibido em **Integrações** no CRM.

---

## 3. Conectar o WhatsApp (3 Modos Oficiais — Escolha 1)

O sistema nunca usa automação pirata de WhatsApp Web / QR Code (para evitar banimento do número). Você escolhe o modo oficial mais conveniente agora:

### Modo A — Click-to-Chat Oficial (`wa.me`) *(Recomendado hoje: R$ 0, sem Meta Business)*
Já vem ativado localmente. Basta configurar:
```env
WHATSAPP_MODE="click_to_chat"
WHATSAPP_BUSINESS_NUMBER="+5561982910554"
```
- No CRM, clique em **WhatsApp X1** na aba **Leads** ou no **Pipeline**, ou use **Scripts X1** na aba **WhatsApp** para abrir o WhatsApp Business direto com a mensagem preenchida e registrar a venda na aba **Vendas X1** do Admin.

### Modo B — Twilio WhatsApp Business (BSP Oficial — Automático sem depender do Facebook)
Se quiser envio/recebimento automático dentro do CRM **sem passar pelo bloqueio de dispositivo do Meta Developers**:
1. Crie uma conta na [Twilio](https://www.twilio.com/) → **Messaging → Try it out → Send a WhatsApp message**.
2. Copie **Account SID**, **Auth Token** e o **WhatsApp From** (`whatsapp:+14155238886` no Sandbox, ou seu número oficial aprovado).
3. Configure as variáveis no backend do CRM:
   ```env
   TWILIO_ACCOUNT_SID="AC..."
   TWILIO_AUTH_TOKEN="..."
   TWILIO_WHATSAPP_FROM="whatsapp:+14155238886"
   ```
4. No painel da Twilio (*Sandbox Settings → When a message comes in*), cole a URL do webhook (método **POST**):
   `https://SEU-DOMINIO-CRM/api/v1/crm/webhooks/whatsapp-twilio`

### Modo C — Meta WhatsApp Cloud API Direta *(Quando o Meta Developers liberar seu aparelho)*
1. Em `developers.facebook.com` → App Business → **WhatsApp → Configuração da API**.
2. Adicione no backend do CRM:
   ```env
   META_WA_ACCESS_TOKEN="EAA..."
   META_WA_APP_SECRET="..."
   META_WA_PHONE_NUMBER_ID="..."
   META_WA_VERIFY_TOKEN="crie-um-token-secreto"
   ```
3. Configure o Webhook no Meta Developers apontando para:
   `https://SEU-DOMINIO-CRM/api/v1/crm/whatsapp/webhook`

---

## 4. Opcional: Banco PostgreSQL (`DATABASE_URL`) para SQL Relacional

Se desejar ativar também o PostgreSQL relacional além do Redis (já existe a integração **Supabase Free Plan** `$0/mês` instalada no seu time da Vercel):
1. Na **Vercel → Integrations → Supabase → Create Database** (ou em [neon.tech](https://neon.tech/)).
2. Copie `DATABASE_URL` e `DATABASE_URL_UNPOOLED` para o ambiente **Preview / Staging**.
3. Rode as migrations versionadas na ordem:
   - `migrations/0001_initial_schema.up.sql`
   - `migrations/0002_x1_sales_and_financial.up.sql`

---

## 5. Checklist Antes de Liberar Staging → Produção

1. Rodar localmente após atualizar `.env.local` (ou via `vercel env pull .env.local`):
   ```bash
   npx tsc --noEmit
   npm test
   npm run build
   npm run crm:build
   npm run audit:master
   ```
2. Garantir que **`npm run audit:master`** acuse **`FAIL=0`** e **`BLOCKED=0`** (com o Upstash Redis ou `DATABASE_URL` preenchido).
3. Testar no domínio de Staging (`crm-staging.meuatestado.co` usando [crm/vercel.staging.json](file:///C:/Users/User/.gemini/antigravity/scratch/AtestadoOnline/crm/vercel.staging.json)):
   - Login no CRM com sua senha do Admin.
   - Gerar 1 solicitação de teste no Staging e conferir se o lead entrou com valores reais (`R$ 28,90` para 1 dia).
4. Só depois da sua validação explícita em Staging, promover as variáveis de **Preview/Staging** para **Production** (`crm.meuatestado.co`).
