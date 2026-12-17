# Integração WhatsApp — Estratégia Free-First e Relatório de Custos

**Fase:** 8 — Avaliação e Integração WhatsApp  
**Data:** 17/12/2026  

---

## 1. Avaliação das Opções Oficiais

| Opção | Custo Mensal de Plataforma | Viabilidade para Inbox + Automação | Decisão |
| :--- | :--- | :--- | :--- |
| **1. Meta WhatsApp Cloud API Direta (Graph API v21.0)** | **R$ 0,00 / mês** (sem intermediário BSP) | **Alta** — webhooks oficiais, templates aprovados, status de entrega (`sent`/`delivered`/`read`/`failed`) e API REST oficial | **Escolhida (Principal)** |
| **2. Provedores BSP / Plataformas Terceiras** (Twilio, Zenvia, 360dialog, etc.) | R$ 150 a R$ 800+/mês + markup por mensagem | Alta, porém adiciona custo fixo mensal e dependência desnecessária | Evitada inicialmente (free-first) |
| **3. WhatsApp Business App (Click-to-Chat `wa.me`)** | R$ 0,00 / mês | **Baixa** — apenas atendimento manual, sem webhooks de entrada nem automação | Mantida apenas como **fallback** no site público |

### Proibição Absoluta (Segurança e Estabilidade)
Não são aceitas em produção ferramentas não-oficiais de automação do WhatsApp Web, scraping de QR Code, sequestro de sessão de navegador ou bibliotecas que imitam sessão de usuário (risco de banimento do número e violação de segurança).

---

## 2. Transparência de Custos (Nunca Declarado como 100% Gratuito)

Embora não haja mensalidade de software intermediário ao integrar diretamente com a **Meta WhatsApp Cloud API**, a operação **possui custos variáveis de mensageria e infraestrutura**:

| Item de Custo | Política Oficial e Estimativa | Observação |
| :--- | :--- | :--- |
| **Taxa mensal da Cloud API** | **R$ 0,00 / mês** | API hospedada pela própria Meta |
| **Conversas de Serviço (iniciadas pelo cliente)** | **Gratuitas** (janela de atendimento de 24h) | Respostas humanas ou assistidas dentro das 24h após mensagem do cliente não geram tarifa de template |
| **Templates de Utilidade dentro da janela de 24h** | **Gratuitos** conforme política da Meta | Confirmações/atualizações dentro da janela ativa |
| **Templates de Marketing / Remarketing ou Utilidade fora da janela** | **Tarifação por mensagem entregue pela Meta** (tabela oficial Brasil em USD/BRL no Meta Business Suite) | Disparos ativos de remarketing ou templates fora da janela de 24h são cobrados diretamente pela Meta |
| **Hospedagem CRM + Banco** | Vercel (Hobby/Pro) + Neon Postgres + Upstash Redis | Custos conforme plano de infraestrutura da conta |

**Conclusão de Transparência:** Atendimento reativo dentro da janela de 24h aproveita a franquia gratuita da Meta, enquanto campanhas ativas e templates de remarketing possuem custo por mensagem cobrado pela Meta.

---

## 3. Segurança de Webhooks e Confiabilidade

- **Verificação inicial (`GET /api/v1/crm/whatsapp/webhook`):** Valida `hub.mode === "subscribe"` e `hub.verify_token === META_WA_VERIFY_TOKEN` via comparação segura, retornando `hub.challenge`.
- **Autenticação de eventos (`POST`):** Valida assinatura `X-Hub-Signature-256` (`sha256=<HMAC-SHA256(META_WA_APP_SECRET, rawBody)>`) com `timingSafeEqual`. Payloads não verificados são rejeitados com `401`.
- **Idempotência:** Cada mensagem inbound é deduplicada por `providerMessageId` (`wamid.*`); eventos repetidos retornam `200 OK` sem duplicar histórico nem disparar IA novamente.
- **Retries e Falhas:** Envios pela Graph API aplicam backoff em falhas transitórias (`5xx` / timeout) e registram `delivery_status = "failed"` + `failure_reason` no CRM em erros definitivos.

---

## 4. Credenciais Externas Necessárias para Ativação em Produção

Antes de habilitar `FF_WHATSAPP_CLOUD=true` em Staging/Produção, configurar na Vercel do CRM:
- `META_WA_APP_SECRET`
- `META_WA_VERIFY_TOKEN`
- `META_WA_ACCESS_TOKEN`
- `META_WA_PHONE_NUMBER_ID`
- `META_WA_WABA_ID`
