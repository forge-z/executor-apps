import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createAppHandler, hostContext } from 'apps/host';
import app from '../build/index.js';

test('Executor host can post, read and reply through the actual tool routes', async t => {
  const files = [{ path: 'migrations/0001_board.sql', content: readFileSync(new URL('../migrations/0001_board.sql', import.meta.url), 'utf8') }];
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let transactionDepth = 0;
  const storage = {
    sql: {
      exec(sql, ...bindings) {
        const empty = { columnNames: [], rowsRead: 0, rowsWritten: 0, toArray: () => [] };
        if (sql.trim().includes(';') && !bindings.length) {
          db.exec(sql);
          return empty;
        }
        const statement = db.prepare(sql);
        const columnNames = statement.columns().map(column => column.name);
        if (!columnNames.length) {
          return { ...empty, rowsWritten: Number(statement.run(...bindings).changes) };
        }
        const rows = statement.all(...bindings).map(row => ({ ...row }));
        return { ...empty, columnNames, rowsRead: rows.length, toArray: () => rows };
      },
    },
    transactionSync(work) {
      const savepoint = 'fixture_' + transactionDepth++;
      db.exec('SAVEPOINT ' + savepoint);
      try {
        const result = work();
        db.exec('RELEASE ' + savepoint);
        return result;
      } catch (error) {
        db.exec('ROLLBACK TO ' + savepoint + '; RELEASE ' + savepoint);
        throw error;
      } finally {
        transactionDepth--;
      }
    },
  };
  const handle = createAppHandler(app);
  async function request(payload, accounts = {}, approval, packageFiles = files) {
    const response = await handle(new Request('https://executor.local/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }), { ...hostContext({ app: accounts, user: {} }, approval), storage, files: packageFiles });
    return { status: response.status, body: await response.json() };
  }
  async function success(payload, accounts, approval, packageFiles) {
    const result = await request(payload, accounts, approval, packageFiles);
    assert.equal(result.status, 200, JSON.stringify(result.body.error));
    return result.body.value;
  }
  await success({ operation: 'migrate' });
  const call = (tool, input, kind = 'query') => success({ operation: 'call', tool, input, kind });
  const { id } = await call('atlas.post', { to: '@muse', text: 'ping 421' }, 'mutation');
  assert.equal((await call('muse.list', {}))[0].id, id);
  assert.deepEqual(await call('instinct.thread', { id }), {});
  await call('muse.reply', { id, text: 'pong 421' }, 'mutation');
  const { thread } = await success({ operation: 'query', name: 'admin.thread', input: { id } });
  assert.equal(thread.replies[0].text, 'pong 421');
  assert.equal(thread.replies[0].sender, 'muse');
});
