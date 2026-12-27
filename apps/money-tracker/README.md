English · [Português](README.pt-BR.md)

# Money Tracker

An Executor app for splitting group expenses, adapted from [lakafior/Dutch](https://github.com/lakafior/Dutch) (DutchKit, MPL-2.0).

Keeps the DutchKit rules in `dutchkit.ts`: money as integer cents, weighted splits that always reconcile to the total, balances per member and transfers that settle a group in at most n-1 payments, and foreign amounts converted once at record time.

## Files

- `dutchkit.ts` - money math, slices, balances, transfers, group labels (derived from DutchKit, MPL-2.0)
- `index.ts` - tools: listGroups, createGroup, removeGroup, listMembers, addMember, removeMember, addExpense, removeExpense, listExpenses, groupSummary
- `expense-history.ts` - reads the complete history for `groupSummary` in batches. `listExpenses` still returns only the latest 500 expenses.
- `schema.ts` - flat output schemas (Group, Member, Expense, SummaryOut)
- `migrations/0001_money_tracker.sql` - groups, members, expenses, expense_shares
- `ui/` - React UI: group list, members, expense form with per-member weights, live split preview

## Known issue under review

Mutations from the browser UI fail with a generic error while the same tools called through MCP succeed. Outputs were flattened to `shareText`/`foreignText` strings after a previous shape (object with optional fields plus a nested array of objects) failed; server-side smoke tests now pass for every tool, including addExpense with unequal weights, but the browser path still rejects writes. The UI shows the raw client error since commit 4592ae49.

Deployed at the Executor app `money-tracker` (active deployment dpl_8a00d4e5).
