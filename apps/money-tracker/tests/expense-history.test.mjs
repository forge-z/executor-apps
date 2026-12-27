import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { expenseHistory } from '../expense-history.ts';
import { summarizeExpenses, transfersFor } from '../dutchkit.ts';

const roster = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../migrations/0001_money_tracker.sql', import.meta.url), 'utf8'));
  const add = db.prepare('INSERT INTO expenses (id, group_id, payer_id, amount_cents, created_at) VALUES (?,?,?,?,?)');
  const share = db.prepare('INSERT INTO expense_shares (id, expense_id, member_id, weight) VALUES (?,?,?,?)');
  const sizes = [];
  const sql = { exec(query, ...params) {
    const rows = db.prepare(query).all(...params);
    sizes.push(rows.length);
    return { toArray: () => rows };
  } };
  return { add, share, sizes, summary: () => summarizeExpenses(expenseHistory(sql, 'group'), roster) };
}

test('summary includes the oldest weighted expense beyond the 500-item list and isolates groups', t => {
  const { add, share, sizes, summary } = fixture(t);
  add.run('old', 'group', 'a', 17, 1);
  share.run('a', 'old', 'a', 1);
  share.run('b', 'old', 'b', 2);
  add.run('other', 'other-group', 'b', 9000, 2);
  share.run('other', 'other', 'a', 1);
  for (let i = 0; i < 500; i++) {
    add.run(String(i), 'group', 'a', 100, 2);
    share.run(String(i), String(i), 'b', 1);
  }
  const { expenseCount, totalSpentCents, balances } = summary();
  assert.equal(expenseCount, 501);
  assert.equal(totalSpentCents, 50017);
  assert.deepEqual(balances.map(b => b.amountCents), [50011, -50011]);
  assert.deepEqual(transfersFor(balances), [{ from: roster[1], to: roster[0], amountCents: 50011 }]);
  assert.deepEqual(sizes, [500, 2]);
});

test('pages can end on an unshared expense or mid-split without changing the roster rules', t => {
  const { add, share, sizes, summary } = fixture(t);
  for (let i = 0; i < 500; i++) add.run(String(i), 'group', 'a', 1, 1);
  add.run('wide', 'group', 'a', 101, 1);
  share.run('a', 'wide', 'a', 1);
  for (let i = 0; i < 499; i++) share.run(String(i), 'wide', 'removed-' + i, 1);
  share.run('b', 'wide', 'b', 1);
  add.run('unknown-payer', 'group', 'removed', 50, 1);
  share.run('last', 'unknown-payer', 'a', 1);
  const { expenseCount, totalSpentCents, balances } = summary();
  assert.equal(expenseCount, 502);
  assert.equal(totalSpentCents, 651);
  assert.deepEqual(balances.map(b => b.amountCents), [50, -50]);
  assert.deepEqual(sizes, [500, 500, 2]);
});

test('empty expense history returns zero for every member', t => {
  const { summary } = fixture(t);
  assert.deepEqual(summary(), {
    expenseCount: 0, totalSpentCents: 0,
    balances: roster.map(participant => ({ participant, amountCents: 0 })),
  });
});
