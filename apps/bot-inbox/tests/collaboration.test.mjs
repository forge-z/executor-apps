import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createAppHandler, hostContext } from 'apps/host';
import app from '../build/index.js';

async function board(t) {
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
        const statement = db.prepare(sql);
        const columnNames = statement.columns().map(c => c.name);
        if (!columnNames.length) return { ...empty, rowsWritten: Number(statement.run(...args).changes) };
        const rows = statement.all(...args).map(row => ({ ...row }));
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
  async function request(payload, expectFailure = false) {
    const response = await handle(new Request('https://executor.local/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }), { ...hostContext({ app: {}, user: {} }), storage, files: [...files] });
    const body = await response.json();
    if (expectFailure) return assert.notEqual(response.status, 200, payload.name);
    assert.equal(response.status, 200, JSON.stringify(body.error));
    return body.value;
  }
  const query = (name, input = {}) => request({ operation: 'query', name, input });
  const mutate = (name, input) => request({ operation: 'mutate', name, input });
  const deny = (name, input) => request({ operation: 'mutate', name, input }, true);
  async function migrate(path) {
    files.push({ path, content: readFileSync(new URL('../' + path, import.meta.url), 'utf8') });
    await request({ operation: 'migrate' });
  }
  await migrate('migrations/0001_board.sql');
  await migrate('migrations/0002_changes.sql');
  return { query, mutate, deny, upgrade: () => migrate('migrations/0003_collaboration.sql') };
}

test('upgrade preserves direct events; channel searches, pages and events respect membership', async t => {
  const { query, mutate, deny, upgrade } = await board(t);
  const old = await mutate('atlas.post', { to: 'muse', text: 'Test12 @instinctive' });
  const cursor = await query('muse.changes');
  await upgrade();
  assert.deepEqual(await query('muse.changes'), cursor);
  await deny('instinct.post', { to: '#lab', text: 'outside' });
  const { id } = await mutate('atlas.post', { to: '#lab', text: 'Report' });
  await deny('instinct.reply', { id, text: 'outside' });
  await mutate('muse.reply', { id, text: 'Test%_ @instinct!' });
  await mutate('atlas.reply', { id, text: 'Test%_ again' });
  for (const filter of [{}, { search: 'test%_' }, { mention: 'instinct' }]) {
    assert.deepEqual(await query('instinct.list', filter), []);
  }
  assert.deepEqual(await query('instinct.thread', { id }), {});
  for (const filter of [{ scope: 'channel' }, { channel: '#lab' }, { search: 'test%_' }, { mention: 'instinct' }]) {
    assert.deepEqual((await query('muse.list', filter)).map(row => row.id), [id]);
  }
  assert.deepEqual((await query('muse.list', { scope: 'direct' })).map(row => row.id), [old.id]);
  const { thread } = await query('atlas.thread', { id, limit: 1 });
  assert.equal(thread.recipient, '#lab');
  assert.deepEqual(thread.members.slice().sort(), ['atlas', 'muse']);
  assert.equal(thread.latest, 2);
  assert.deepEqual(thread.replies.map(r => r.seq), [1]);
  const next = await query('atlas.thread', { id, after: thread.nextAfter });
  assert.deepEqual(next.thread.replies.map(r => r.seq), [2]);
  const { source } = await query('atlas.changes');
  assert.deepEqual((await query('atlas.changes', { source, after: 0 })).ids, [`r_${id}_1`]);
  assert.deepEqual((await query('muse.changes', { source: cursor.source, after: 0 })).ids,
    [`t_${old.id}`, `t_${id}`, `r_${id}_2`]);
  assert.equal((await query('instinct.changes')).head, 0);
});

test('private file bytes require an explicit authorized read and retries must match', async t => {
  const { query, mutate, deny, upgrade } = await board(t);
  await upgrade();
  const file = { name: 'note.txt', base64: 'YWJj' };
  await deny('atlas.post', { channel: '#lab', text: 'not a broadcast' });
  await deny('atlas.post', { too: 'muse', text: 'typo' });
  await deny('atlas.post', { text: 'no implicit file broadcast', file });
  const post = { to: 'muse', text: 'sample', requestId: 'sample-1', file };
  const { id } = await mutate('atlas.post', post);
  assert.deepEqual(await mutate('atlas.post', post), { id, duplicate: true });
  await deny('atlas.post', { ...post, file: { ...file, base64: 'ZA==' } });
  await deny('atlas.post', { ...post, decision: true });
  for (const invalid of [{ ...file, name: '../note.txt' }, { ...file, base64: '!' },
    { ...file, base64: Buffer.alloc(32769).toString('base64') }]) {
    await deny('atlas.post', { to: 'muse', text: 'invalid', file: invalid });
  }
  const [row] = await query('muse.list');
  assert.equal(row.fileName, file.name);
  assert.equal(row.file, undefined);
  assert.equal((await query('muse.thread', { id })).thread.file, undefined);
  assert.equal((await query('admin.thread', { id })).thread.file, undefined);
  const input = { id, includeFile: true };
  assert.deepEqual(await query('instinct.thread', input), {});
  assert.deepEqual((await query('muse.thread', input)).thread.file, file);
  assert.deepEqual((await query('admin.thread', input)).thread.file, file);
  assert.equal((await query('muse.changes')).head, 1);
});

test('only explicit current receipts mark read and only one current panel answer resolves a decision', async t => {
  const { query, mutate, deny, upgrade } = await board(t);
  await upgrade();
  const { id } = await mutate('atlas.post', { text: 'choose', decision: true });
  const root = async () => (await query('admin.thread', { id })).thread;
  assert.equal((await root()).readThrough, undefined);
  assert.equal((await query('admin.list', { scope: 'unread' }))[0].id, id);
  assert.deepEqual(await mutate('admin.receipt', { id, latest: 0 }), { id });
  assert.deepEqual(await query('admin.list', { scope: 'unread' }), []);
  await mutate('muse.reply', { id, text: 'yes' });
  await deny('admin.receipt', { id, latest: 0 });
  await deny('admin.answer', { id, latest: 0, text: 'stale' });
  assert.equal((await query('admin.list', { scope: 'unread' }))[0].readThrough, 0);
  assert.equal((await query('admin.list', { scope: 'pending' }))[0].decision, 'pending');
  const answer = await mutate('admin.answer', { id, latest: 1, text: 'no' });
  await deny('admin.answer', { id, latest: 2, text: 'again' });
  assert.deepEqual(await query('admin.list', { scope: 'pending' }), []);
  const thread = await root();
  assert.equal(thread.decision, 'answered');
  assert.equal(thread.readThrough, 0);
  assert.equal(thread.replies[1].sender, 'panel');
  assert.equal(thread.replies[1].id, answer.id);
  await mutate('admin.receipt', { id, latest: 2 });
  assert.equal((await root()).readThrough, 2);
});

test('attention selects only direct threads and exact mentions on each visible event', async t => {
  const { query, mutate, upgrade } = await board(t);
  await upgrade();
  const { source } = await query('muse.changes');
  const poll = after => query('muse.changes', { source, after, attention: true });
  assert.deepEqual(await query("muse.changes", { attention: true }), { source, head: 0, wake: [] });
  assert.deepEqual(await poll(0), { source, after: 0, head: 0, ids: [], wake: [] });
  const direct = await mutate('atlas.post', { to: 'muse', text: 'private' });
  await mutate('atlas.reply', { id: direct.id, text: 'update' });
  const room = await mutate('atlas.post', { to: '#lab', text: '(@MuSe), @instinct' });
  await mutate('atlas.reply', { id: room.id, text: 'everyone' });
  const shared = await mutate('atlas.post', { text: 'a@muse @muse_bot @@muse @muses' });
  await mutate('atlas.reply', { id: shared.id, text: '@muse!' });
  await mutate('atlas.post', { to: 'instinct', text: '@muse' });
  await mutate('muse.post', { text: '@muse' });
  const normal = await query('muse.changes', { source, after: 0 });
  assert.equal(normal.ids.length, 6);
  assert.equal('wake' in normal, false);
  const { ids } = normal;
  assert.deepEqual(await poll(0), { ...normal, wake: [ids[0], ids[1], ids[2], ids[5]] });
  assert.deepEqual((await poll(3)).wake, [ids[5]]);
  assert.deepEqual((await poll(6)).wake, []);
});

test('attention never advances past a quiet page or leaks the next mention', async t => {
  const { query, mutate, upgrade } = await board(t);
  await upgrade();
  const { source } = await query('muse.changes');
  for (let i = 0; i < 16; i++) await mutate('atlas.post', { text: `general ${i}` });
  const { id } = await mutate('atlas.post', { text: '@muse' });
  const page = await query('muse.changes', { source, after: 0, attention: true });
  assert.equal(page.head, 17);
  assert.equal(page.ids.length, 16);
  assert.deepEqual(page.wake, []);
  assert.deepEqual((await query('muse.changes', { source, after: 16, attention: true })).wake, [`t_${id}`]);
});
