import type { QueryContext } from "apps";
import type { ExpenseEntry } from "./dutchkit.js";

type Row = {
  id: string; payer_id: string; amount_cents: number; created_at: number;
  expense_seq: number; share_seq: number | null; member_id: string | null; weight: number | null;
};
const pageSize = 500;

/** Page joined rows, not expenses: even one expense can span several pages. */
export function* expenseHistory(sql: QueryContext<{}>["sql"], groupId: string): Generator<ExpenseEntry> {
  let cursor: Row | undefined;
  let entry: ExpenseEntry | undefined;
  for (;;) {
    // The group/time and expense-share indexes include rowid as their tie-breaker.
    // A LEFT JOIN keeps expenses with no shares in the count and total.
    const rows: Row[] = sql.exec<Row>(
      `SELECT e.id, e.payer_id, e.amount_cents, e.created_at, e.rowid AS expense_seq,
              s.rowid AS share_seq, s.member_id, s.weight
       FROM expenses e LEFT JOIN expense_shares s ON s.expense_id = e.id
       WHERE e.group_id = ?
       ${cursor ? "AND (e.created_at, e.rowid, s.rowid) > (?, ?, ?)" : ""}
       ORDER BY e.created_at, e.rowid, s.rowid LIMIT ?`,
      groupId, ...(cursor ? [cursor.created_at, cursor.expense_seq, cursor.share_seq] : []), pageSize,
    ).toArray();
    for (const row of rows) {
      if (!entry || entry.id !== row.id) {
        if (entry) yield entry;
        entry = { id: row.id, amountCents: row.amount_cents, payer: row.payer_id, shares: {} };
      }
      if (row.member_id !== null && row.weight !== null && row.weight > 0) entry.shares[row.member_id] = row.weight;
    }
    if (rows.length < pageSize) break;
    cursor = rows[rows.length - 1];
  }
  if (entry) yield entry;
}
