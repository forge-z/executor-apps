import assert from 'node:assert/strict';
import test from 'node:test';
import { listRequest, threadRequest } from '../src/panel-input.ts';

test('initial panel queries omit optional fields instead of passing undefined into the Executor client', () => {
  assert.deepEqual(listRequest(), { limit: 25 });
  assert.deepEqual(threadRequest('a'), { id: 'a', limit: 25 });
});

test('selected filter and pagination cursor are retained', () => {
  assert.deepEqual(listRequest('direct', 12), { scope: 'direct', before: 12, limit: 25 });
  assert.deepEqual(threadRequest('a', 9), { id: 'a', after: 9, limit: 25 });
});
