---
name: money-tracker-install
description: Use when asked to install or verify Money Tracker on Executor.
version: 0.1.0
author: forge-z
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [executor, expenses, installation]
---

Human documentation is also available in [Brazilian Portuguese](README.pt-BR.md).

# Install Money Tracker

## When to use

Use when asked to deploy or verify this repository’s Money Tracker app. It splits group expenses by member weight, shows each member’s balance, and suggests transfers to settle the group.

## Prerequisites

Use a trusted revision of this repository and authorized access to manage apps in the intended Executor workspace. The owner needs only Executor access. The app declares no provider accounts and requires no API keys.

## Procedure

1. Read Executor’s `app-authoring` skill and its `deploy.md` reference. Check that the target supports the `apps` version pinned in [package.json](package.json). Check the target workspace for an existing app with the intended name before creating one.
2. To deploy with App Management, discover the deployment tool and its inputs through Executor MCP `search` and `describe`. Create an app named `Money Tracker` or use the name supplied by the owner. Send the source-only package with these paths relative to `apps/money-tracker/`.

   - `index.ts`
   - `schema.ts`
   - `dutchkit.ts`
   - `expense-history.ts`
   - `ui/assets.d.ts`
   - `ui/index.html`
   - `ui/main.tsx`
   - `ui/save-error.ts`
   - `ui/style.css`
   - `migrations/0001_money_tracker.sql`
   - `package.json`

3. To deploy from Git, open the target workspace’s app deployment interface. If it offers a Git source, select the repository and exact commit, and use `apps/money-tracker/` as the app directory. Check that the deployment includes the same files. If the Git option is unavailable, use App Management. The live deployment controls, tool inputs, and availability of Git deployment were not verified here.
4. In Executor, confirm the app ID and active deployment. Check that the app database has applied `migrations/0001_money_tracker.sql`. Use the deployment details and the smoke test below to confirm the schema is ready. The host’s migration status display was not verified here.

## Verification

1. Open the deployed app UI in Executor. Use **Criar grupo** to create a test group in BRL, then use **Adicionar** to add two test members.
2. Under **Novo lançamento**, enter a test expense of `10,01` BRL, choose a payer, leave both members selected with equal weights, and select **Lançar**.
3. Reload the UI and reopen the group. Confirm that the two members and the expense are still there. In the saved expense, add the two displayed shares. One should be 5.00 BRL and the other 5.01 BRL, for a total of 10.01 BRL. Confirm that the preview matched the saved breakdown, including which member received the extra cent.
4. The [English README](README.md) records a previous issue with browser writes. If a UI write fails, record the displayed message (the current UI maps known errors and hides technical details) and report the UI check as failed. If you check the backend through Executor’s MCP tools, look for any saved test records before retrying writes. Report the MCP result separately. The hosted UI smoke test was not verified here.

## Storage and limits

- The app database stores groups in `groups`, participants in `members`, amounts and payer details in `expenses`, and per-member weights in `expense_shares`. The [initial migration](migrations/0001_money_tracker.sql) creates all four tables. Without it on a fresh database, even `listGroups` fails with a missing-table error, and group, member, and expense writes and summaries fail.
- `listExpenses` shows the 500 most recent expenses. `groupSummary` uses the full group history for totals, balances and transfers.
- Expense totals and shares use integer cents. Each group has one currency. The app converts a foreign amount to the group currency once at entry using the supplied exchange rate. Balances and settlements use the group currency.
- The UI is in Portuguese. Keep the DutchKit attribution and MPL-2.0 notice in [dutchkit.ts](dutchkit.ts), which is derived from [lakafior/Dutch](https://github.com/lakafior/Dutch).
