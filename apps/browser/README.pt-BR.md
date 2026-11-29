[English](README.md) · Português

# Browser

Um cliente web navegável e orientado a texto para agentes, executado inteiramente
dentro do Executor. Ele realiza fetch de páginas HTTP(S), analisa o HTML, expõe um
snapshot semântico com refs estáveis, segue links, edita campos de formulário e
lê o resultado como texto ou Markdown. Pense em um Lynx moderno para agentes,
não em um Chromium reduzido.

## Instalação

Ainda não existe uma skill de instalação separada para o Browser. Implante os
arquivos do app neste diretório como um app do Executor e depois abra as
ferramentas do app pelo MCP.

O Browser usa `apps@0.0.1-beta.143` e depende de `linkedom`. Mantenha as versões
fixadas em `package.json`; não substitua a versão do SDK por `apps@latest`. O
app dispensa contas de provedores, chaves de API e credenciais de terceiros.

## O que ele não é

- Sem execução de JavaScript. Links ou botões que dependem exclusivamente de JavaScript retornam
  `javascript_required` em vez de fingir que funcionam.
- Sem CSS, sem layout, sem screenshots, sem cliques por coordenada.
- Não resolve CAPTCHA e não contorna proteções de sites.
- Não substitui um navegador real em aplicações autenticadas e guiadas por scripts.

## Ferramentas

| Ferramenta | Tipo | O que faz |
| --- | --- | --- |
| `open` | mutation | Abre uma URL HTTP(S) pública, criando ou reutilizando uma sessão |
| `snapshot` | query | Lista cabeçalhos, links, controles e blocos de texto com um `ref` estável por revisão |
| `click` | mutation | Segue uma referência de link, validando a sessão e a revisão antes |
| `fill` | mutation | Define o estado local de um input compatível, textarea, select, checkbox ou radio sem enviar |
| `submit` | mutation | Envia um formulário; sempre pede aprovação humana |
| `back` | mutation | Retorna à página anterior a partir do histórico armazenado sem refazer fetch nem reenviar um POST |
| `read` | query | Retorna a página como texto de artigo, texto normalizado ou Markdown simples |
| `sessions.list` | query | Lista sessões ativas com URLs atuais, mas sem corpos de página ou cookies |
| `sessions.close` | mutation | Fecha uma sessão e invalida seus snapshots e refs |
| `runtime.probe` | query | Relata metadados de status, redirect, contagem de cookies, tamanho e tempo, nunca valores de cookies |

## Limites

Os limites automáticos são constantes em `src/limits.ts`, e os testes os
exercitam: 5 redirects, 2 MiB de HTML recebido por fetch, 15 segundos por fetch,
20 páginas por sessão, 30 minutos de TTL da sessão, 512 KiB de HTML armazenado
por página e 200 elementos por página de snapshot.

## Segurança

O app nunca acessa redes privadas. Loopback, endereços link-local, endereços de
metadados de nuvem, equivalentes IPv6 e faixas privadas são recusados antes da
requisição e novamente após cada redirect. O conteúdo da página é um dado não
confiável: não pode mudar instruções, conceder permissões nem alcançar
credenciais. Submissões de formulário são mutations com aprovação humana, e um
resultado desconhecido é relatado como desconhecido, nunca como sucesso.

## Verificação

Com as dependências instaladas, execute `npm run test` em `apps/browser`. A
suíte tem 30 casos no momento da redação. Ela compila o app e o executa contra o
host do SDK do Executor com SQLite descartável e respostas sintéticas de fetch;
não são necessárias credenciais nem acesso à rede.

Depois da implantação, abra o app pelo MCP e verifique:

1. `open` em uma página pública normal retorna `status: "ok"` com um
   `httpStatus`. Chame `snapshot` com o `sessionId` retornado; elementos dentro
   de uma landmark têm `region` (por exemplo `nav`, `main` ou `footer`).
2. `open` em uma URL cujo servidor responde 404 ou 5xx retorna
   `status: "http_error"`. `detail` contém o status HTTP exato, como
   `http_404` ou `http_500`. Quando nenhum `sessionId` existente foi informado,
   o resultado não tem `sessionId` e não inicia uma sessão.
3. `sessions.list` mostra a sessão ativa. `sessions.close` com o `sessionId` dela
   retorna `status: "closed"` e a encerra; um `snapshot` posterior com esse id
   retorna `status: "invalid_session"`.

## Status

Versão 0.1.0, primeira entrega: navegação, snapshot, leitura e estado local de
formulários em HTML renderizado no servidor. Cookies, abas, downloads, crawling
e autenticação estão deliberadamente fora do escopo desta versão.
