import test from 'node:test';
import assert from 'node:assert/strict';
import { runShadow } from '../.build/src/shadow.js';

const account = { headers: () => ({}) };
const article = (i) => `https://www.industrialmachinerydigest.com/news/article-${i}`;
const doc = {
  window: {
    start: '2026-11-26T00:00:00Z',
    end: '2026-11-28T23:59:59Z',
    computed_at: '2026-11-28T23:59:59Z',
  },
  generated_at: '2026-11-28T23:59:59Z',
  items: [],
  sem_data: [],
  descartados: [],
  falhas: [],
  fontes_para_agente: [{ source_id: 'exa_sup_imd', motivo: 'gap' }],
};

function offlineFetch(calls, robotsBody = 'User-agent: *\nAllow: /\n') {
  return async (url, init = {}) => {
    const target = String(url);
    calls.push({ target, method: init.method ?? 'GET' });
    if (target.endsWith('/robots.txt')) return new Response(robotsBody);
    if (init.method === 'POST' && target === 'https://api.exa.ai/search')
      return Response.json({
        results: [1, 2, 3].map((i) => ({
          url: article(i),
          title: 'machining industry investment expands factory',
          publishedDate: '2026-11-27T12:00:00Z',
        })),
        costDollars: { total: 0.001 },
      });
    if (init.method === 'POST' && target === 'https://api.exa.ai/contents')
      return Response.json({
        results: [{ url: article(1), title: 'machining industry investment expands factory', text: 'sem data neste texto' }],
        costDollars: { total: 0.001 },
      });
    if (init.method === 'POST' && target === 'https://treg.to/call/firecrawl.web.scrape')
      return Response.json({ success: true, data: { markdown: 'Published: November 27, 2026', metadata: { url: article(1) } } });
    return new Response('<html><title>ok</title>ok</html>');
  };
}

test('camada sombra executa Exa antes de Treg e recusa a terceira chamada paga da fonte', async () => {
  const calls = [];
  const out = await runShadow(doc, { fetch: offlineFetch(calls), exa: account, treg: account });
  const paid = calls.filter((x) => x.method === 'POST').map((x) => new URL(x.target).hostname + new URL(x.target).pathname);
  assert.deepEqual(paid, ['api.exa.ai/search', 'api.exa.ai/contents']);
  assert.equal(out.meta.chamadas.ops_total, 2);
  assert.equal(out.meta.chamadas.treg, 0);
  assert.equal(out.sourceControls.exa_sup_imd.zeroRounds, 1);
});

test('bloqueio estrutural persistido não gera chamada paga nem preflight novo antes do TTL', async () => {
  const calls = [];
  const out = await runShadow(doc, {
    fetch: offlineFetch(calls),
    exa: account,
    treg: account,
    sourceControls: {
      exa_sup_imd: {
        blockedReason: 'robots_bloqueado',
        blockedUntilMs: Date.now() + 60_000,
        zeroRounds: 0,
        pausedUntilMs: 0,
      },
    },
  });
  assert.equal(out.meta.chamadas.ops_total, 0);
  assert.equal(calls.filter((x) => x.method === 'POST').length, 0);
  assert.equal(calls.length, 0);
  assert.equal(out.meta.fontes[0].resultado, 'robots_bloqueado');
});

test('bloqueio com TTL vencido é revalidado só por acesso direto antes de qualquer provedor', async () => {
  const calls = [];
  const now = Date.now();
  const out = await runShadow(doc, {
    fetch: offlineFetch(calls, 'User-agent: *\nDisallow: /\n'),
    exa: account,
    treg: account,
    sourceControls: {
      exa_sup_imd: {
        blockedReason: 'robots_indisponivel',
        blockedUntilMs: now - 1,
        zeroRounds: 0,
        pausedUntilMs: 0,
      },
    },
  });
  assert.equal(out.meta.chamadas.ops_total, 0);
  assert.equal(calls.filter((x) => x.method === 'POST').length, 0);
  assert.equal(calls.some((x) => x.target.endsWith('/robots.txt')), true);
  assert.equal(out.meta.fontes[0].resultado, 'robots_bloqueado');
  assert.equal(out.sourceControls.exa_sup_imd.blockedReason, 'robots_bloqueado');
  assert.equal(out.sourceControls.exa_sup_imd.blockedUntilMs > now, true);
});
