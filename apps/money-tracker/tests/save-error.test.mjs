import assert from 'node:assert/strict';
import test from 'node:test';

test('saveErrorMessage explains application validation failures in Portuguese', async () => {
  const { saveErrorMessage } = await import('../ui/save-error.ts');
  const cases = [
    ['invalid_amount', /valor/i],
    ['invalid_rate', /taxa de câmbio/i],
    ['invalid_currency', /três letras/i],
    ['payer_not_member', /quem pagou/i],
    ['invalid_shares', /dividir/i],
    ['invalid_foreign', /valor convertido/i],
    ['invalid_input', /campos/i],
    ['group_not_found', /grupo/i],
    ['invalid_group_name', /nome do grupo/i],
    ['invalid_member_name', /nome do participante/i],
  ];
  for (const [code, expected] of cases) {
    const message = saveErrorMessage(new Error(code));
    assert.match(message, expected, code);
    assert.ok(!message.includes(code), code);
  }
});

test('saveErrorMessage handles SDK rejections and hides unknown technical details', async () => {
  const { saveErrorMessage } = await import('../ui/save-error.ts');
  assert.match(saveErrorMessage({ _tag: 'UiUnauthorized' }), /sessão/i);
  assert.match(saveErrorMessage({ _tag: 'UiForbidden' }), /permissão/i);
  assert.match(saveErrorMessage({ _tag: 'UiDeploymentChanged' }), /atualizado/i);
  assert.match(saveErrorMessage({ _tag: 'UiFailed', reason: 'unavailable' }), /indisponível/i);
  assert.match(saveErrorMessage({ _tag: 'UiFailed', reason: 'account_required' }), /conta/i);
  const fallback = saveErrorMessage({ _tag: 'UiFailed', reason: 'operation_failed' });
  assert.match(fallback, /gravação/i);
  assert.equal(saveErrorMessage(new Error('SQLITE_ERROR: detail')), fallback);
  assert.equal(saveErrorMessage('constructor'), fallback);
});
