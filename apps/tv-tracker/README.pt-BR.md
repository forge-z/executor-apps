[English](README.md) · Português

# TV Tracker

Um modelo de app do Executor para acompanhar séries, temporadas e episódios.

## Funcionalidades

- Organize séries em quatro grupos: assistindo, pendentes, em dia e terminadas.
- Registre onde parou e qual foi a última temporada lançada.
- Registre gênero, plataforma e anotações em texto livre.
- Marque cada episódio como assistido.
- Guarde recomendações com um motivo. Use `addSuggestion` para definir a plataforma e a fonte.
- Armazene séries, episódios e recomendações no banco de dados do app.

## Instalação

Siga o [guia de instalação](SKILL.md) para criar um app no Executor com os arquivos deste diretório. Confirme que seu servidor Executor aceita a versão de `apps` fixada em `package.json`. O app dispensa contas de provedores e chaves de API.

O modelo vem sem séries, episódios ou recomendações. As migrações criam apenas tabelas vazias.

## Verificação

Depois da implantação, chame `listShows`, `listSuggestions` e `listEpisodes`. Cada chamada deve retornar um array vazio. Para testar a caixa de seleção de um episódio, adicione uma série pela interface, abra **Episodes**, selecione **Add episode** e marque o episódio como assistido.
