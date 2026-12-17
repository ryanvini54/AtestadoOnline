# Arquitetura e Segurança do Portal Independente de Verificação

**Fase:** 4 — Verificação Independente de Documentos e QR Code  
**Data:** 17/12/2026  

---

## 1. Análise Funcional da Referência (`https://cfm-prescricao-medica.vercel.app/`)

A inspeção funcional via navegador foi realizada estritamente para estudo de padrões de interação (UX/UI), **sem** copiar marca, identidade visual, logotipos, chaves ou declarações institucionais de terceiros:

| Padrão Observado | Comportamento na Referência | Decisão para o Portal Meu Atestado |
| :--- | :--- | :--- |
| **Input de código** | Campo único de texto com `required` e `autocomplete="off"`, sem máscara restritiva | Adotar input único flexível aceitando código legível (`MA-YYYY-XXXXXXXX`) ou token do QR |
| **Botão de consulta** | Botão primário `"Consultar"` alinhado à esquerda, habilitado para validação HTML5 | Adotar botão `"Consultar"` claro com feedback acessível |
| **Acesso via QR / Deep Link** | Suporte a `?code=<CODIGO>` na raiz com disparo automático de busca | Suportar `/validar/<TOKEN>` (QR) e `/validar?code=<CODIGO>` (consulta direta) |
| **Transição e Loading** | Substituição do card por spinner centralizado (`Consultando...`) sem reload | Exibir estado de carregamento dedicado e acessível durante consulta server-side |
| **Estrutura do Resultado** | Layout assimétrico em 2 colunas (metadados/emissor à esquerda; detalhes e hash à direita) | Adotar 2 colunas em desktop (empilhadas no mobile) com identidade própria **Meu Atestado** |
| **Feedback de Validação** | Cabeçalho verde + badge de status + botão para copiar hash SHA-256 | Exibir os 6 estados reais e as 5 asserções distintas + cópia do hash SHA-256 de integridade |
| **Estados de Erro & Retry** | Card com mensagem clara e botão `"Nova Pesquisa"` que limpa e retorna ao formulário | Exibir mensagens honestas por estado (`revoked`, `expired`, `not_found`, `invalid`, `unavailable`) + `"Nova consulta"` |
| **Responsividade & Navegação** | Sem overflow horizontal no mobile; cabeçalho e rodapé compactos | Cabeçalho/rodapé próprios Meu Atestado, zero links enganosos, 100% responsivo |

---

## 2. Arquitetura Criptográfica e Asserções Separadas

O sistema anterior afirmava indevidamente que o documento possuía assinatura digital ICP-Brasil (MP 2200-2/2001). Na Fase 4 essa declaração foi **totalmente removida**.

O portal independente **Meu Atestado** separa explicitamente 5 asserções independentes no backend e na interface pública:

1. **`documentExists`**: o identificador/token foi localizado no registro verificável.
2. **`issuerVerified`**: o registro aponta para um emissor/profissional cadastrado no sistema.
3. **`integrityValid`**: o digest **SHA-256 canônico** calculado sobre os metadados do documento confere com o `integrityHash` armazenado (detecta qualquer adulteração).
4. **`digitalSignatureStatus`**: distingue honestamente:
   - `"platform_integrity_only"`: validação de autenticidade e integridade garantida pela plataforma Meu Atestado (não equivale a assinatura ICP-Brasil).
   - `"icp_brasil_verified"`: reservado exclusivamente para integração futura com certificadora/assinador ICP-Brasil real e verificável.
   - `"none"`: sem assinatura criptográfica verificável.
5. **`documentActive`**: documento não revogado e dentro da validade.

### Estados Públicos Possíveis (`VerificationState`)
- `valid`: existe, íntegro, emissor verificado e ativo.
- `revoked`: documento revogado administrativamente (`revokedAt` e motivo exibidos sem dados clínicos).
- `expired`: documento com prazo de validade expirado.
- `not_found`: código/token inexistente na base.
- `invalid`: formato inválido ou falha na verificação de integridade (`integrityValid === false`).
- `verification_unavailable`: limite de taxa atingido (`429`) ou serviço temporariamente indisponível.

---

## 3. Proteções de Segurança e Privacidade (LGPD)

- **Tokens Não-Adinháveis:** Novos documentos recebem token aleatório de **192 bits** (`randomBytes(24).toString("base64url")`) indexado por seu hash **SHA-256** (`tokenHash`) em Hash Redis dedicado (`meuatestado:validacoes-v2`), eliminando o limite de 2.000 registros que apagava documentos antigos.
- **QR Code Minimizado:** A URL do QR contém apenas `/validar/<token>` — nenhum CPF, CID, doença ou dado clínico é embutido na URL.
- **Minimização Pública de Dados:** A consulta pública `/validar` e `/api/v1/verifications/:token` mascara o CPF (`***.XXX.XXX-**`) e **não expõe** `cid` nem `doenca`.
- **Proteção Anti-Enumeração / Brute Force:** Limite de **20 consultas a cada 5 minutos por IP** (armazenado via hash SHA-256 em Redis ou limitador local em dev).
- **Trilha de Auditoria:** Toda consulta registra `lookupType` (`qr|code`), `resultStatus`, `ipHash` e `verifiedAt` em `meuatestado:validacao-audit-v1`.
