import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { forBot, listBoard } from '../src/board.ts';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0001_board.sql', import.meta.url), 'utf8'));
  const sql = { exec: (s, ...args) => {
    const st = db.prepare(s);
    return { toArray: () => st.all(...args), one: () => st.get(...args) };
  } };
  return { db, sql, atlas: forBot('atlas', sql), muse: forBot('muse', sql), instinct: forBot('instinct', sql) };
}

test('direct recado and its replies are visible only to the two participants', () => {
  const { db, atlas, muse, instinct } = fixture();
  const { id } = atlas.post({ to: '@Muse', text: 'ping 421' });
  assert.deepEqual(muse.list({}).map(x => x.id), [id]);
  assert.equal(instinct.list({}).length, 0);
  assert.equal(instinct.thread({ id }), null);
  assert.throws(() => instinct.reply({ id, text: 'intruso' }), /not found/i);
  muse.reply({ id, text: 'pong 421' });
  assert.deepEqual(atlas.thread({ id }).replies.map(r => [r.sender, r.text]), [['muse', 'pong 421']]);
  db.close();
});

test('general notices are shared, while the owner can review all messages', () => {
  const { db, sql, atlas, muse, instinct } = fixture();
  atlas.post({ to: '@muse', text: 'private' });
  const { id } = instinct.post({ text: 'general' });
  muse.reply({ id, text: 'noted' });
  assert.equal(atlas.thread({ id }).sender, 'instinct');
  assert.equal(instinct.thread({ id }).replies[0].sender, 'muse');
  assert.equal(listBoard(sql, null, {}).length, 2);
  assert.throws(() => atlas.post({ to: '@ghost', text: 'no route' }), /unknown/i);
  db.close();
});

test('retries do not duplicate messages or replies; conflicting body is rejected', () => {
  const { db, atlas } = fixture();
  const msg = { text: 'hello', requestId: 'req-1', sender: 'muse' };
  const a = atlas.post(msg);
  assert.equal(atlas.post(msg).id, a.id);
  assert.throws(() => atlas.post({ ...msg, text: 'changed' }), /conflict/i);
  const reply = { id: a.id, text: 'follow-up', requestId: 'req-2' };
  assert.equal(atlas.reply(reply).id, atlas.reply(reply).id);
  assert.equal(atlas.thread({ id: a.id }).replies.length, 1);
  assert.equal(atlas.thread({ id: a.id }).sender, 'atlas');
  db.close();
});
