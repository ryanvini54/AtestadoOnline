# Revisão de segurança

**Data:** 14/12/2026  
**Escopo:** revisão estática do projeto para os 14 cenários solicitados.  
**Resultado:** os três problemas confirmados foram corrigidos e receberam testes de regressão. A confirmação do webhook agora depende de segredo/HMAC, consulta autenticada ao gateway e Redis compartilhado em produção. A auditoria de dependências também foi corrigida: `npm audit` não reporta vulnerabilidades.

## Execução de testes locais

**Data:** 14/12/2026  
**Alvo:** somente a aplicação local em `http://localhost:8081`.  
**Infra de testes:** foi adicionado o comando `npm run test:security`, com testes de unidade para credenciais, rate limit, assinatura, confirmação de valor e idempotência.

| Teste                                                 | Resultado                       | Observação                                                                                                                                                                      |
| ----------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Verificador de senha admin sem variáveis configuradas | **PASSOU**                      | Sem configuração, o verificador nega senha e sessão; nenhum fallback é usado.                                                                                                   |
| Webhook local sem segredo/assinatura                  | **PASSOU**                      | O POST sintético sem segredo configurado retorna HTTP 503; com segredo configurado, assinatura ausente/adulterada é negada. O teste usou ID falso e não alterou pagamentos.     |
| Assinatura HMAC e confirmação do pagamento            | **PASSOU**                      | Testes validam corpo adulterado, assinatura inválida, ID divergente, status não pago e valor divergente.                                                                        |
| Idempotência concorrente                              | **PASSOU**                      | Um único lock por pedido é adquirido por vez; liberação permite nova tentativa.                                                                                                 |
| Login admin e limitação                               | **PASSOU**                      | Sem segredos não há sessão; cinco tentativas são permitidas por janela, a sexta é bloqueada e o estado local expira. Em produção, ausência de Redis faz o login falhar fechado. |
| Bundle público                                        | **PASSOU nos padrões testados** | Não foram encontrados padrões comuns de valores de chaves Google/AWS/GitHub/Stripe ou bearer tokens. Essa busca não cobre todos os formatos possíveis.                          |
| Auditoria de dependências (`npm audit`)               | **PASSOU**                      | Zero vulnerabilidades após atualizações compatíveis e migração de Zod para a versão corrigida 4.6.7.                                                                            |
| Build, TypeScript, ESLint e Prettier                  | **PASSOU**                      | Build e verificações de tipos, lint e formatação concluídos sem erros.                                                                                                          |

## Achados confirmados

| #   | Severidade | Arquivo                                                           | Risco                                                                                                   | Correção aplicada                                                                                                                                                             | Como testar                                                                                                         |
| --- | ---------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 1   | 🔴 Crítica | `src/routes/api.webhooks.pagamento.ts`                            | O webhook aceitava status do corpo sem autenticar origem, conferir valor ou impedir replay concorrente. | Exige HMAC-SHA256 do corpo bruto em `X-Webhook-Signature`, consulta a transação no gateway, compara ID/status/valor e usa lock Redis atômico por pedido.                      | `npm run test:security`; teste local sem segredo deve retornar 503 e assinatura inválida 401.                       |
| 2   | 🟠 Alta    | `src/lib/admin-store.ts`; `src/lib/admin.functions.ts`            | Senha e segredo de sessão tinham fallback no código.                                                    | Fallbacks removidos. Senha precisa ter pelo menos 12 caracteres e segredo independente pelo menos 32 bytes; sem ambos, login/sessão falham fechado.                           | `npm run test:security`; testar também com variáveis vazias e com segredo válido.                                   |
| 3   | 🟡 Média   | `src/lib/admin-login-rate-limit.ts`; `src/lib/admin.functions.ts` | Login não limitava tentativas.                                                                          | Limite de cinco tentativas por IP em janela de 15 minutos, contadores Redis compartilhados e bloqueio local de desenvolvimento. Em produção, falta de Redis bloqueia o login. | `npm run test:security`; testar sexta tentativa, expiração da janela, IP separado e Redis indisponível em produção. |

## Revisão dos 14 cenários

### 1. XSS em texto e nomes

**Resultado:** não foi confirmado um fluxo explorável. A renderização comum do React escapa texto. `src/components/ui/chart.tsx:73-87` usa `dangerouslySetInnerHTML`, mas a revisão não encontrou configuração de gráfico controlada por usuário.  
**Correção aplicada:** nenhuma necessária com a evidência disponível. Não permitir que conteúdo de usuário alcance esse sink sem sanitização.  
**Como testar:** teste de componente com texto contendo tags e atributos de evento deve renderizá-lo como texto; nenhum script ou handler deve executar. Se configurações de gráfico passarem a aceitar dados externos, testar também sanitização da saída.

### 2. IDOR e alteração de IDs

**Resultado:** `src/lib/pagamento.functions.ts:252-349` usa `orderId` para consultar recursos; o download também compara CPF. Os identificadores são aleatórios, mas isso não substitui verificação de posse. Não foi demonstrado acesso cruzado a outro pedido.  
**Correção aplicada:** nenhuma; não houve exploração confirmada.  
**Como testar:** com dois pedidos de teste, tentar consultar e baixar o pedido B usando a sessão/dados do A e CPF incorreto; a API deve negar sem revelar existência ou dados do pedido B. Testar IDs inválidos e inexistentes.

### 3. Acesso administrativo

**Resultado:** confirmado no achado 2: fallbacks de credenciais e sessão. A revisão não encontrou um modelo de roles distinto; as operações administrativas usam a sessão administrativa compartilhada.  
**Correção aplicada:** removidos os fallbacks; sessões também falham quando os dois segredos obrigatórios não estão configurados. Todas as funções administrativas continuam validando a sessão no servidor.  
**Como testar:** `npm run test:security` cobre configuração ausente, senha correta/incorreta e sessão adulterada; testar também cada função administrativa sem sessão.

### 4. Segredos expostos no navegador

**Resultado:** não foi encontrado uso de chaves de gateway, Redis, administrador ou UTMify no código executado pelo navegador; as integrações identificadas leem segredos no servidor.  
**Correção aplicada:** no estado atual, `.env.example` mantém o campo de chave do gateway vazio, `.gitignore` ignora `.env` e `.env.*` preservando os exemplos, e `vite.config.ts` carrega variáveis de arquivo no ambiente do processo servidor. Isso não substitui a verificação de histórico Git.  
**Como testar:** gerar build e procurar valores-canário de segredos nos assets públicos; confirmar que chamadas a provedores passam pelo servidor e que arquivos `.env` não são rastreados. Não usar credenciais reais em testes.

### 5. Prompt injection em IA

**Resultado:** não foi localizada integração com modelo de IA ou construção de prompts.  
**Correção aplicada:** nenhuma; o recurso não existe no código revisado.  
**Como testar:** se IA for adicionada, testar instruções maliciosas em dados do usuário, isolamento de ferramentas/contexto e validação estrita do formato de saída antes de qualquer ação.

### 6. Elevação de privilégio por cadastro/edição

**Resultado:** não foi encontrada operação pública de perfil que atribua `role`/`isAdmin`. Os schemas Zod das funções públicas restringem campos e removem campos não declarados por padrão.  
**Correção aplicada:** nenhuma vulnerabilidade confirmada.  
**Como testar:** enviar `role`, `isAdmin` e campos inesperados em cada mutação pública; confirmar que são rejeitados ou ignorados e que o estado privilegiado não muda.

### 7. Manipulação de preço

**Resultado:** os valores são calculados no servidor em `src/lib/precos-atestado.ts` e `src/lib/pagamento.functions.ts:76-104`; não foi encontrado campo de preço confiado do cliente.  
**Correção aplicada:** nenhuma vulnerabilidade confirmada.  
**Como testar:** enviar preço/total adulterado e combinações de dias inválidas; o backend deve calcular o valor esperado a partir dos dados aceitos e ignorar valores enviados pelo cliente.

### 8. Falsificação de pagamento

**Resultado:** confirmado no achado 1. O endpoint público de webhook pode marcar pedido como pago com um payload não autenticado; efeitos não são protegidos por idempotência atômica. O fluxo de consulta ao provedor também deve comparar o valor esperado.  
**Correção aplicada:** webhook e consultas de pagamento agora só marcam como pago após confirmação do gateway com ID, status e valor correspondentes; a transição usa lock compartilhado para evitar processamento simultâneo.  
**Como testar:** `npm run test:security` valida assinatura, ID/status/valor e lock; teste com gateway real requer chave e configuração HMAC do provedor.

### 9. Reuso de cupom concorrente

**Resultado:** não foi encontrada implementação de cupom ou promoção.  
**Correção aplicada:** nenhuma; o recurso não existe no código revisado.  
**Como testar:** se cupons forem adicionados, executar requisições concorrentes contra o limite e confirmar que validação/reserva ocorre atomicamente em armazenamento transacional.

### 10. Quantidade inválida

**Resultado:** não foi encontrada quantidade fornecida pelo cliente; o pedido usa quantidade fixa igual a 1 em `src/lib/pagamento.functions.ts:50-74`.  
**Correção aplicada:** nenhuma vulnerabilidade confirmada.  
**Como testar:** tentar valores `0`, negativos, fracionários e strings em qualquer futura API de itens; o servidor deve rejeitar entradas fora do schema.

### 11. Força bruta em login/OTP

**Resultado:** confirmado para o login administrativo no achado 3. Não foi encontrado fluxo OTP.  
**Correção aplicada:** o login aplica limite de cinco tentativas por IP a cada 15 minutos; falhas são registradas sem senha/IP em claro. OTP não existe no projeto.  
**Como testar:** `npm run test:security` cobre bloqueio e expiração do contador local. Em produção, validar o contador compartilhado com Redis.

### 12. SQL injection

**Resultado:** não foram encontrados drivers, consultas SQL ou concatenação de SQL. O projeto usa Redis, arquivos JSON e estruturas em memória.  
**Correção aplicada:** nenhuma vulnerabilidade confirmada.  
**Como testar:** revisão automatizada de novas dependências/consultas; se SQL for introduzido, testar payloads de injeção e exigir queries parametrizadas.

### 13. Vazamento de `.env` no Git

**Resultado:** a configuração atual ignora `.env` e `.env.*` e mantém os arquivos de exemplo permitidos. O diretório fornecido não contém `.git`, portanto não foi possível verificar arquivos rastreados nem histórico/commits anteriores.  
**Correção aplicada:** regras de ignore e exemplo sem chave preenchida foram ajustados na etapa anterior. Chaves que já tenham sido publicadas devem ser revogadas/rotacionadas.  
**Como testar:** em uma cópia com Git, executar `git check-ignore .env` e verificar `git status`; rodar um scanner de segredos também contra todo o histórico e os assets de build. A ausência de `.git` impede essa verificação aqui.

### 14. Upload malicioso

**Resultado:** não foi encontrado endpoint de upload ou formulário que receba arquivos. Os PDFs são gerados no servidor a partir de texto e modelos estáticos.  
**Correção aplicada:** nenhuma; não há fluxo de upload a proteger no código revisado.  
**Como testar:** se upload for adicionado, testar tipo real por magic bytes, extensão permitida, limite de tamanho, nomes/caminhos, rejeição de arquivos poliglotas e armazenamento fora de diretórios executáveis.

## Privacidade e analytics do funil

- Pixels Meta, Google e Utmify e a captura de UTMs só são ativados após consentimento opcional. A escolha vence em 60 dias; recusa remove o cookie pseudônimo, os UTMs locais e solicita ao servidor a remoção dos eventos daquela sessão.
- O cookie contém um UUID aleatório. O servidor guarda somente seu hash SHA-256, etapa e parâmetros UTM sanitizados; eventos não recebem CPF, IP ou User-Agent.
- O painel calcula sessões únicas por etapa, origem e sessões sem atividade por 30 minutos. Inatividade é uma estimativa, não uma confirmação de saída.
- O formulário público não captura autorização de recuperação nem cria contatos antes da prévia. Registros que já tenham autorização explícita permanecem marcados no painel; links de WhatsApp dependem dessa autorização e a revogação remove a autorização e os eventos ligados à sessão.
- Em produção, analytics ficam em uma chave Redis separada com expiração máxima de 60 dias. Dados antigos sem identificador pseudônimo são descartados. O armazenamento local aplica a mesma limpeza ao ler ou gravar eventos.
- `npm run test:security` cobre consentimento explícito, remoção de UTMs após recusa, validade do cookie, retenção de 60 dias e preços para durações personalizadas.

## Limitações e próximos passos

- Esta revisão foi estática; não substitui teste de invasão, revisão de configuração do provedor nem validação em produção.
- Para habilitar pagamentos, configure `GATEWAY_WEBHOOK_SECRET` (mínimo 32 bytes) e faça o gateway assinar o corpo bruto com HMAC-SHA256 hexadecimal no header `X-Webhook-Signature`. A documentação pública do provedor não foi confirmada; sem esse suporte, o webhook falha fechado e não processa eventos.
- Em produção, configure `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET` e Redis compartilhado (`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`). Sem Redis, login administrativo e confirmação de webhook são bloqueados deliberadamente.
- A pasta atual não contém `.git`, então o histórico de segredos continua sem auditoria e não foi possível criar commit.
