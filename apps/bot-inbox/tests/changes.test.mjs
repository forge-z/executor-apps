import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { bots, forBot } from '../src/board.ts';
import { readChanges } from '../src/changes.ts';

const migration = name => readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');
const board = migration('0001_board');
const changes = migration('0002_changes');

function open(t, migrations = board + changes, path = ':memory:') {
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  if (migrations) db.exec(migrations);
  const sql = { exec: (s, ...args) => {
    const st = db.prepare(s);
    return { toArray: () => st.all(...args), one: () => st.get(...args) };
  } };
  const mailbox = bot => ({ ...forBot(bot, sql), changes: input => readChanges(sql, bot, input) });
  return { db, atlas: mailbox('atlas'), muse: mailbox('muse'), instinct: mailbox('instinct') };
}

function page(bot, ids, after = 0) {
  const { source } = bot.changes({});
  assert.deepEqual(bot.changes({ source, after }), {
    source, head: ids.length, after, ids: ids.slice(after, after + 16),
  });
}

test('upgrade starts empty, including old replies; new replies inherit the old thread audience', t => {
  const { db, atlas, muse, instinct } = open(t, board);
  const { id } = atlas.post({ to: 'muse', text: 'old' });
  muse.reply({ id, text: 'old reply' });
  const general = muse.post({ text: 'old general' });
  db.exec(changes);
  assert.deepEqual(db.prepare('SELECT bot FROM inbox_sources ORDER BY bot').all().map(r => r.bot), [...bots].sort());
  for (const bot of [atlas, muse, instinct]) page(bot, []);

  muse.reply({ id, text: 'new reply' });
  atlas.reply({ id, text: 'another reply' });
  instinct.reply({ id: general.id, text: 'public reply' });
  page(atlas, [`r_${id}_2`, `r_${general.id}_4`]);
  page(muse, [`r_${id}_3`, `r_${general.id}_4`]);
  page(instinct, []);
  assert.equal(atlas.thread({ id, after: 1, limit: 1 }).replies[0].text, 'new reply');
});

test('mixed creation order is local to each audience; own writes and retries never append', t => {
  const { atlas, muse, instinct } = open(t);
  const post = { to: 'muse', text: 'private', requestId: 'first' };
  const { id } = atlas.post(post);
  const visible = instinct.post({ text: 'general' });
  const reply = { id, text: 'answer', requestId: 'second' };
  muse.reply(reply);
  atlas.post({ to: 'atlas', text: 'self' });
  atlas.reply({ id: visible.id, text: 'general reply' });
  const last = muse.post({ to: 'atlas', text: 'last' });
  assert.equal(atlas.post(post).duplicate, true);
  assert.equal(muse.reply(reply).duplicate, true);
  assert.throws(() => muse.reply({ ...reply, text: 'conflict' }));
  assert.throws(() => instinct.reply({ id, text: 'hidden' }));
  page(atlas, [`t_${visible.id}`, `r_${id}_1`, `t_${last.id}`]);
  page(muse, [`t_${id}`, `t_${visible.id}`, `r_${visible.id}_2`]);
  page(instinct, [`r_${visible.id}_2`]);
});

test('successive reads return exact stable pages of at most 16 and a content-free baseline', t => {
  const { atlas, muse } = open(t);
  const { source } = muse.changes({});
  assert.match(source, /^muse_[0-9a-f]{32}$/);
  const ids = Array.from({ length: 35 }, (_, i) => `t_${atlas.post({ text: `note ${i}` }).id}`);
  assert.deepEqual(muse.changes({}), { source, head: 35 });
  for (const after of [0, 16, 32, 35, 0]) page(muse, ids, after);
});

test('reject incomplete, foreign, extra and unsafe cursors; never silently rebaseline', t => {
  const { atlas, muse } = open(t);
  const { source } = muse.changes({});
  const replacement = open(t).muse.changes({}).source;
  assert.notEqual(source, replacement);
  for (const input of [null, [], 'bad', { bot: 'atlas' }, { source }, { after: 0 },
    { source, after: 0, bot: 'atlas' }, { source: atlas.changes({}).source, after: 0 },
    { source: replacement, after: 0 }, { source: `${source}\n`, after: 0 },
    ...[-1, 1, 0.5, '0', null, true, undefined, NaN, Infinity, 2 ** 53].map(after => ({ source, after }))]) {
    assert.throws(() => muse.changes(input), /Invalid changes/);
  }
});

test('events commit or roll back with messages; independent connections share the same tail', t => {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-'));
  const path = join(dir, 'board.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = open(t, board + changes, path);
  const b = open(t, '', path);
  const { source } = a.muse.changes({});
  a.db.exec('BEGIN');
  a.atlas.post({ text: 'rollback' });
  assert.equal(a.muse.changes({}).head, 1);
  assert.deepEqual(b.muse.changes({}), { source, head: 0 });
  assert.throws(() => b.instinct.post({ text: 'competing writer' }), /locked/);
  a.db.exec('ROLLBACK');
  const first = b.instinct.post({ text: 'committed' });
  a.atlas.reply({ id: first.id, text: 'reply' });
  const ids = [`t_${first.id}`, `r_${first.id}_1`];
  page(b.muse, ids);
  assert.deepEqual(open(t, '', path).muse.changes({ source, after: 0 }), { source, head: 2, after: 0, ids });
});

test('a failed fan-out rolls back the message and all its events', t => {
  const { db, atlas, muse, instinct } = open(t);
  db.exec(`CREATE TRIGGER fail_append BEFORE INSERT ON inbox_events WHEN NEW.bot = 'instinct'
    BEGIN SELECT RAISE(ABORT, 'cannot append'); END;`);
  assert.throws(() => atlas.post({ text: 'general' }), /cannot append/);
  assert.deepEqual(atlas.list({}), []);
  page(muse, []);
  page(instinct, []);
});

test('reject malformed IDs and missing positions instead of returning partial pages', t => {
  const { db, atlas, muse } = open(t);
  const { id } = atlas.post({ text: 'sample' });
  const { source } = muse.changes({});
  const update = db.prepare("UPDATE inbox_events SET event_id = ? WHERE bot = 'muse'");
  for (const bad of ['t_invalid', `t_${id}x`, `r_${id}_0`, `r_${id}_01`, `r_${id}_9007199254740992`]) {
    update.run(bad);
    assert.throws(() => muse.changes({ source, after: 0 }), /Invalid mailbox events/);
  }
  update.run(`t_${id}`);
  db.exec("UPDATE inbox_events SET position = 2 WHERE bot = 'muse'");
  assert.throws(() => muse.changes({ source, after: 0 }), /Invalid mailbox events/);
});
