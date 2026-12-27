import assert from 'node:assert/strict';
import test from 'node:test';
import * as dutchkit from '../dutchkit.ts';

const { convertedCents, expenseAmountFields, moneyFromAmount, parseMajorAmount, splitAmong } = dutchkit;

for (const [input, expected] of [
  ['1234,56', 1234.56],
  ['1.234,56', 1234.56],
  ['1234.56', 1234.56],
  ['1,5', 1.5],
  [' 12 ', 12],
  ['', undefined],
  ['abc', undefined],
  ['-12', undefined],
  ['1e3', undefined],
]) {
  test(`parseMajorAmount handles ${JSON.stringify(input)}`, () => {
    assert.equal(parseMajorAmount(input), expected);
  });
}

test('parseMajorAmount rejects malformed grouping and non-decimal number syntax', () => {
  for (const input of ['12.34,56', '1.234.56', '1,2,3', '0x10', 'Infinity', '9'.repeat(309)]) {
    assert.equal(parseMajorAmount(input), undefined, input);
  }
});

test('moneyFromAmount rounds half cents away from zero and preserves a parsed expense', () => {
  assert.equal(moneyFromAmount(0.004), 0);
  assert.equal(moneyFromAmount(0.005), 1);
  assert.equal(moneyFromAmount(-0.005), -1);
  assert.equal(moneyFromAmount(parseMajorAmount('1.234,56')), 123456);
});

test('splitAmong preserves cents, breaks ties by position and rejects invalid weights', () => {
  assert.deepEqual(splitAmong(5, []), []);
  assert.deepEqual(splitAmong(5, [1, 0]), []);
  assert.deepEqual(splitAmong(-5, [1, 1]), [-3, -2]);
  const cents = moneyFromAmount(parseMajorAmount('0,05'));
  assert.deepEqual(splitAmong(cents, [1, 1]), [3, 2]);
  assert.deepEqual(splitAmong(cents, [2, 1]), [3, 2]);
});

test('preview and saved shares reconcile an odd cent in the same member ID order', () => {
  const names = new Map([['b', 'B'], ['a', 'A']]);
  const amount = moneyFromAmount(parseMajorAmount('10,01'));
  assert.equal(dutchkit.breakdown(names, amount, { b: 100, a: 100 }), 'A 5.01 · B 5.00');
  assert.equal(dutchkit.breakdown(names, amount, { a: 100, b: 50 }), 'A 6.67 · B 3.34');
  assert.equal(dutchkit.breakdown(names, amount, {}), '');
});

test('convertedCents validates inputs and divides by the parsed rate before rounding', () => {
  assert.equal(convertedCents(-1, 2), undefined);
  for (const rate of [0, -1, Infinity, NaN]) {
    assert.equal(convertedCents(1, rate), undefined);
  }
  assert.equal(convertedCents(0.01, 2), 1);
  assert.equal(convertedCents(parseMajorAmount('1.234,56'), parseMajorAmount('2,5')), 49382);
});

test('expenseAmountFields omits optional fields for the other payment mode', () => {
  const local = expenseAmountFields(1234.56);
  const foreign = expenseAmountFields(10, { currency: ' usd ', rate: 2 });
  assert.deepEqual(local, { amountMajor: 1234.56 });
  assert.deepEqual(foreign, { foreignAmount: 10, foreignCurrency: 'USD', foreignRate: 2 });
});

test('expenseAmountFields rejects amounts that cannot be saved as positive whole cents', () => {
  for (const amount of [undefined, 0, 0.004, -1, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => expenseAmountFields(amount), { message: 'invalid_amount' });
  }
  assert.throws(() => expenseAmountFields(0.01, { currency: 'USD', rate: 10 }), { message: 'invalid_foreign' });
});

test('expenseAmountFields identifies an invalid exchange rate or currency', () => {
  for (const rate of [undefined, 0, -1, Infinity, NaN]) {
    assert.throws(() => expenseAmountFields(10, { currency: 'USD', rate }), { message: 'invalid_rate' });
  }
  assert.throws(() => expenseAmountFields(10, { currency: 'US', rate: 2 }), { message: 'invalid_currency' });
});
