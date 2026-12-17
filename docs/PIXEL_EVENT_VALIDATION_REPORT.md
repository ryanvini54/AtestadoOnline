# Relatório de Validação de Eventos Pixel e Anúncios

**Data:** 2026-12-17  
**Escopo:** Meta Pixel (`1210583617963577`) e Google Ads (`AW-18353960781`) em [tracking-events.ts](file:///C:/Users/User/.gemini/antigravity/scratch/AtestadoOnline/src/lib/tracking-events.ts) e [tracking-pixels.tsx](file:///C:/Users/User/.gemini/antigravity/scratch/AtestadoOnline/src/lib/tracking-pixels.tsx).

## 1. Condições de Disparo e Consentimento LGPD
- **Gate obrigatório:** Nenhum script de pixel (`fbevents.js`, `gtag/js`) é carregado no HTML inicial SSR (`__root.tsx`). Ambos dependem de `hasAnalyticsConsent() === true` e não disparam em rotas administrativas (`/MfcgzQhVNZkBWLL*`) nem de verificação (`/validar*`).
- **Remoção em caso de recusa:** Se o usuário recusar cookies/analytics, o sistema revoga o carregamento e remove cookies de atribuição.

## 2. Catálogo de Eventos Validados

| Evento Meta | Equivalente Google Ads | Momento de Disparo | Deduplicação (`eventID`) | Sanitização Clínica |
| :--- | :--- | :--- | :--- | :--- |
| `PageView` | `page_view` | Navegação em página pública com consentimento ativo | N/A | URL limpa de parâmetros clínicos/CPF |
| `ViewContent` | — | Visualização da etapa de serviço | `ViewContent:<ref>` (quando aplicável) | Apenas metadado não clínico |
| `Lead` | `conversion` (`AW-18353960781/...`) | Conclusão das etapas iniciais de identificação com consentimento | `Lead:<ref>` | Proibido `cid`, `doenca`, `cpf`, `nome`, `email`, `telefone` |
| `InitiateCheckout` | `begin_checkout` | Início do checkout Pix | `InitiateCheckout:<transaction_id>` | Valor, moeda `BRL`, `content_name` genérico |
| `AddPaymentInfo` | `add_payment_info` | Geração do QR Pix | `AddPaymentInfo:<transaction_id>` | Sem dados pessoais/clínicos |
| `Purchase` | `purchase` + `conversion` | **Exclusivamente** após confirmação verificada de pagamento no backend | `Purchase:<transaction_id>` | Nunca inclui diagnóstico, CID ou CPF |

## 3. Garantia Anti-Vazamento (`sanitizeAdvertisingPayload`)
Toda chamada `trackMetaEvent(...)` passa por `sanitizeAdvertisingPayload(params)`, removendo:
- Chaves proibidas: `cpf`, `cpf_digits`, `cid`, `cid_code`, `doenca`, `disease`, `diagnostico`, `diagnosis`, `sintoma`, `sintomas`, `documento`, `patient`, `paciente`, `nome`, `email`, `telefone`, `phone`.
- Strings contendo padrão de CPF (`XXX.XXX.XXX-XX` ou 11 dígitos formatados).
- Nenhuma audiência de marketing é segmentada por condição clínica ou CID.
