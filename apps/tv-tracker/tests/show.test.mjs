import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { toShow } from '../show.ts';

test('Show maps stored progress to the public fields and omits unset numbers', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../migrations/0001_tv_tracker.sql', import.meta.url), 'utf8'));
  const row = db.prepare(`INSERT INTO shows (id, title, status, position, updated_at)
    VALUES ('demo', 'Demo', 'assistindo', 1, 2) RETURNING *`).get();
  const show = { id: 'demo', title: 'Demo', status: 'assistindo', genre: '', platform: '', note: '' };
  assert.deepEqual(toShow(row), show);

  db.exec(`UPDATE shows SET stopped_season=0, stopped_episode=2, released_season=3, released_episode=4`);
  assert.deepEqual(toShow(db.prepare('SELECT * FROM shows').get()), {
    ...show, stoppedSeason: 0, stoppedEpisode: 2, releasedSeason: 3, releasedEpisode: 4,
  });
});
