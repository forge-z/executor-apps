// SYNTHETIC vectors. These tests check the ranking MECHANISM with hand-built unit vectors whose cosine to the
// query is chosen by hand. They say nothing about OpenAI embedding quality; no number here is a quality number.
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizedSemantic, rank, score, semanticWeight } from '../build/src/rank.js';
import { fixture, hasFixture } from './ranking-baseline.mjs';

// Both tests place hand-built vectors on the 12 production facts, so without the local fixture there is nothing to rank.
const skip = hasFixture ? false : 'tests/fixtures/local-memory.json is a local, uncommitted fixture';

const dimensions = 64;
const queryVector = Array.from({ length: dimensions }, (_, i) => i === 0 ? 1 : 0);
/** Unit vector whose cosine with queryVector is exactly `cosine`; each fact gets its own orthogonal axis. */
function withCosine(cosine, axis) {
  const v = new Array(dimensions).fill(0);
  v[0] = cosine;
  v[axis] = Math.sqrt(1 - cosine * cosine);
  return v;
}
function rowsWith(cosines, fallback) {
  return fixture.facts.map((fact, i) => ({ ...fact, vector: withCosine(cosines[fact.key] ?? fallback, i + 1) }));
}
const q1 = fixture.queries.find(q => q.id === 'Q1');

test('SYNTHETIC vectors: a fact with zero lexical overlap outranks a single-word lexical hit (Q1 over the 12 production facts)', { skip }, () => {
  // Q1 shares one word ("codigo") with app-money-tracker and none with pi-bot.entrega_fluxo.
  // Hand-picked cosines: pi-bot 0.65, money-tracker 0.25, the other ten 0.20 (median 0.20).
  const rows = rowsWith({ 'pi-bot.entrega_fluxo': 0.65, 'app-money-tracker': 0.25 }, 0.2);
  const lexicalOf = key => score(rows, q1.query, queryVector).matches.find(match => match.key === key).lexical;
  assert.equal(lexicalOf('pi-bot.entrega_fluxo'), 0, 'precondition: no lexical overlap');
  assert.ok(lexicalOf('app-money-tracker') > 0, 'precondition: one-word lexical hit');
  const keys = rank(rows, q1.query, 5, queryVector).map(fact => fact.key);
  assert.equal(keys[0], 'pi-bot.entrega_fluxo', `zero-overlap fact should rank first, got [${keys.join(', ')}]`);
  assert.ok(keys.includes('app-money-tracker'), 'the lexical hit stays in the results');
});

test('SYNTHETIC vectors: a query whose every word matches keeps its lexical winner against a stronger vector', { skip }, () => {
  // Every content word of this query is in piloto.farol, so nothing is diluted; a rival with a far better cosine
  // (0.70 vs 0.20) must still not take rank 1, before and after the change.
  const query = 'lente citrina do farol';
  const rows = rowsWith({ 'harness.rotinas': 0.7 }, 0.2);
  const keys = rank(rows, query, 5, queryVector).map(fact => fact.key);
  assert.equal(keys[0], 'piloto.farol');
  assert.ok(1 > semanticWeight * normalizedSemantic(0.7, 0.2), 'precondition: the rival cannot reach a full lexical score');
});
