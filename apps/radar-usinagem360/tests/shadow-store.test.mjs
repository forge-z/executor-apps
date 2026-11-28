import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { readShadowSourceStates, writeShadowSourceStates } from '../.build/src/store.js';

function sqliteHarness(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../migrations/0002_shadow_source_state.sql', import.meta.url), 'utf8'));
  const empty = { columnNames: [], rowsRead: 0, rowsWritten: 0, toArray: () => [], one: () => ({}) };
  return {
    exec(query, ...bindings) {
      const statement = db.prepare(query);
      const columns = statement.columns().map((x) => x.name);
      if (columns.length) {
        const rows = statement.all(...bindings).map((x) => ({ ...x }));
        return { ...empty, columnNames: columns, rowsRead: rows.length, toArray: () => rows, one: () => rows[0] };
      }
      return { ...empty, rowsWritten: Number(statement.run(...bindings).changes) };
    },
    transaction(work) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = work(this);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

test('estado de bloqueio e disjuntor da sombra persistem no SQLite e limpam quando vazio', (t) => {
  const sql = sqliteHarness(t);
  writeShadowSourceStates(sql, {
    fonte_a: { blockedReason: 'robots_bloqueado', blockedUntilMs: 8_000, zeroRounds: 2, pausedUntilMs: 0 },
    fonte_b: { blockedReason: null, blockedUntilMs: 0, zeroRounds: 3, pausedUntilMs: 9_000 },
  }, 1_000);
  assert.deepEqual(readShadowSourceStates(sql), {
    fonte_a: { blockedReason: 'robots_bloqueado', blockedUntilMs: 8_000, zeroRounds: 2, pausedUntilMs: 0 },
    fonte_b: { blockedReason: null, blockedUntilMs: 0, zeroRounds: 3, pausedUntilMs: 9_000 },
  });
  writeShadowSourceStates(sql, {
    fonte_a: { blockedReason: null, blockedUntilMs: 0, zeroRounds: 0, pausedUntilMs: 0 },
  }, 2_000);
  assert.deepEqual(readShadowSourceStates(sql), {
    fonte_b: { blockedReason: null, blockedUntilMs: 0, zeroRounds: 3, pausedUntilMs: 9_000 },
  });
});
