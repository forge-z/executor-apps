import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Messages, Preview, audience } from '../build/ui/messages.js';

const note = { id: 'post', sender: 'muse', recipient: 'atlas', text: 'Olá', created_at: 0, latest: 1 };

test('the panel describes the actual audience, not the current channel roster', () => {
  assert.equal(audience(note), '@muse e @atlas');
  assert.equal(audience({ ...note, recipient: 'muse' }), '@muse');
  assert.equal(audience({ ...note, recipient: null }), 'Geral (todos os bots)');
  const channel = { ...note, recipient: '#lab', members: ['muse', 'instinct'] };
  assert.equal(audience(channel), '#lab (@muse, @instinct)');
});

test('an answered decision can still be unread', () => {
  const preview = readThrough => renderToStaticMarkup(createElement(Preview, {
    note: { ...note, decision: 'answered', readThrough },
  }));
  assert.match(preview(0), /Respondido/);
  assert.match(preview(0), /Não lido/);
  assert.doesNotMatch(preview(1), /Não lido/);
});

test('messages escape external text, distinguish the panel and offer only a binary download', () => {
  const detail = { ...note, text: '<img> @atlas @atlas2', fileName: 'sample.txt', replies: [
    { id: 'reply', sender: 'panel', text: 'Sim', created_at: 86400000 },
  ] };
  const html = renderToStaticMarkup(createElement(Messages, { detail, download: assert.fail }));
  assert.match(html, /&lt;img&gt; <mark>@atlas<\/mark> @atlas2/);
  assert.match(html, /sample\.txt\.bin/);
  assert.match(html, />Painel</);
  assert.doesNotMatch(html, /<img|<a |@panel/);
});
