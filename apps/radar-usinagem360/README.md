# Radar Usinagem360 — pré-coleta editorial

Port TypeScript somente da pré-coleta editorial de notícias do pré-coletor Python no commit af1ba3a5408b77eac1f9dc80e8f381d8a35f344d. Não coleta metais, não cria rascunhos editoriais, não publica, não escreve no CMS e não lê o endpoint do pré-coletor antigo. O Executor hospedado deve continuar privado. Nenhuma agenda foi habilitada.

## Operação pretendida

- Agenda do app: 09:45 de terça a sábado em America/Sao_Paulo. A janela normal inclui as 24 h precedentes com folga de 1,5 h nas duas pontas. Terça usa sábado 10:00 até terça 10:00 antes da folga. Datas só-dia entram como meia-noite BRT, segundo a seleção estrita do Python.
- A consulta programada como latest é só leitura. Por padrão, pede o lote do dia BRT; sem lote válido do dia, não exibe itens antigos. Pagina items, sem_data, fontes_para_agente e descartados por run_id, list, limit e offset. Mantenha a mutação collect fora do acesso de Atena: expor o app inteiro não comprova acesso somente leitura.
- SQLite do próprio app preserva tentativas, último lote bom por dia e o filtro por URLs dos lotes D-1 a D-3. Cada fonte de script falha ou fornece candidatos independentemente; o encaminhamento ao agente inclui motivo e histórico disponível.
- Jev é opcional e apenas acrescenta jev_dup. A chave é uma conta do app (slot jev), com zero ou uma conta elegível e bearer limitado a api.typesafe.ai. Use somente o formulário seguro do Executor quando houver uma versão validada. O teste de saúde proposto é GET /v1/models, sem inferência paga. A sombra usa POST /v1/systemone, jev-latest, orçamento diário estimado de US$ 0,05 e reserva por hash/dia antes do envio. Nenhuma inferência real foi executada.

## Validação local

Instale as dependências exatas do package.json sem executar scripts de instalação e rode npm run check e npm test na pasta do app. Os testes de Jev leem as fixtures versionadas no coletor original e simulam apenas a resposta de Choice no formato publicado, sem serviço externo.

## Limites e operação em paralelo

- A versão pinada do SDK é apps 0.0.1-beta.143. Uma falha de todas as fontes sem nenhum candidato não publica um lote vazio nem substitui o último lote bom do mesmo dia. Retente apenas 5xx ou timeout, nunca 403/429.
- Okuma JP é encaminhada ao agente sem parser específico. O leitor de RSS tolera espaços antes da declaração XML, como no AutoData. O replay de respostas públicas capturadas não prova paridade no ambiente hospedado.
- Comparação Jev com publicados não está conectada. A API CMS respondeu 401 sem credencial e o fallback GitHub 404. As categorias públicas do site foram observadas fora do app, mas o histórico não foi integrado. As entradas históricas privadas do Python (registros, histórico e pautas) não foram seeding para o app.
- Não habilitar a agenda, vincular chaves, conceder acesso a Atena nem substituir o Coolify antes da validação comparativa e da aprovação do corte.

## Cobertura complementar em sombra

O lote oficial é gravado primeiro. A rotina `noticias` pode acrescentar uma segunda lista, `latest(list: "atena_shadow", date_brt, run_id, limit, offset)`. O diagnóstico por fonte fica em `lote.atena_shadow`. Esta lista não alimenta `items`, não substitui Atena e não altera a agenda. Leitores devem verificar `state`, fixar `run_id` e conferir todo `page.total` antes de comparar. `limite_diario` aponta para o `run_id` que reservou a execução; `pendente` com reserva não prova conclusão e não deve ser repetido automaticamente.

O escopo é o inventário entregue em `fontes_para_agente` pelo lote oficial. A descoberta paga começa no Exa Search e passa por Exa Contents antes de qualquer fallback Treg/Firecrawl; Treg só é candidato quando o Exa retornou a URL e a extração de conteúdo falhou. Cada fonte tem no máximo 2 chamadas pagas e 15 s de relógio. Bloqueios estruturais (`robots_bloqueado`, `robots_indisponivel`, `acesso_negado`, `acesso_negado_conhecido`) ficam persistidos por 7 dias e depois são revalidados apenas por acesso direto. Três rodadas sem matéria nova nem recuperada abrem um disjuntor persistido por 7 dias. A data do índice não é evidência. A lista distingue data recuperada, matéria nova, duplicata, fora da janela e publicação após o corte original. Fontes de contexto, documentos, acessos negados e navegação manual não entram nesta automação.

A rotina não consulta os provedores sem exatamente uma conta em cada slot `exa` e `treg`; o lote oficial continua legível. Os vínculos são específicos deste app. Os limites são uma reserva por dia BRT, até 120 s para a sombra, no máximo 24 chamadas pagas no total, 20 Exa e 4 Treg. A guarda Treg de US$ 0,01 é por requisição e não é prova de faturamento; o diagnóstico separa custos informados de chamadas sem custo conhecido. Apenas URLs, títulos, metadados e pequenos rótulos de data são guardados; nem corpos completos nem credenciais entram no lote.
