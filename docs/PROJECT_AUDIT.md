# Auditoria Técnica Completa — Meu Atestado (`AtestadoOnline`)

**Data da auditoria:** 17/12/2026  
**Escopo:** Fase 0 — Auditoria técnica integral do repositório, arquitetura, armazenamento, integrações, segurança, LGPD, dívida técnica e configuração de produção antes de qualquer alteração de código.  
**Repositório:** `https://github.com/ryanvini54/AtestadoOnline` (checkout local em `main`, commit `231f96026e52fc328e79e83cd40f48fa0a4beefe`)  
**Projeto Vercel:** `lc-hj` (`prj_FRHWTD8oR5SbfObEUmKbBPFFCyst`, time `team_ZnbSM1NJFJx3vTezVDHF3Qpj`)  

---

## 1. Resumo Executivo e Escopo Inspecionado

A plataforma **Meu Atestado** é um monólito full-stack em **TanStack Start + React 19 + TypeScript + Vite + Nitro (preset Vercel)**, utilizando **Upstash Redis / Vercel KV** como único armazenamento persistente (com fallback local em arquivos JSON para desenvolvimento) e **Cyberhub PIX API v1.6.0** como gateway de pagamento ativo.

### Domínios e Deploy Verificados na Vercel (`lc-hj`)

| Domínio | Status na Vercel | Observação |
| :--- | :--- | :--- |
| `www.meuatestado.co` | Verificado (Produção) | Domínio principal ativo da aplicação |
| `meuatestado.co` | Verificado (Redirect `308`) | Redireciona permanentemente para `www.meuatestado.co` |
| `painel.meuatestado.co` | Verificado (Produção) | Aponta para o mesmo projeto `lc-hj`, sem roteamento específico por host no código |
| `crm.meuatestado.co` | **Inexistente** | Ainda não configurado na Vercel nem em DNS |

### Verificações Automatizadas de Linha de Base (Durante a Auditoria)

- `npm run test:security`: **24/24 testes passaram** (`tests/security.test.ts`).
- `npx tsc --noEmit`: **passou sem erros** (exit code `0`).
- **Cobertura de testes existente:** Restrita exclusivamente a `tests/security.test.ts`. Não existem suítes automatizadas de unidade para geração de PDF, funil, fluxos administrativos, links de pagamento ou E2E.

### Resolução Definitiva: CID vs. SID

Uma busca completa em todo o diretório `src/` não encontrou **nenhuma ocorrência do termo `sid` / `SID`**.  
O sistema utiliza exclusivamente **CID-10** através dos identificadores:
- Campo `cid` em `SolicitacaoAdmin`, `ValidacaoAtestado` e `SolicitacaoInput`.
- Validador `CID_REGEX = /^[A-Za-z]\d{2}(\.\d{1,2})?$/` e função `normalizarCid` em `src/lib/cid-categorias.ts` (reexportados por `src/lib/cid-opcoes.ts`).
- Lista fixa `MOTIVOS_SAUDE` (14 itens) em `src/lib/cid-categorias.ts`.

**Conclusão:** O termo "SID" mencionado operacionalmente corresponde ao campo **CID** (Classificação Internacional de Doenças). Os campos `cid` e contratos atuais **não** devem ser renomeados ou alterados para não quebrar solicitações, validações e geração de PDF existentes.

---

## 2. Arquitetura Existente

### 2.1 Stack Tecnológica Verificada (`package.json`, `vite.config.ts`, `vercel.json`)

| Camada | Tecnologia / Versão Verificada |
| :--- | :--- |
| Runtime Node (Vercel & `engines`) | `node` `24.x` |
| Framework Full-Stack / SSR | `@tanstack/react-start` `^1.170.1` + `@tanstack/react-router` `^1.170.16` |
| Bundler & Nitro Adapter | `vite` `^8.0.16` + `nitro` `3.0.260603-beta` (`preset: "vercel"`) |
| UI & Estilização | `react` `^19.2.0`, `tailwindcss` `^4.2.1` (`@tailwindcss/vite`), Radix UI, `lucide-react`, `recharts` `^2.15.4` |
| Linguagem & Validação | `typescript` `^5.8.3`, `zod` `^4.6.7`, `react-hook-form` `^7.71.2` |
| Persistência | `@upstash/redis` `^1.38.0` (REST API) |
| Documentos & QR | `pdf-lib` `^1.17.1`, `pdfjs-dist` `^6.1.200`, `qrcode` `^1.5.4` |
| Gerenciadores de pacotes | `package-lock.json` e `bun.lock` presentes simultaneamente no repositório |

### 2.2 Arquitetura Frontend (`src/routes/`, `src/components/`, `src/styles/`)

O roteamento é baseado em arquivos via TanStack Router (`src/routeTree.gen.ts`):

| Rota | Arquivo | Função |
| :--- | :--- | :--- |
| `/` | `src/routes/index.tsx` | Redireciona imediatamente (`beforeLoad`) para `/solicitar-atestado` |
| `/solicitar-atestado` | `src/routes/solicitar-atestado.index.tsx` | Funil público completo em 10 etapas (2.485 linhas) |
| `/solicitar-atestado/$step` | `src/routes/solicitar-atestado.$step.tsx` | Redireciona para `/solicitar-atestado?stage=<n>&i=<token>` |
| `/c/$slug` | `src/routes/c.$slug.tsx` | Resolve link personalizado salvo no admin e redireciona com token `?i=` |
| `/pagar/$code` | `src/routes/pagar.$code.tsx` | Checkout PIX direto X1 criado pelo painel admin (370 linhas) |
| `/validar/$token` | `src/routes/validar.$token.tsx` | Portal público de consulta/validação de atestado (179 linhas) |
| `/MfcgzQhVNZkBWLL` | `src/routes/MfcgzQhVNZkBWLL.tsx` | Painel administrativo operacional completo (2.206 linhas) |
| `/MfcgzQhVNZkBWLL/pdf/$id` | `src/routes/MfcgzQhVNZkBWLL.pdf.$id.tsx` | Visualizador seguro de PDF final do cliente para o admin |

**Persistência no navegador:**
- `localStorage["atestado-funnel-v4"]`: estado do formulário, clínicas consultadas e etapa atual.
- `sessionStorage["atestado-funnel-preview-img-v4"]`: imagem JPEG/PNG da prévia renderizada via `pdfjs-dist`.
- `sessionStorage["meuatestado-admin-session"]`: token HMAC de sessão administrativa.
- `localStorage["meuatestado:analytics-consent:v1"]` e `localStorage["meuatestado:utms-v1"]`: consentimento (60 dias) e UTMs capturadas.
- Cookie `ma_analytics_id`: UUID pseudônimo criado apenas após consentimento.

**Regra 1.1 (Preservação Visual):** Os arquivos públicos (`src/routes/solicitar-atestado.index.tsx`, `src/styles/funnel.css`, `src/styles.css`, `DoctorMascot.tsx`, `SalesPopup.tsx`, `WhatsAppFloatingButton.tsx`) mantêm a identidade visual protegida e não devem ser redesenhados.

### 2.3 Arquitetura Backend (`src/lib/*.functions.ts`, `src/routes/api.*`, `src/server.ts`)

- **Server Functions (`createServerFn`):**
  - `src/lib/atestado.functions.ts`: `gerarPreview`, `obterValidacao`.
  - `src/lib/pagamento.functions.ts`: `criarPagamentoPix`, `consultarPagamentoPix`, `baixarPdfAposPagamento`.
  - `src/lib/link-pagamento.functions.ts`: `adminCriarLinkPagamento`, `adminListarLinksPagamento`, `obterLinkPagamentoPublico`, `gerarPixDoLink`, `consultarStatusLinkPagamento`.
  - `src/lib/admin.functions.ts`: `adminLogin`, `adminDashboard`, `adminGerarPdfFinal`, `adminMarcarStatus`, `adminExcluirLead`, `adminRevogarConsentimento`, `adminRegistrarAcesso`, `adminRemoverSessaoAnalytics`, `adminCriarManual`.
  - `src/lib/convite.functions.ts`: `adminSalvarConvite`, `adminListarConvites`, `obterConviteSlug`.
  - `src/lib/clinicas.functions.ts`: `buscarClinicas` (Geocoding + Google Places API v1 para unidades Unimed).
  - `src/lib/sigilo-checkout.functions.ts`: endpoints stub retornando `"Integração SigiloPay desativada."`.
- **Rotas HTTP de Servidor:**
  - `POST /api/webhooks/pagamento` (`src/routes/api.webhooks.pagamento.ts`): recebe evento `pix.in.confirmation` da Cyberhub.
  - `POST /api/webhooks/sigilopay` (`src/routes/api.webhooks.sigilopay.ts`): retorna `410 Gone` (desativado).
  - `GET /sitemap.xml` (`src/routes/sitemap[.]xml.ts`): expõe apenas `https://www.meuatestado.co/solicitar-atestado`.
- **Runtime Entry & Tratamento de Erros:**
  - `src/server.ts` intercepta respostas JSON 500 engolidas pelo `h3` (`{"unhandled":true,"message":"HTTPError"}`) e substitui por HTML de erro via `renderErrorPage()`.
  - `src/start.ts` aplica `errorMiddleware` global para requisições SSR.
  - `vite.config.ts` configura proteção de importação (`**/server/**`) e leitura de `.env` em dev.

### 2.4 Autenticação e Autorização

- **Login Administrativo (`src/lib/admin-auth.ts`, `src/lib/admin-store.ts`):**
  - Autenticação baseada em senha única compartilhada (`ADMIN_PASSWORD`, mínimo 12 caracteres em produção) comparada via hash SHA-256 com `timingSafeEqual`.
  - Sessão stateless assinada com HMAC-SHA256 (`ADMIN_SESSION_SECRET`, mínimo 32 bytes), validade fixa de **7 dias**, payload `{ exp }`, trafegada no corpo JSON de cada `createServerFn` a partir de `sessionStorage`.
  - Rate limit (`src/lib/admin-login-rate-limit.ts`): máximo **5 tentativas falhas por IP** em janela de **15 minutos** via Redis (`meuatestado:admin-login:<sha256(ip)>:<bucket>`). Falha fechado em produção se Redis estiver ausente.
- **Autorização (RBAC):** **Inexistente.** Não há usuários individuais, papéis (`admin`, `atendente`, `médico`, `auditor`), permissões granulares ou revogação de sessão no servidor.

### 2.5 Variáveis de Ambiente (Verificadas na Vercel `lc-hj` — sem exposição de valores)

| Variável | Targets Vercel | Status de Uso no Código |
| :--- | :--- | :--- |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL` | `production`, `preview` | Ativas (`src/lib/redis.ts` prioriza `KV_REST_API_URL` + `KV_REST_API_TOKEN`) |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `production`, `preview` | Fallback configurado em `src/lib/redis.ts` |
| `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET` | `production`, `preview` | Ativas para autenticação admin |
| `VALIDACAO_SECRET` | `production`, `preview` | Ativa para links legados assinados (`src/lib/validacao-store.ts`) |
| `CYBERHUB_API_KEY`, `CYBERHUB_WEBHOOK_SECRET` | `production`, `preview` | Ativas para PIX e webhook Cyberhub |
| `GOOGLE_MAPS_API_KEY` | `production`, `preview` | Ativa para busca de unidades Unimed |
| `UTMIFY_API_TOKEN` | `production`, `preview` | Ativa para envio server-side de pedidos à Utmify |
| `APP_URL`, `VITE_APP_URL` | `production`, `preview` | Configuradas; código usa fallback legado `meuatestado.xyz` se ausentes |
| `SIGILOPAY_PUBLIC_KEY`, `SIGILOPAY_SECRET_KEY`, `SIGILOPAY_WEBHOOK_TOKEN` | `production`, `preview` | **Legadas / Inativas** (SigiloPay desativado) |
| `UPSTASH_VECTOR_REST_URL`, `UPSTASH_VECTOR_REST_TOKEN` | `production`, `preview` | **Não utilizadas** no código atual |
| `APICPF_API_KEY` | `production` | **Não utilizada** no código atual |
| `UTMIFY_API_TOKEN_GOOGLE` | *Ausente na Vercel* | Listada em `.env.example`, ausente na Vercel |

### 2.6 Logging, Monitoramento e Tratamento de Erros

- Logs utilizam apenas `console.error` / `console.warn` sem formato estruturado, sem `requestId`/`correlationId` e sem integração com ferramenta de observabilidade/alertas.
- `src/lib/error-capture.ts` usa uma variável global única (`lastCapturedError` com TTL de 5s) para recuperar exceções engolidas pelo `h3`. Em requisições concorrentes no mesmo worker serverless, um erro da requisição A pode ser atribuído à requisição B.
- `src/lib/error-page.ts` retorna HTML genérico em **inglês** (`"This page didn't load"`), inconsistente com a plataforma em português.

---

## 3. Inventário de Funcionalidades Existentes

1. **Funil Público de Solicitação (`/solicitar-atestado`):**
   - **Etapa 1:** Landing com apresentação, benefícios, etapas, botão CTA e botão de retomada (`resumeStep` via `localStorage`).
   - **Etapa 2:** Seleção de motivo de saúde (`MOTIVOS_SAUDE` com 14 opções) ou texto livre (`Outro motivo` → CID `R69`).
   - **Etapa 3:** Endereço com consulta automática ViaCEP no cliente.
   - **Etapa 4:** Dados pessoais (CPF validado algoritmicamente, nome, data de nascimento, e-mail, telefone); dispara `trackGoogleLeadConversion()`.
   - **Etapa 5:** Quantidade de dias (`PLANOS_DIAS`: 1, 2, 3, 4, 5, 6, 7, 10, 15 ou personalizado 1–365) com preço calculado em `precos-atestado.ts`.
   - **Etapa 6:** Datas (início ≥ hoje local, cálculo automático de fim) e horário de preferência.
   - **Etapa 7:** Seleção de hospital (`HOSPITALS`: São Camilo, UBS, Hapvida, Unimed, SUS, UPA). Se Unimed, busca clínicas próximas via Google Places (`buscarClinicas`). Dispara `gerarPreview` com animação mínima forçada de **5.400 ms** (`MIN_EMIT_DURATION_MS`) + 870 ms de conclusão.
   - **Etapa 8:** Exibição da prévia renderizada como imagem (`pdfjs-dist`) a partir do PDF com marca d'água `"PRÉVIA"`.
   - **Etapa 9:** Checkout PIX com dois order bumps (`ORDER_BUMP_QR` R$ 9,99 e `ORDER_BUMP_PACOTE3` R$ 39,00), checkbox de ciência médica (`aceitaCienteMedico`, iniciado como `true`), geração de PIX via Cyberhub, polling automático a cada 3,5s e botão de WhatsApp (`(61) 98291-0554` / `Dra. Julia Strovit`).
   - **Etapa 10:** Confirmação do pagamento e botão para download do PDF final sem marca d'água (`baixarPdfAposPagamento`).
2. **Motor de Precificação (`src/lib/precos-atestado.ts`):**
   - 1 dia = R$ 19,90; dias 2 e 3 = +R$ 10,00/dia; dia 4 em diante = +R$ 9,00/dia.
   - Order bumps: `Verificação digital por QR Code` (+R$ 9,99) e `Pacote com 3 avaliações` (+R$ 39,00).
   - Recálculo feito no servidor em `criarPagamentoPix`.
3. **Geração de PDF e Médicos (`src/lib/atestado-pdf.ts`, `src/lib/medico-atestado.ts`):**
   - Dois templates PDF base64 embutidos no código (`TEMPLATE_PDF_B64` para Unimed; `TEMPLATE_OUTROS_PDF_B64` para demais hospitais e modelo `"meuatestado"`).
   - Dois médicos estáticos hardcoded: `Dr(a). WALTER HARUAN I` (CRM `17514`) para Unimed e `Dra. Helena Cristina Amorim Prado` (CRM `197965`) para os demais.
   - Limpa metadados do `pdf-lib` e grava `Producer: "Meu Atestado — https://meuatestado.xyz"`.
   - Sempre desenha o QR Code de validação quando `validacaoUrl` é passado (tanto na prévia quanto no PDF final e manual).
4. **Validação de Atestado (`/validar/$token`):**
   - Aceita token curto (`randomBytes(7).toString("base64url")`) consultado no Redis ou fallback via `SolicitacaoAdmin`, e tokens legados assinados com HMAC (`VALIDACAO_SECRET`).
   - Exibe dados completos do atestado e afirma certificação ICP-Brasil.
5. **Links Personalizados (`/c/$slug`):**
   - Admin cria slugs amigáveis pré-preenchidos com hospital, nome, CPF, nascimento, cidade, UF, telefone e e-mail.
   - Inclui parser de texto colado do WhatsApp (`parseColaCliente`).
6. **Links de Pagamento X1 (`/pagar/$code`):**
   - Admin gera link curto `/pagar/<code>` com nome, CPF, WhatsApp, dias, valor opcional e UF.
   - Cliente gera cobrança PIX sob demanda na Cyberhub (reaproveitada por janela de 25 minutos via `PIX_REUSE_WINDOW_MS`), com polling a cada 4 segundos e botão WhatsApp pós-pagamento.
7. **Painel Administrativo (`/MfcgzQhVNZkBWLL` e `/MfcgzQhVNZkBWLL/pdf/$id`):**
   - KPIs (clientes, hoje, pagos, entregues, sessões, inativas >30 min, faturamento bruto/hoje, ticket médio), gráficos (faturamento 14 dias e funil 10 etapas via Recharts), origens UTM e últimas etapas inativas.
   - 5 abas: `Clientes` (busca, filtro, modal de detalhes, visualizar/baixar PDF, marcar status, excluir, revogar consentimento), `Link cliente`, `Link pagar`, `Criar manual` (gera PDF final imediato) e `Triagem` (últimos 400 eventos anônimos).

---

## 4. Armazenamento de Dados e Relacionamentos

Atualmente **não há banco de dados relacional (SQL), nem schema versionado, nem migrations, nem transações ACID, nem chaves estrangeiras**. Todos os dados residem em **7 chaves principais no Upstash Redis / Vercel KV** (`src/lib/redis.ts`):

| Chave Redis | Estrutura | Store | Limite / Retenção | Padrão de Escrita |
| :--- | :--- | :--- | :--- | :--- |
| `meuatestado:admin-v1` | JSON único `{ solicitacoes: SolicitacaoAdmin[], acessos: [] }` | `admin-store.ts` | Máx. `2.000` registros (corte FIFO) | Read-modify-write integral (`GET` + `SET`) |
| `meuatestado:analytics-v1` | JSON único `AcessoAdmin[]` | `admin-store.ts` | Máx. `20.000` eventos, TTL `60 dias` | Read-modify-write integral (`GET` + `SET`) |
| `meuatestado:validacoes-v1` | JSON único `{ byToken: Record<string, ValidacaoAtestado> }` | `validacao-store.ts` | Máx. `2.000` tokens (remove os mais antigos) | Read-modify-write integral (`GET` + `SET`) |
| `meuatestado:pagamentos-v1` | JSON único `{ byOrder, byTxn }` | `pagamento-store.ts` | Sem limite nem TTL (crescimento infinito) | Read-modify-write integral (`GET` + `SET`) |
| `meuatestado:convites-v1` | Hash Redis (`slug` → JSON) | `convite-store.ts` | Sem limite | **`redis.del` seguido de `redis.hset` completo** |
| `meuatestado:pix-links-v1` | Hash Redis (`code` → JSON) | `link-pagamento-store.ts` | Sem limite | Atômico por campo (`HGET` / `HSET`) |
| `meuatestado:checkout-links-v1` | Hash Redis (`code` → JSON) | `sigilo-checkout-store.ts` | Legado (desativado) | `HGETALL` / `HSET` |

**Chaves efêmeras auxiliares:**
- `meuatestado:admin-login:<sha256(ip)>:<bucket>`: contador de tentativas de login (TTL ~30 min).
- `meuatestado:pagamentos-v1:confirmation-lock:<orderId>`: lock distribuído `NX EX 120` com liberação via script Lua.

### Relacionamentos Implícitos (Sem Integridade Referencial)

- `SolicitacaoAdmin` ↔ `PagamentoRegistro`: **Não existe `solicitacaoId` gravado no pagamento** (`solicitacaoHint` existe no tipo, mas nunca é preenchido). A conciliação pós-pagamento depende de `marcarPagoPorCpf(cpf)`, que busca a solicitação mais recente em `preview` com o mesmo CPF.
- `SolicitacaoAdmin` ↔ `ValidacaoAtestado`: Vínculo frouxo pela string `tokenValidacao` (ou fallback por CPF + nome).
- `PixLinkRecord` ↔ `PagamentoRegistro`: Vínculo por `orderId` no link e `pixLinkCode` no pagamento.

---

## 5. Mapa de Integrações

| Integração | Direção | Finalidade | Implementação Atual |
| :--- | :--- | :--- | :--- |
| **Cyberhub PIX v1.6.0** | Outbound + Inbound Webhook | Criação/consulta de cobrança PIX e confirmação via `pix.in.confirmation` | `payment-gateway.ts`, `api.webhooks.pagamento.ts`, `payment-webhook-security.ts` (HMAC-SHA256 + consulta remota + lock Redis) |
| **SigiloPay** | Legado (Desativado) | Checkout antigo | `api.webhooks.sigilopay.ts` retorna `410`; functions retornam mensagem de desativado |
| **Google Maps & Places v1** | Outbound (Server) | Geocoding de CEP/endereço e busca de unidades Unimed | `clinicas.functions.ts` (`GOOGLE_MAPS_API_KEY`) |
| **ViaCEP** | Outbound (Browser) | Preenchimento automático de endereço na etapa 3 | `solicitar-atestado.index.tsx` |
| **Utmify** | Browser + Outbound Server | Captura de UTMs/pixel e envio de pedidos `waiting_payment`/`paid` | `tracking-pixels.tsx` (incluindo script ofuscado) e `utmify.ts` (`UTMIFY_API_TOKEN`) |
| **Meta Pixel (`1210583617963577`)** | Browser | `PageView`, `InitiateCheckout`, `Purchase`, eventos customizados | `__root.tsx` (`<head>` global) e `tracking-pixels.tsx` |
| **Google Ads (`AW-18353960781`)** | Browser | `page_view`, conversão de lead e compra | `tracking-pixels.tsx` (condicionado a consentimento) |
| **WhatsApp** | Deep link (`wa.me`) | Botão flutuante e envio manual de comprovante/atendimento | `WhatsAppFloatingButton.tsx`, `pagamento-pix.ts`, `MfcgzQhVNZkBWLL.tsx` (**sem Cloud API**) |
| **Upstash Redis / Vercel KV** | Outbound (Server) | Persistência principal, rate limit e locks | `redis.ts` |
| **Vercel Web Analytics** | Plataforma | Telemetria de tráfego na Vercel | Habilitado no projeto `lc-hj` |

---

## 6. Riscos de Segurança, Conformidade e LGPD (Priorizados)

| Severidade | Achado | Evidência no Código / Git | Impacto / Risco |
| :--- | :--- | :--- | :--- |
| 🔴 **Crítica** | **Declaração falsa de assinatura ICP-Brasil / MP 2200-2/2001** | `src/routes/validar.$token.tsx:148-171` | A página pública afirma que o documento foi *"assinado digitalmente com certificado ICP-Brasil amparado pela Medida Provisória 2200-2/2001"*, porém não há assinatura ICP-Brasil nem PKI; apenas registro em Redis / token HMAC próprio. |
| 🔴 **Crítica** | **Arquivo `.env` rastreado no histórico Git** | `git log` commits `c75a7e1` (`A .env`) e `4a1aadd` (`D .env`) | Segredos eventualmente presentes em `c75a7e1` permanecem no histórico Git e exigem rotação imediata + avaliação de limpeza de histórico. |
| 🔴 **Crítica** | **Exposição pública de dados clínicos e PII em `/validar/$token` sem rate limit nem revogação** | `src/routes/validar.$token.tsx`, `validacao-store.ts`, `atestado.functions.ts` | URL pública exibe nome, **CPF completo sem máscara**, **CID** e **doença** a qualquer pessoa com token de apenas 7 bytes (`randomBytes(7)` = ~56 bits), sem rate limiting, sem estado de revogação, sem trilha de auditoria de validação e gerado já na **prévia** (antes do pagamento). |
| 🟠 **Alta** | **Meta Pixel viola consentimento LGPD e executa em rotas sensíveis** | `src/routes/__root.tsx:122-133`, `src/lib/tracking-pixels.tsx:204-215` | Commit `586e489` injetou `META_PIXEL_INIT_SCRIPT` incondicionalmente no `<head>` de todas as páginas (antes do aceite de cookies, inclusive em `/validar/$token` e `/MfcgzQhVNZkBWLL`), e `trackMetaEvent` não checa `hasAnalyticsConsent()`. |
| 🟠 **Alta** | **Autenticação admin única compartilhada, sem RBAC e sem revogação** | `src/lib/admin-store.ts`, `src/lib/admin-auth.ts`, `MfcgzQhVNZkBWLL.tsx` | Uma única `ADMIN_PASSWORD` para toda a equipe; tokens válidos por 7 dias sem logout no servidor; ausência de papéis/permissões; exposição de CID/doença/CPF para qualquer operador logado. |
| 🟠 **Alta** | **Escritas não-atômicas em Redis e descarte silencioso de dados** | `admin-store.ts`, `validacao-store.ts`, `pagamento-store.ts`, `convite-store.ts` | `GET` + `SET` do JSON inteiro causa perda de atualizações concorrentes; `convite-store.ts` faz `redis.del` antes de `redis.hset` (risco de perda total se falhar no meio); `MAX_VALIDACOES = 2000` apaga QR codes válidos emitidos anteriormente; `MAX_SOLICITACOES = 2000` descarta clientes antigos. |
| 🟡 **Média** | **Script de terceiros ofuscado com XOR + Base64** | `src/lib/tracking-pixels.tsx:112` | O loader `utmify-pixel` decodifica código via `atob` + XOR em runtime, dificultando auditoria de segurança e configuração de CSP estrita. |
| 🟡 **Média** | **Conciliação de pagamento frágil por CPF** | `src/lib/pagamento.functions.ts:374-380`, `admin-store.ts:429` | Falta de `solicitacaoId` explícito no pedido PIX pode associar o pagamento ao pedido errado quando um mesmo CPF possui múltiplas prévias. |
| 🟡 **Média** | **Referências hardcoded a domínio legado e médicos estáticos** | `atestado-pdf.ts`, `admin.functions.ts`, `atestado.functions.ts`, `medico-atestado.ts`, `.env.example` | Domínio legado `meuatestado.xyz` ainda aparece em metadados do PDF e fallbacks; CRMs/nomes médicos são fixos em código sem cadastro/governança. |
| 🟡 **Média** | **Problemas confirmados de conversão e integridade comercial (Fase 2)** | `solicitar-atestado.index.tsx`, `precos-atestado.ts`, `SalesPopup.tsx` | (1) Refresh na etapa 9/10 perde `pixOrderId` (não persistido em `localStorage`); (2) Delay artificial obrigatório de `5,4s+` na geração da prévia (`MIN_EMIT_DURATION_MS = 5400`); (3) `ORDER_BUMP_QR` (R$ 9,99) cobra por QR que já é gerado em todos os PDFs; (4) `ORDER_BUMP_PACOTE3` (R$ 39,00) não possui controle de créditos no backend; (5) `SalesPopup` exibe notificações sintéticas aleatórias; (6) `painel.meuatestado.co` não direciona automaticamente ao admin. |

---

## 7. Dívida Técnica

1. **Arquivos monolíticos:** `solicitar-atestado.index.tsx` (2.485 linhas) e `MfcgzQhVNZkBWLL.tsx` (2.206 linhas) concentram UI, validação, estado, integrações e regras de negócio em um único arquivo.
2. **Código morto e variáveis obsoletas:** `sigilo-checkout*.ts` e `api.webhooks.sigilopay.ts` continuam no projeto; 6 variáveis não utilizadas seguem configuradas na Vercel (`SIGILOPAY_*`, `UPSTASH_VECTOR_*`, `APICPF_API_KEY`).
3. **Arquivo de debug acidental no código-fonte:** `src/components/Attached Element Context from Integrated.txt`.
4. **Dois lockfiles coexistindo:** `package-lock.json` e `bun.lock`.
5. **Configuração de lint permissiva e lenta:** `eslint.config.js` desativa `@typescript-eslint/no-unused-vars` e varre arquivos base64 massivos (`atestado-template.ts`, `atestado-template-outros.ts`).
6. **Duplicação de utilitários:** `readEnv`, `formatarDataBr`, `bytesToDataUrl`, `origemPublica` e máscaras/helpers estão replicados em múltiplos arquivos.
7. **Race condition em `error-capture.ts` e página de erro em inglês (`error-page.ts`).**
8. **Gestão de CID inexistente no admin:** `FormularioManual` usa apenas 13 opções fixas de `MOTIVOS_SAUDE`, sem busca por código/descrição, categorias, status ativo/inativo, fonte oficial versionada ou histórico de alterações.

---

## 8. Mudanças Quebrantes Potenciais e Salvaguardas

1. **Migração de Redis JSON para Banco Relacional (PostgreSQL):**
   - *Risco:* Interrupção de leads ativos, perda de QR codes em circulação ou falha na confirmação de links `/pagar/$code`.
   - *Mitigação:* Manter Redis para locks, rate-limit e cache; migrar dados operacionais com backfill idempotente, leitura dual temporária e feature flags por módulo.
2. **Evolução do Portal de Validação (`/validar/$token`):**
   - *Risco:* Quebrar links curtos de 10 caracteres e tokens legados HMAC já emitidos.
   - *Mitigação:* Suportar resolução retrocompatível de tokens existentes enquanto novos documentos recebem identificadores de alta entropia, estado explícito (válido, revogado, expirado, não encontrado, indisponível), mascaramento LGPD de dados públicos e remoção imediata da falsa alegação ICP-Brasil.
3. **Preservação do Site Público (`www.meuatestado.co` — Regra 1.1):**
   - *Risco:* Qualquer alteração de CSS/layout em `solicitar-atestado.index.tsx` ou `__root.tsx` violar a preservação visual.
   - *Mitigação:* Isolar melhorias da Fase 2 na camada de estado/API/telemetria, preservando classes, layout, tipografia, cores e componentes visuais intactos, e criar o CRM em aplicação/projeto separado (`crm.meuatestado.co`).
4. **Correção de Domínios Legados (`meuatestado.xyz` → `www.meuatestado.co`):**
   - *Risco:* Alterar links de validação sem confirmar `APP_URL`/`VITE_APP_URL` nos ambientes Vercel.
   - *Mitigação:* Validar os valores exatos de `APP_URL` e `VITE_APP_URL` na Vercel antes de alterar fallbacks.

---

## 9. Ordem Recomendada de Implementação

A evolução deve seguir estritamente as **Fases 0 a 13** definidas no [Roadmap de Implementação](file:///C:/Users/User/.gemini/antigravity/scratch/AtestadoOnline/docs/IMPLEMENTATION_ROADMAP.md), com revisão independente ao final de cada fase, testes automatizados de regressão/segurança e liberação controlada por ambientes (`Development` → `Staging` → `Production`).
