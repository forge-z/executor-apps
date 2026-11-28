[English](README.md) · Português

# Radar News

Radar News é um app privado do Executor que prepara um lote de notícias para revisão por uma pessoa ou um agente. Busca notícias sobre IA, sobre o setor automotivo relevantes para o Brasil e sobre a Apple relevantes para consumidores brasileiros. O trabalho termina na pré-coleta, sem redigir um boletim, publicar conteúdo ou enviar e-mails.

## Instalação

Comece pelo [guia de instalação](SKILL.md). Ele cobre a implantação privada, a configuração segura de provedores, uma consulta de verificação somente leitura e as etapas opcionais de teste com provedores e ativação do agendamento. O app usa uma versão fixada do SDK do Executor. Mantenha essa versão e evite instalar `apps@latest`.

- **Exa é obrigatório** para coletas com o provedor. Vincule exatamente uma conta Exa no escopo do app. O app usa o Exa para busca e extração e não tem um provedor de reserva.
- **TypeSafe Jev é opcional.** Vincule uma conta Jev no escopo do app para sinalizar possíveis duplicatas dentro do lote. Os itens sinalizados permanecem no lote, e a comparação se limita aos itens do próprio lote.
- **O agendamento depende de ativação.** Quando ativada, a regra `pre_coleta` chama `collect` de segunda a sexta-feira ao meio-dia em `America/Sao_Paulo`. A execução salva o lote e pode gerar cobranças dos provedores.

## Uso

| Ferramenta | Finalidade |
| --- | --- |
| `collect({})` | Executa uma coleta para a data atual em São Paulo. Pode gerar cobranças dos provedores. Depois de reservada a etapa paga, repetir a chamada no mesmo dia reaproveita a tentativa registrada sem chamar os provedores novamente. |
| `latest({})` | Lê os resultados armazenados para a data atual sem chamar provedores. Use `date_brt`, `run_id`, `offset` e `limit` para paginar os resultados de uma execução específica. |

A janela de coleta termina no momento em que a execução começa. Abrange as últimas 24 horas, ou 72 horas às segundas-feiras. `items` contém candidatos com data e hora de publicação dentro da janela. `undated` contém candidatos sem data e hora de publicação precisas. A busca se limita a quatro resultados por tema e a extração a 12 URLs. `partial` indica uma lacuna, inclusive quando todos os candidatos estão em `undated`. `no_news` indica que a busca, dentro desses limites, não encontrou resultados elegíveis. `previous_usable` aponta para o lote utilizável mais recente de uma data anterior. Revise os links das fontes e as datas antes de usar qualquer resultado editorialmente. Não há política automática de retenção.

## Desenvolvimento

Execute estes comandos em `apps/radar-news` com Node.js 24 e npm.

```sh
npm ci --ignore-scripts
npm run check
npm test
```

Os testes usam respostas sintéticas dos provedores, o host do SDK do Executor e um banco SQLite descartável. Eles dispensam chaves de API. A aprovação nesses testes não confirma o acesso aos provedores, os preços nem a ativação do agendamento.
