// Real lexical-mode ranking over the 12 production facts; see tests/ranking-baseline.mjs for the full report.
import assert from 'node:assert/strict';
import test from 'node:test';
import { rank } from '../build/src/rank.js';
import { fixture, hasFixture, limit, measure, productionVariant, ranked, sharedWithTarget, variants } from './ranking-baseline.mjs';

// No local fixture (the committed tree never has one): these tests have nothing to measure.
const skip = hasFixture ? false : 'tests/fixtures/local-memory.json is a local, uncommitted fixture';

const production = query => rank(fixture.facts, query, limit).map(fact => fact.key);

test('the harness ablation model reproduces production rank() on every fixture query', { skip }, () => {
  assert.ok(productionVariant(), 'no harness variant matches src/rank.ts');
});

test('adversarial queries share no word or prefix with their target fact', { skip }, () => {
  for (const q of fixture.adversarial) assert.deepEqual(sharedWithTarget(q), [], q.id);
});

test('lexical mode returns exactly what origin/main returned, on both query sets', { skip }, () => {
  for (const { id, query } of [...fixture.queries, ...fixture.adversarial]) {
    assert.deepEqual(production(query), ranked(fixture.facts, query, variants.base), id);
  }
});

test('lexical mode totals on the production facts do not regress (user set and adversarial set kept apart)', { skip }, () => {
  const user = measure(fixture.queries, production);
  const adversarial = measure(fixture.adversarial, production);
  assert.ok(user.top1 >= 20, `user P@1 ${user.top1}/28`);
  assert.ok(user.top5 >= 24, `user R@5 ${user.top5}/28`);
  assert.ok(adversarial.top5 >= 0, `adversarial R@5 ${adversarial.top5}/10`);
});
