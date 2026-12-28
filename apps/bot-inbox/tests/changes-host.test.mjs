import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createAppHandler, hostContext } from 'apps/host';
import app from '../build/index.js';

test('Executor migrates the existing board and exposes a fixed, read-only changes route', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const storage = {
    sql: {
      exec(sql, ...args) {
        const empty = { columnNames: [], rowsRead: 0, rowsWritten: 0, toArray: () => [] };
        if (!args.length && sql.includes(';')) {
          db.exec(sql);
          return empty;
        }
        const st = db.prepare(sql);
        const columnNames = st.columns().map(c => c.name);
        if (!columnNames.length) return { ...empty, rowsWritten: Number(st.run(...args).changes) };
        const rows = st.all(...args).map(row => ({ ...row }));
        return { ...empty, columnNames, rowsRead: rows.length, toArray: () => rows };
      },
    },
    transactionSync(work) {
      db.exec('SAVEPOINT host');
      try {
        const result = work();
        db.exec('RELEASE host');
        return result;
      } catch (error) {
        db.exec('ROLLBACK TO host; RELEASE host');
        throw error;
      }
    },
  };
  const handle = createAppHandler(app);
  const files = [];
  async function request(payload) {
    return handle(new Request('https://executor.local/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }), { ...hostContext({ app: {}, user: {} }), storage, files: [...files] });
  }
  async function success(payload) {
    const response = await request(payload);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body.error));
    return body.value;
  }
  async function migrate(path) {
    files.push({ path, content: readFileSync(new URL('../' + path, import.meta.url), 'utf8') });
    await success({ operation: 'migrate' });
  }
  const call = (tool, input, kind = 'query') => success({ operation: 'call', tool, input, kind });
  await migrate('migrations/0001_board.sql');
  const { id } = await call('atlas.post', { to: 'muse', text: 'before' }, 'mutation');
  await migrate('migrations/0002_changes.sql');
  const { source } = await call('muse.changes', {});
  assert.match(source, /^muse_[0-9a-f]{32}$/);
  assert.deepEqual(await call('muse.changes', {}), { source, head: 0 });
  await call('atlas.reply', { id, text: 'after' }, 'mutation');
  assert.deepEqual(await call('muse.changes', { source, after: 0 }), { source, head: 1, after: 0, ids: [`r_${id}_1`] });
  assert.equal((await call('instinct.changes', {})).head, 0);
  assert.equal((await call('atlas.changes', {})).head, 0);
  for (const input of [{ after: 0 }, { source }, { bot: 'atlas' }, { source, after: 2 ** 53 },
    { source: 'atlas_' + 'a'.repeat(32), after: 0 }]) {
    const response = await request({ operation: 'call', kind: 'query', tool: 'muse.changes', input });
    assert.notEqual(response.status, 200);
  }
});
