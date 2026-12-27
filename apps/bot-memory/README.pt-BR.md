[English](README.md) · Português

# Bot Memory

Dê ao bot um espaço de armazenamento pequeno e persistente para os fatos que ele deve lembrar entre sessões. Implante uma cópia privada por bot. Cada instalação tem seu próprio banco SQLite, e a conexão do bot deve ter acesso apenas a `retain` e `recall`.

Consulte o [guia de instalação](SKILL.md) para implantar e verificar o app.

Cada chamada de síntese com `reflect` gera cobrança da OpenAI. Exclua `reflect` das conexões de bots e exponha apenas `retain` e `recall`.

| Ferramenta | Entrada | Comportamento |
| --- | --- | --- |
| `retain` | `{ key, text, expectedRevision? }` | Armazena ou corrige um fato. Uma correção mantém a revisão anterior para análise humana. Repetir o mesmo texto dispensa a geração de embedding e não cria revisão. Uma chave esquecida retorna `forgotten` com `not_attempted` no campo de embedding, mesmo quando `expectedRevision` é informado. Nas demais chamadas válidas com `expectedRevision`, uma divergência de revisão retorna `stale_revision` sem gravar nem chamar o provedor (0 indica que a chave ainda não pode existir). |
| `recall` | `{ query, limit?, explain? }` | Retorna os fatos atuais que correspondem à consulta e o modo de busca. Use `explain: true` para ver os componentes da pontuação, a mediana e o limiar de corte. O limite padrão é 3 e o máximo é 5. A geração do embedding da consulta tem um limite de 1,2 s. Se o provedor falhar ou a chamada exceder o prazo, `recall` retorna resultados da busca lexical. |

`recall` busca na chave e no texto de cada fato atual. A busca por palavras ignora acentos e diferenças entre maiúsculas e minúsculas. Um termo de pelo menos quatro caracteres recebe pontuação parcial quando é prefixo do outro termo (`backup`/`backups`). Os termos podem incluir letras e dígitos. Quanto menos fatos contêm uma palavra, maior é o peso dela. Por isso, um prefixo presente em muitas chaves (`pi-bot.`) tem pouco peso. Uma palavra da consulta que nenhum fato contém continua contando no total, então um fato que bate uma palavra de uma pergunta de quatro recebe pontuação parcial, não total. Quando há embeddings utilizáveis, a similaridade acima da mediana da consulta acrescenta pontos. Um fato entra na classificação se tiver correspondência lexical ou um vetor utilizável para comparação com a consulta. Se a maior pontuação for zero, a consulta retorna uma lista vazia. Quando a pontuação é positiva, o app descarta resultados com menos da metade da maior pontuação e depois aplica o limite de resultados. `tests/relevance.test.mjs` mede precision@5 e recall@5 em uma tabela fixa de consultas. `node tests/ranking-baseline.mjs` (depois do build) requer o arquivo privado opcional `tests/fixtures/local-memory.json`. Ele não faz parte do repositório. Sem ele, os testes de linha de base e de vetores que dependem desse arquivo são pulados. Nunca versione o arquivo nem seus relatórios.

Cada instalação armazena até 300 chaves atuais. Fatos têm limite de 600 pontos de código Unicode e consultas têm limite de 300. Apenas correções explícitas geram histórico, e `recall` pesquisa apenas os fatos atuais. Não armazene segredos ou dados sensíveis de conversas.

Cada instalação armazena até 1.000 registros de histórico. Nesse limite, uma correção retorna `full` sem alterar o fato nem seu histórico. Uma chamada aprovada a `admin.forget` libera o espaço usado pelo histórico daquele fato.

A busca por palavras funciona sem chave de API. A busca semântica opcional usa `text-embedding-3-small` da OpenAI e exige exatamente uma conta da OpenAI vinculada. **A OpenAI é o único provedor de embeddings suportado**: o app declara um único requisito `openai`, e Gemini ou qualquer outro provedor exige um fork. Vincule a chave somente no formulário seguro de contas do Executor. Com a busca semântica ativada, o texto dos fatos e das consultas pode ser enviado à OpenAI e gerar cobranças. Os fatos salvos continuam disponíveis na busca por palavras quando a geração de embeddings está indisponível. Um operador executa `admin.reindex` para gerar embeddings para fatos salvos sem vetor.

`admin.reindex { onlyMissing?, limit?, cursor? }` processa até `limit` candidatos (10 por padrão, no máximo 20), em ordem de chave, e para na primeira falha do provedor. Por padrão, seleciona apenas os fatos sem vetor utilizável, incluindo vetores legados ilegíveis. Antes de cada chamada, verifica novamente a revisão e se o fato ainda precisa de vetor. Uma correção ou exclusão não desfaz uma chamada já enviada, mas o resultado dela é descartado.

`attempted` conta as tentativas de chamada ao provedor, inclusive falhas. `stored` conta os vetores salvos. `superseded` inclui candidatos ignorados antes do envio (corrigidos, esquecidos ou já preenchidos no modo de vetores ausentes) e resultados descartados após o envio. Um candidato ignorado avança a página sem aumentar `attempted`. `remaining` conta os candidatos da seleção inicial ainda não processados, inclusive o que falhou. `nextCursor` avança pelas chaves processadas, nunca além de uma falha, e vale `null` ao final. Uma nova passagem pode incluir revisões mais recentes. Continue apenas enquanto `remaining` for maior que 0 e `embedding` for `used`. Se houver erro de conta ou de provedor, pare e corrija o problema antes de retomar; `remaining` sozinho não indica progresso. Com `onlyMissing: false`, envie `nextCursor` na chamada seguinte para paginar a geração de todos os embeddings. A operação dispensa aprovação porque não apaga dados. Cada chamada pode gerar cobranças da OpenAI. Mantenha essa ferramenta fora das conexões de bots, como as demais ferramentas administrativas.

## Revisão humana e exclusão de fatos

Abra o painel privado pelo Executor autenticado para listar, filtrar e revisar fatos. O painel chama apenas `admin.list`, que retorna as chaves, os textos e as revisões exatas, além dos números e textos das revisões anteriores de cada fato, da mais recente para a mais antiga. Os resultados são ordenados por chave, e a paginação continua após a última chave da página anterior. São 25 registros por padrão e no máximo 50 por solicitação. O filtro busca um trecho literal na chave ou no texto atual e diferencia maiúsculas de minúsculas. O histórico fica fora da busca. Cada página reflete o banco no momento da leitura, então gravações simultâneas podem alterar páginas posteriores. O painel mantém uma página de fatos por vez.

1. Selecione **Review…** para ver o texto exato do fato, a chave, a revisão atual e as revisões anteriores, se houver. Use o JSON exibido ali para preencher os dois argumentos de `admin.forget`, `key` e `expectedRevision`.
2. Na aba **Tools** do Executor para esse mesmo app, execute `admin.forget` com esses argumentos. O Executor mostra a operação salva e os argumentos informados e só retoma a execução depois que o operador aprova. A ferramenta declara aprovação `always()`. O Executor rejeita chamadas que exigem aprovação quando elas partem de páginas do próprio app. [Ferramentas e aprovações](https://executor.sh/docs/concepts/tools-and-approvals)
3. Quando a chamada aprovada terminar, volte ao painel e selecione **Refresh results** para recarregar a lista.

`admin.forget` exclui o registro atual com seu texto e embedding, apaga o histórico de revisões e registra o bloqueio da chave na mesma transação. Se o fato tiver sido corrigido, o resultado é `stale_revision`. Repetir uma exclusão concluída retorna `already_forgotten`. Listar, esquecer ou tentar usar `retain` com uma chave bloqueada não gera chamadas ao provedor.

Todas as operações administrativas estão no roteador de ferramentas compartilhado de `apps@0.0.1-beta.143`. No nível das operações, o app não consegue distinguir uma pessoa no navegador de outros clientes. **Antes de implantar ou ativar o app, exclua `admin.*` de todas as conexões de bots com acesso ao app. Substitua qualquer política `all` por uma seleção explícita de `retain` e `recall` e verifique o acesso efetivo com o cliente de escopo restrito. Suspenda a implantação se o Executor não conseguir aplicar essa seleção.** O controle de acesso às ferramentas depende desse escopo, mesmo com o app privado e a caixa de diálogo de revisão.

Esquecer um fato é uma exclusão lógica no SQLite, sem opção de restauração. Fragmentos nas páginas do banco, backups, registros do provedor e cópias já lidas ficam fora dessa exclusão. Mantenha as migrações `0002` e `0003` e as rotinas de gravação que respeitam o histórico e o bloqueio de chaves. Versões anteriores à `0003` ignoram o histórico, e versões anteriores à `0002` ignoram o bloqueio de chaves. Restaurar um snapshot anterior à exclusão pode desfazer o bloqueio. O bloqueio abrange apenas a chave exata. Impedir sugestões antigas com chaves diferentes depende de chaves estáveis no Pi Bot e do bloqueio de entradas antigas na fila, previsto no PR2.

## Arquivos de implantação

- `index.ts`, `package.json`
- `migrations/0001_memory.sql`, `migrations/0002_memory_tombstones.sql`, `migrations/0003_memory_history.sql`
- `src/openai.ts`, `src/admin-schema.ts`, `src/rank.ts`
- `ui/index.html`, `ui/main.tsx`, `ui/style.css`

## Desenvolvimento

Com Node.js 24 e npm, instale as versões fixadas das dependências com `npm ci --ignore-scripts`. Execute `npm run check` e `npm test` a partir deste diretório. Os comandos verificam os tipos e compilam o módulo do navegador com a versão fixada do SDK. Os testes usam o host do SDK do Executor, um banco SQLite descartável e respostas sintéticas do provedor, sem rede ou credenciais. Cobrem a atualização de bancos com dados nas migrações `0001` e `0002`, histórico de revisões, paginação e filtragem da lista, exclusão do registro exato e reversão da transação, revisões desatualizadas, repetição de chamadas, bloqueio de chaves e o comportamento do host quando a operação exige aprovação. Antes de liberar o app, verifique o painel autenticado, a aprovação na aba nativa **Tools** e o escopo da conexão do bot em uma instalação hospedada, privada e descartável.
