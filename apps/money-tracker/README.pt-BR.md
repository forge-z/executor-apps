[English](README.md) · Português

# Money Tracker

Um app do Executor para dividir despesas em grupo, adaptado de [lakafior/Dutch](https://github.com/lakafior/Dutch) (DutchKit, MPL-2.0).

Mantém em `dutchkit.ts` as regras do DutchKit para representar valores em centavos inteiros, fazer rateios ponderados cujas cotas sempre somam o total, calcular saldos por participante e liquidar o saldo do grupo em no máximo n-1 pagamentos. Valores em moeda estrangeira são convertidos uma única vez no momento do lançamento.

## Arquivos

- `dutchkit.ts` - cálculos monetários, cotas, saldos, transferências e rótulos de grupos (derivado do DutchKit, MPL-2.0)
- `index.ts` - ferramentas `listGroups`, `createGroup`, `removeGroup`, `listMembers`, `addMember`, `removeMember`, `addExpense`, `removeExpense`, `listExpenses` e `groupSummary`
- `expense-history.ts` - lê o histórico completo em lotes para `groupSummary`. A lista de `listExpenses` continua limitada aos 500 lançamentos mais recentes.
- `schema.ts` - esquemas de saída planos (`Group`, `Member`, `Expense`, `SummaryOut`)
- `migrations/0001_money_tracker.sql` - `groups`, `members`, `expenses`, `expense_shares`
- `ui/` - interface em React com lista de grupos, participantes, formulário de despesas com pesos por participante e prévia do rateio em tempo real

## Problema conhecido em análise

As operações de escrita pela interface no navegador falham com um erro genérico, enquanto as chamadas às mesmas ferramentas via MCP funcionam. As saídas foram simplificadas para as strings `shareText` e `foreignText` depois que a estrutura anterior (um objeto com campos opcionais e um array aninhado de objetos) falhou. Os testes básicos no servidor agora passam para todas as ferramentas, inclusive `addExpense` com pesos diferentes, mas a interface no navegador ainda rejeita as gravações. A interface exibe o erro original do cliente desde o commit `4592ae49`.

Implantado no app `money-tracker` do Executor (implantação ativa `dpl_8a00d4e5`).
