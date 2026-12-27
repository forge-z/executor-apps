import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test, { beforeEach } from 'node:test';
import { createAppHandler, hostContext } from 'apps/host';
import app from '../build/index.js';
import {
  FETCH_TIMEOUT_MS,
  MAX_ELEMENTS,
  MAX_HTML_BYTES,
  MAX_PAGES_PER_SESSION,
  MAX_REDIRECTS,
  MAX_STORED_HTML_BYTES,
  SESSION_TTL_MS,
} from '../build/src/limits.js';

const migrations = new URL('../migrations/', import.meta.url);
const files = readdirSync(migrations).filter(name => name.endsWith('.sql')).sort().map(name => ({
  path: 'migrations/' + name,
  content: readFileSync(new URL(name, migrations), 'utf8'),
}));
const htmlType = { 'content-type': 'text/html; charset=utf-8' };

let requests;
let respond;
beforeEach(t => {
  requests = [];
  respond = () => { throw new Error('Unexpected synthetic fetch'); };
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const request = {
      url: String(url),
      method: init.method ?? 'GET',
      redirect: init.redirect,
      headers: new Headers(init.headers),
      body: init.body === undefined ? undefined : await new Response(init.body).text(),
      signal: init.signal,
    };
    requests.push(request);
    return respond(request);
  });
});

async function host(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let transactionDepth = 0;
  const storage = {
    sql: {
      exec(sql, ...bindings) {
        const empty = { columnNames: [], rowsRead: 0, rowsWritten: 0, toArray: () => [] };
        if (sql.trim().includes(';') && !bindings.length) {
          db.exec(sql);
          return empty;
        }
        const statement = db.prepare(sql);
        const columnNames = statement.columns().map(column => column.name);
        if (!columnNames.length) {
          return { ...empty, rowsWritten: Number(statement.run(...bindings).changes) };
        }
        const rows = statement.all(...bindings).map(row => ({ ...row }));
        return { ...empty, columnNames, rowsRead: rows.length, toArray: () => rows };
      },
    },
    transactionSync(work) {
      const savepoint = 'fixture_' + transactionDepth++;
      db.exec('SAVEPOINT ' + savepoint);
      try {
        const result = work();
        db.exec('RELEASE ' + savepoint);
        return result;
      } catch (error) {
        db.exec('ROLLBACK TO ' + savepoint + '; RELEASE ' + savepoint);
        throw error;
      } finally {
        transactionDepth--;
      }
    },
  };
  const handle = createAppHandler(app);
  async function request(payload, approval) {
    const response = await handle(new Request('https://executor.local/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }), { ...hostContext({ app: {}, user: {} }, approval), storage, files });
    return { status: response.status, body: await response.json() };
  }
  async function success(payload, approval) {
    const result = await request(payload, approval);
    assert.equal(result.status, 200, JSON.stringify(result.body.error ?? result.body));
    return result.body.value;
  }
  const requirementsReply = await request({ operation: 'requirements' });
  assert.equal(requirementsReply.status, 200);
  await success({ operation: 'migrate' });
  const call = (tool, kind, input, approval) => success({ operation: 'call', tool, kind, input }, approval);
  return {
    db,
    request,
    success,
    requirements: requirementsReply.body.value,
    open: input => call('open', 'mutation', input),
    snapshot: input => call('snapshot', 'query', input),
    click: input => call('click', 'mutation', input),
    fill: input => call('fill', 'mutation', input),
    submit: (input, approval = { tool: 'submit', input }) => call('submit', 'mutation', input, approval),
    back: input => call('back', 'mutation', input),
    read: input => call('read', 'query', input),
    listSessions: () => call('sessions.list', 'query', {}),
    closeSession: input => call('sessions.close', 'mutation', input),
    probe: input => call('runtime.probe', 'query', input),
  };
}

function page(title, body, head = '') {
  return `<!doctype html><html><head><title>${title}</title>${head}</head><body>${body}</body></html>`;
}

function html(html, headers = {}) {
  return new Response(html, { status: 200, headers: { ...htmlType, ...headers } });
}

function find(snapshot, name) {
  const element = snapshot.elements.find(row => row.name === name);
  assert.ok(element, `missing element ${name} in ${JSON.stringify(snapshot.elements)}`);
  return element;
}

const navigationPage = page('Start', `
  <nav><a href="/menu">Menu</a></nav>
  <main>
    <h1>Start page</h1>
    <p>Readable introduction.</p>
    <a href="next">Next page</a>
    <form action="/search" method="get">
      <input type="hidden" name="token" value="abc">
      <label>Search <input type="text" name="q" value=""></label>
      <button type="submit" name="go" value="yes">Go</button>
    </form>
  </main>`);

test('exported limits match the required browser budgets', () => {
  assert.equal(MAX_REDIRECTS, 5);
  assert.equal(MAX_HTML_BYTES, 2 * 1024 * 1024);
  assert.equal(FETCH_TIMEOUT_MS, 15_000);
  assert.equal(MAX_PAGES_PER_SESSION, 20);
  assert.equal(SESSION_TTL_MS, 30 * 60 * 1000);
  assert.equal(MAX_STORED_HTML_BYTES, 512 * 1024);
  assert.equal(MAX_ELEMENTS, 200);
});


test('the catalog exposes exactly the required tool names and query/mutation kinds', async t => {
  const h = await host(t);
  const catalog = await h.success({ operation: 'inspect', detail: 'summary' });
  const tools = catalog.tools.map(tool => [tool.name, tool.readOnly]).sort(([a], [b]) => a < b ? -1 : 1);
  assert.deepEqual(tools, [
    ['back', false],
    ['click', false],
    ['fill', false],
    ['open', false],
    ['read', true],
    ['runtime.probe', true],
    ['sessions.close', false],
    ['sessions.list', true],
    ['snapshot', true],
    ['submit', false],
  ]);
});

test('open stores a bounded page and snapshot returns refs and capabilities', async t => {
  const h = await host(t);
  assert.deepEqual(h.requirements.accounts, { app: {}, user: {} });
  assert.equal(h.requirements.sql, true);
  respond = () => html(navigationPage);
  const opened = await h.open({ url: 'https://example.test/start' });
  assert.equal(opened.status, 'ok');
  assert.ok(opened.sessionId);
  assert.ok(opened.tabId);
  assert.equal(opened.url, 'https://example.test/start');
  assert.equal(opened.title, 'Start');
  assert.equal(opened.revision, 1);
  assert.equal(opened.elementCount > 0, true);

  const snapshot = await h.snapshot({ sessionId: opened.sessionId });
  assert.equal(snapshot.status, 'ok');
  assert.equal(snapshot.revision, 1);
  assert.deepEqual(snapshot.capabilities, { javascript: false, visualRendering: false });
  const next = find(snapshot, 'Next page');
  assert.equal(next.role, 'link');
  assert.equal(next.href, 'https://example.test/next');
  assert.match(next.ref, /^e/);
  assert.notEqual(next.ref, find(snapshot, 'Search').ref);
  const stored = h.db.prepare('SELECT html, length(html) AS bytes FROM pages').get();
  assert.equal(stored.html, navigationPage);
  assert.ok(stored.bytes <= MAX_STORED_HTML_BYTES);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].redirect, 'manual');
});

test('relative links resolve against the final URL and against a valid base href', async t => {
  const h = await host(t);
  const based = page('Based', '<a href="child">Base child</a>', '<base href="https://example.test/base/deep/">');
  const routes = new Map(Object.entries({
    'https://example.test/root/start': html(page('Plain', '<a href="next">Plain next</a>')),
    'https://example.test/root/next': html(page('Plain next', 'done')),
    'https://example.test/based/start': html(based),
    'https://example.test/base/deep/child': html(page('Base child', 'done')),
  }));
  respond = request => routes.get(request.url) ?? new Response('missing', { status: 404 });

  const plainOpen = await h.open({ url: 'https://example.test/root/start' });
  const plainSnap = await h.snapshot({ sessionId: plainOpen.sessionId });
  const plainClick = await h.click({
    sessionId: plainOpen.sessionId,
    revision: plainSnap.revision,
    ref: find(plainSnap, 'Plain next').ref,
  });
  assert.equal(plainClick.status, 'ok');
  assert.equal(plainClick.snapshot.url, 'https://example.test/root/next');

  const baseOpen = await h.open({ url: 'https://example.test/based/start' });
  const baseSnap = await h.snapshot({ sessionId: baseOpen.sessionId });
  assert.equal(find(baseSnap, 'Base child').href, 'https://example.test/base/deep/child');
  const baseClick = await h.click({
    sessionId: baseOpen.sessionId,
    revision: baseSnap.revision,
    ref: find(baseSnap, 'Base child').ref,
  });
  assert.equal(baseClick.snapshot.url, 'https://example.test/base/deep/child');
});


test('a relative link after a redirect resolves against the final URL, not the requested URL', async t => {
  const h = await host(t);
  const routes = new Map(Object.entries({
    'https://example.test/final/dir/page': html(page('Redirected final', '<a href="next">Final next</a>')),
    'https://example.test/final/dir/next': html(page('Final next', 'done')),
  }));
  respond = request => request.url === 'https://example.test/jump'
    ? new Response(null, { status: 302, headers: { location: '/final/dir/page' } })
    : routes.get(request.url) ?? new Response('missing', { status: 404 });
  const opened = await h.open({ url: 'https://example.test/jump' });
  assert.equal(opened.url, 'https://example.test/final/dir/page');
  const snap = await h.snapshot({ sessionId: opened.sessionId });
  const clicked = await h.click({ sessionId: opened.sessionId, revision: snap.revision, ref: find(snap, 'Final next').ref });
  assert.equal(clicked.status, 'ok');
  assert.equal(clicked.snapshot.url, 'https://example.test/final/dir/next');
  assert.deepEqual(requests.map(request => request.url), [
    'https://example.test/jump',
    'https://example.test/final/dir/page',
    'https://example.test/final/dir/next',
  ]);
});

test('click navigates, increments revision, and invalidates a reference from the old revision', async t => {
  const h = await host(t);
  const routes = new Map(Object.entries({
    'https://example.test/start': html(navigationPage),
    'https://example.test/next': html(page('Next', '<h1>Next</h1><a href="/start">Start again</a>')),
  }));
  respond = request => routes.get(request.url) ?? new Response('missing', { status: 404 });
  const opened = await h.open({ url: 'https://example.test/start' });
  const before = await h.snapshot({ sessionId: opened.sessionId });
  const oldRef = find(before, 'Next page').ref;
  const clicked = await h.click({ sessionId: opened.sessionId, revision: before.revision, ref: oldRef });
  assert.equal(clicked.status, 'ok');
  assert.equal(clicked.snapshot.revision, 2);
  assert.equal(clicked.snapshot.title, 'Next');
  const stale = await h.click({ sessionId: opened.sessionId, revision: before.revision, ref: oldRef });
  assert.equal(stale.status, 'stale_reference');
  assert.equal(requests.length, 2);
});

test('back returns to a POST result source from storage without resending the POST', async t => {
  const h = await host(t);
  const formPage = page('Post form', `
    <form action="/submit" method="post">
      <label>Name <input name="name" value="Ada"></label>
      <button type="submit" name="send" value="1">Send</button>
    </form>`);
  const routes = new Map(Object.entries({
    'https://example.test/form': html(formPage),
    'https://example.test/submit': html(page('Posted', '<h1>Posted</h1>')),
  }));
  respond = request => routes.get(request.url) ?? new Response('missing', { status: 404 });
  const opened = await h.open({ url: 'https://example.test/form' });
  const snap = await h.snapshot({ sessionId: opened.sessionId });
  const input = { sessionId: opened.sessionId, revision: snap.revision, ref: find(snap, 'Send').ref };
  const submitted = await h.submit(input);
  assert.equal(submitted.status, 'ok');
  assert.deepEqual(requests.map(request => request.method), ['GET', 'POST']);
  const back = await h.back({ sessionId: opened.sessionId });
  assert.equal(back.status, 'ok');
  assert.equal(back.snapshot.url, 'https://example.test/form');
  assert.equal(back.snapshot.title, 'Post form');
  const [session] = (await h.listSessions()).sessions;
  assert.equal(session.currentUrl, back.snapshot.url);
  assert.equal(session.revision, back.snapshot.revision);
  assert.equal(session.pageCount, 2);
  assert.equal(requests.length, 2);
});

test('fill changes form state and refuses readonly or disabled controls', async t => {
  const h = await host(t);
  respond = () => html(page('Editable', `
    <form action="/x" method="get">
      <label>Name <input name="name" value="old"></label>
      <label>Locked <input name="locked" value="fixed" readonly></label>
      <label>Off <input name="off" value="fixed" disabled></label>
      <label>Notes <textarea name="notes">before</textarea></label>
    </form>`));
  const opened = await h.open({ url: 'https://example.test/edit' });
  const snap = await h.snapshot({ sessionId: opened.sessionId });
  const name = find(snap, 'Name');
  const filled = await h.fill({ sessionId: opened.sessionId, revision: snap.revision, ref: name.ref, value: 'new value' });
  assert.equal(filled.status, 'ok');
  assert.deepEqual(filled.state.find(row => row.ref === name.ref), {
    ref: name.ref, controlId: name.controlId, role: name.role, name: 'Name', value: 'new value',
  });
  const notes = await h.fill({
    sessionId: opened.sessionId, revision: snap.revision, ref: find(snap, 'Notes').ref, value: 'after',
  });
  assert.equal(notes.status, 'ok');
  for (const label of ['Locked', 'Off']) {
    const denied = await h.fill({
      sessionId: opened.sessionId, revision: snap.revision, ref: find(snap, label).ref, value: 'changed',
    });
    assert.equal(denied.status, 'unsupported_action');
  }
  const persisted = h.db.prepare('SELECT value FROM form_state WHERE control_id = ?').get(name.controlId);
  assert.equal(persisted.value, 'new value');
});

test('submit builds urlencoded GET and POST bodies, keeps hidden and repeated fields, and requires approval', async t => {
  const h = await host(t);
  const form = method => page(method.toUpperCase() + ' form', `
    <form action="/${method}" method="${method}">
      <input type="hidden" name="token" value="abc">
      <label>Query <input name="q" value=""></label>
      <input type="checkbox" name="filter" value="a" checked aria-label="filter a">
      <input type="checkbox" name="filter" value="b" aria-label="filter b">
      <select name="mode" aria-label="Mode"><option value="x" selected>X</option><option value="y">Y</option></select>
      <button type="submit" name="go" value="yes">Go ${method}</button>
    </form>`);
  const routes = new Map();
  routes.set('https://example.test/get-form', html(form('get')));
  routes.set('https://example.test/post-form', html(form('post')));
  respond = request => {
    if (routes.has(request.url)) return routes.get(request.url);
    if (request.url.startsWith('https://example.test/get?') || request.url === 'https://example.test/post') {
      return html(page('Result', '<h1>Result</h1>'));
    }
    return new Response('missing', { status: 404 });
  };

  const getOpen = await h.open({ url: 'https://example.test/get-form' });
  const getSnap = await h.snapshot({ sessionId: getOpen.sessionId });
  const query = find(getSnap, 'Query');
  await h.fill({ sessionId: getOpen.sessionId, revision: getSnap.revision, ref: query.ref, value: 'hello world' });
  await h.fill({ sessionId: getOpen.sessionId, revision: getSnap.revision, ref: find(getSnap, 'filter b').ref, value: 'on' });
  const getInput = { sessionId: getOpen.sessionId, revision: getSnap.revision, ref: find(getSnap, 'Go get').ref };
  const unauthorized = await h.request({ operation: 'call', tool: 'submit', kind: 'mutation', input: getInput });
  assert.equal(unauthorized.status, 409);
  assert.equal(unauthorized.body.error._tag, 'HostToolApprovalRequired');
  const getDone = await h.submit(getInput);
  assert.equal(getDone.status, 'ok');
  const getRequest = requests.at(-1);
  assert.equal(getRequest.method, 'GET');
  assert.equal(getRequest.url, 'https://example.test/get?token=abc&q=hello+world&filter=a&filter=b&mode=x&go=yes');
  assert.equal(getRequest.body, undefined);

  const postOpen = await h.open({ url: 'https://example.test/post-form' });
  const postSnap = await h.snapshot({ sessionId: postOpen.sessionId });
  await h.fill({ sessionId: postOpen.sessionId, revision: postSnap.revision, ref: find(postSnap, 'filter b').ref, value: 'on' });
  const postInput = { sessionId: postOpen.sessionId, revision: postSnap.revision, ref: find(postSnap, 'Go post').ref };
  const postDone = await h.submit(postInput);
  assert.equal(postDone.status, 'ok');
  const postRequest = requests.at(-1);
  assert.equal(postRequest.method, 'POST');
  assert.equal(postRequest.url, 'https://example.test/post');
  assert.equal(postRequest.headers.get('content-type'), 'application/x-www-form-urlencoded');
  assert.equal(postRequest.body, 'token=abc&q=&filter=a&filter=b&mode=x&go=yes');
});


test('a form ref submits without a submitter value and multipart is explicitly unsupported', async t => {
  const h = await host(t);
  respond = request => {
    if (request.url === 'https://example.test/forms') {
      return html(page('Forms', `
        <form action="/plain" method="post" aria-label="Plain form">
          <input type="hidden" name="token" value="abc">
        </form>
        <form action="/upload" method="post" enctype="multipart/form-data" aria-label="Upload form">
          <button type="submit" name="send" value="1">Upload</button>
        </form>`));
    }
    if (request.url === 'https://example.test/plain') return html(page('Plain result', 'done'));
    return new Response('missing', { status: 404 });
  };
  const opened = await h.open({ url: 'https://example.test/forms' });
  const snap = await h.snapshot({ sessionId: opened.sessionId });
  const multipart = await h.submit({
    sessionId: opened.sessionId,
    revision: snap.revision,
    ref: find(snap, 'Upload').ref,
  });
  assert.equal(multipart.status, 'unsupported_action');
  assert.equal(multipart.detail, 'multipart_forms_are_not_supported');
  assert.equal(requests.length, 1);

  const plainForm = snap.elements.find(element => element.role === 'form' && element.name === 'Plain form');
  assert.ok(plainForm);
  const submitted = await h.submit({ sessionId: opened.sessionId, revision: snap.revision, ref: plainForm.ref });
  assert.equal(submitted.status, 'ok');
  assert.equal(requests.at(-1).method, 'POST');
  assert.equal(requests.at(-1).body, 'token=abc');
  assert.equal(requests.length, 2);
});

test('read extracts article without navigation, normalized text, and simple Markdown', async t => {
  const h = await host(t);
  respond = () => html(page('Reading', `
    <nav>This menu must not lead the article</nav>
    <main>
      <h1>Long title</h1>
      <p>First paragraph with <a href="/a">a link</a>.</p>
      <h2>Details</h2>
      <ul><li>One</li><li>Two</li></ul>
      <blockquote>Quoted text</blockquote>
      <pre>pre  formatted</pre>
    </main>`));
  const opened = await h.open({ url: 'https://example.test/read' });
  const article = await h.read({ sessionId: opened.sessionId, mode: 'article' });
  assert.equal(article.status, 'ok');
  assert.match(article.content, /Long title/);
  assert.doesNotMatch(article.content, /menu must not lead/);
  const text = await h.read({ sessionId: opened.sessionId, mode: 'text' });
  assert.match(text.content, /This menu must not lead the article/);
  assert.match(text.content, /First paragraph with a link/);
  const markdown = await h.read({ sessionId: opened.sessionId, mode: 'markdown' });
  assert.match(markdown.content, /# Long title/);
  assert.match(markdown.content, /\[a link\]\(https:\/\/example\.test\/a\)/);
  assert.match(markdown.content, /- One/);
  assert.match(markdown.content, /> Quoted text/);
  assert.match(markdown.content, /```\npre  formatted\n```/);
});


test('snapshot pages elements with cursor when they exceed the element cap', async t => {
  const h = await host(t);
  const links = Array.from({ length: MAX_ELEMENTS + 5 }, (_, i) => `<a href="/${i}">Link ${i}</a>`).join('');
  respond = () => html(page('Many', links));
  const opened = await h.open({ url: 'https://example.test/many' });
  const first = await h.snapshot({ sessionId: opened.sessionId });
  assert.equal(first.elements.length, MAX_ELEMENTS);
  assert.equal(first.truncated, true);
  assert.equal(first.nextCursor, String(MAX_ELEMENTS));
  const second = await h.snapshot({ sessionId: opened.sessionId, cursor: first.nextCursor });
  assert.equal(second.elements.length, 5);
  assert.equal(second.truncated, false);
  assert.equal(second.nextCursor, null);
});

test('the per-session page cap refuses another navigation before fetching it', async t => {
  const h = await host(t);
  respond = request => {
    const n = Number(request.url.split('/').at(-1));
    return html(page('Page ' + n, `<a href="/p${n + 1}">Next page</a>`));
  };
  const opened = await h.open({ url: 'https://example.test/p0' });
  let snap = await h.snapshot({ sessionId: opened.sessionId });
  for (let count = 1; count < MAX_PAGES_PER_SESSION; count++) {
    const clicked = await h.click({ sessionId: opened.sessionId, revision: snap.revision, ref: find(snap, 'Next page').ref });
    assert.equal(clicked.status, 'ok', String(count));
    snap = clicked.snapshot;
  }
  const before = requests.length;
  const refused = await h.click({ sessionId: opened.sessionId, revision: snap.revision, ref: find(snap, 'Next page').ref });
  assert.equal(refused.status, 'too_large');
  assert.equal(refused.detail, 'session_page_limit_reached');
  assert.equal(requests.length, before);
});

test('stored HTML is capped in bytes while an oversized document is refused entirely', async t => {
  const h = await host(t);
  const padding = 'x'.repeat(MAX_STORED_HTML_BYTES + 1024);
  respond = () => html(page('Large but accepted', `<p>${padding}</p>`));
  const opened = await h.open({ url: 'https://example.test/stored-large' });
  assert.equal(opened.status, 'ok');
  const row = h.db.prepare('SELECT html FROM pages').get();
  assert.ok(new TextEncoder().encode(row.html).byteLength <= MAX_STORED_HTML_BYTES);
});

test('stored HTML drops a partial UTF-8 character at the byte limit', async t => {
  const h = await host(t);
  const prefix = '<html><head><title>Test</title></head><body>'.padEnd(MAX_STORED_HTML_BYTES - 1, 'x');
  respond = () => html(prefix + '🌐</body></html>');
  assert.equal((await h.open({ url: 'https://example.test/boundary' })).status, 'ok');
  const row = h.db.prepare('SELECT html FROM pages').get();
  assert.equal(Buffer.byteLength(row.html), MAX_STORED_HTML_BYTES - 1);
  assert.ok(row.html === prefix);
});

test('a stalled fetch fails as timeout instead of success', async t => {
  const h = await host(t);
  const realTimeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', () => realTimeout(1));
  respond = request => new Promise((resolve, reject) => {
    request.signal.addEventListener('abort', () => reject(new Error('synthetic abort')), { once: true });
  });
  const result = await h.open({ url: 'https://example.test/stalled' });
  assert.equal(result.status, 'timeout');
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM pages').get().n, 0);
});

test('literal loopback, private, link-local, metadata, and IPv6 loopback destinations are blocked before fetch', async t => {
  const h = await host(t);
  for (const url of [
    'http://localhost/',
    'http://localhost./',
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://127.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://10.0.0.1/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fe80::1]/',
    'http://[64:ff9b::7f00:1]/',
  ]) {
    const result = await h.open({ url });
    assert.equal(result.status, 'blocked_destination', url);
  }
  assert.equal(requests.length, 0);
});


test('a public IPv6 literal is not confused with a single-label internal hostname', async t => {
  const h = await host(t);
  respond = () => html(page('IPv6', 'public'));
  const opened = await h.open({ url: 'http://[2001:4860:4860::8888]/' });
  assert.equal(opened.status, 'ok');
  assert.equal(requests.length, 1);
});


test('a redirect to a blocked literal destination is refused before the second request', async t => {
  const h = await host(t);
  respond = () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/internal' } });
  const result = await h.open({ url: 'https://example.test/start' });
  assert.equal(result.status, 'blocked_destination');
  assert.equal(requests.length, 1);
});

test('redirects are manually checked and stop above the redirect limit', async t => {
  const h = await host(t);
  respond = request => {
    const match = /^https:\/\/example\.test\/r(\d+)$/.exec(request.url);
    const step = Number(match?.[1] ?? 0);
    return new Response(null, { status: 302, headers: { location: `/r${step + 1}` } });
  };
  const result = await h.open({ url: 'https://example.test/r0' });
  assert.equal(result.status, 'too_many_redirects');
  assert.equal(requests.length, MAX_REDIRECTS + 1);
});

test('a body above the HTML cap is aborted and reported as too_large', async t => {
  const h = await host(t);
  let pulls = 0;
  respond = () => new Response(new ReadableStream({
    pull(controller) {
      pulls++;
      controller.enqueue(new Uint8Array(1024 * 1024));
    },
  }), { headers: htmlType });
  const result = await h.open({ url: 'https://example.test/large' });
  assert.equal(result.status, 'too_large');
  assert.ok(pulls <= Math.ceil(MAX_HTML_BYTES / (1024 * 1024)) + 2, String(pulls));
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM pages').get().n, 0);
});


test('meta refresh is parsed as inert markup and never followed', async t => {
  const h = await host(t);
  respond = () => html(page('No refresh', '<p>Still here</p>', '<meta http-equiv="refresh" content="0;url=https://example.test/elsewhere">'));
  const opened = await h.open({ url: 'https://example.test/no-refresh' });
  assert.equal(opened.status, 'ok');
  assert.equal(opened.url, 'https://example.test/no-refresh');
  assert.equal(requests.length, 1);
});

test('a JavaScript-only button or link returns javascript_required and is never a success', async t => {
  const h = await host(t);
  respond = () => html(page('Scripted', `
    <button type="button" onclick="save()">Client only</button>
    <a href="javascript:save()">Script link</a>`));
  const opened = await h.open({ url: 'https://example.test/scripted' });
  const snap = await h.snapshot({ sessionId: opened.sessionId });
  const buttonInput = { sessionId: opened.sessionId, revision: snap.revision, ref: find(snap, 'Client only').ref };
  assert.equal((await h.submit(buttonInput)).status, 'javascript_required');
  const clicked = await h.click({ sessionId: opened.sessionId, revision: snap.revision, ref: find(snap, 'Script link').ref });
  assert.equal(clicked.status, 'javascript_required');
  assert.equal(requests.length, 1);
});

test('an expired session is invalid and supplying its id does not create another session', async t => {
  const h = await host(t);
  respond = () => html(navigationPage);
  const opened = await h.open({ url: 'https://example.test/start' });
  h.db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(Date.now() - 1, opened.sessionId);
  assert.equal((await h.snapshot({ sessionId: opened.sessionId })).status, 'invalid_session');
  const again = await h.open({ url: 'https://example.test/start', sessionId: opened.sessionId });
  assert.equal(again.status, 'invalid_session');
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM sessions').get().n, 1);
  assert.equal(requests.length, 1);
});

test('sessions.list and sessions.close expose and close active browser sessions', async t => {
  const h = await host(t);
  respond = () => html(navigationPage);
  const opened = await h.open({ url: 'https://example.test/start' });
  const listed = await h.listSessions();
  assert.equal(listed.status, 'ok');
  assert.deepEqual(listed.sessions.map(row => row.id), [opened.sessionId]);
  assert.equal(listed.sessions[0].currentUrl, 'https://example.test/start');
  assert.equal((await h.closeSession({ sessionId: opened.sessionId })).status, 'closed');
  assert.equal((await h.snapshot({ sessionId: opened.sessionId })).status, 'invalid_session');
});

test('runtime.probe reports fetch capabilities and metadata without exposing cookie values', async t => {
  const h = await host(t);
  respond = () => new Response('abc', {
    status: 201,
    headers: [
      ['content-type', 'text/plain'],
      ['x-test', 'yes'],
      ['set-cookie', 'secret=one; HttpOnly'],
      ['set-cookie', 'other=two; HttpOnly'],
    ],
  });
  const probe = await h.probe({ url: 'https://example.test/probe' });
  assert.equal(probe.outcome, 'ok');
  assert.equal(probe.status, 201);
  assert.equal(probe.redirected, false);
  assert.equal(typeof probe.hasGetSetCookie, 'boolean');
  assert.equal(probe.setCookieCount, 2);
  assert.ok(probe.headerNames.includes('content-type'));
  assert.equal(probe.bytes, 3);
  assert.equal(typeof probe.elapsedMs, 'number');
  assert.doesNotMatch(JSON.stringify(probe), /secret=one|other=two/);
  const empty = await h.probe({});
  assert.equal(empty.outcome, 'ok');
  assert.equal(empty.performed, false);
  assert.equal(requests.length, 1);
});

test('an error status is refused as http_error instead of being stored as a page', async t => {
  const h = await host(t);
  respond = () => new Response('limited', { status: 429, headers: htmlType });
  const opened = await h.open({ url: 'https://example.test/limited' });
  assert.equal(opened.status, 'http_error');
  assert.equal(opened.detail, 'http_429');
  assert.equal(opened.sessionId, undefined);
  const listed = await h.listSessions();
  assert.deepEqual(listed.sessions, []);

  respond = () => new Response('missing', { status: 404, headers: htmlType });
  const missing = await h.open({ url: 'https://example.test/missing' });
  assert.equal(missing.status, 'http_error');
  assert.equal(missing.detail, 'http_404');
});

test('a successful open reports the http status it read', async t => {
  const h = await host(t);
  respond = () => html(navigationPage);
  const opened = await h.open({ url: 'https://example.test/start' });
  assert.equal(opened.status, 'ok');
  assert.equal(opened.httpStatus, 200);
});

test('runtime.probe still diagnoses an error status instead of failing on it', async t => {
  const h = await host(t);
  respond = () => new Response('limited', { status: 429, headers: { ...htmlType, 'set-cookie': 'probe=1' } });
  const probe = await h.probe({ url: 'https://example.test/limited' });
  assert.equal(probe.outcome, 'ok');
  assert.equal(probe.status, 429);
  assert.equal(probe.setCookieCount, 1);
});

test('clicking a link that answers 500 keeps the revision and reports http_error', async t => {
  const h = await host(t);
  respond = () => html(navigationPage);
  const opened = await h.open({ url: 'https://example.test/start' });
  const snapshot = await h.snapshot({ sessionId: opened.sessionId });
  const next = find(snapshot, 'Next page');
  respond = () => new Response('boom', { status: 500, headers: htmlType });
  const clicked = await h.click({ sessionId: opened.sessionId, revision: snapshot.revision, ref: next.ref });
  assert.equal(clicked.status, 'http_error');
  assert.equal(clicked.detail, 'http_500');
  const after = await h.snapshot({ sessionId: opened.sessionId });
  assert.equal(after.revision, snapshot.revision);
  assert.equal(after.url, 'https://example.test/start');
});

test('snapshot labels the landmark region and keeps skipping hidden controls', async t => {
  const h = await host(t);
  const landmarks = page('Landmarks', [
    '<nav><a href="/menu">Menu link</a></nav>',
    '<main><h1>Body</h1><a href="/inside">Inside link</a><input type="hidden" name="t" value="1">',
    '<div hidden><a href="/ghost">Ghost</a></div>',
    '<span aria-hidden="true"><a href="/ghost2">Ghost two</a></span></main>',
    '<footer><a href="/legal">Legal</a></footer>',
  ].join(''));
  respond = () => html(landmarks);
  const opened = await h.open({ url: 'https://example.test/landmarks' });
  const snapshot = await h.snapshot({ sessionId: opened.sessionId });
  assert.equal(find(snapshot, 'Menu link').region, 'nav');
  assert.equal(find(snapshot, 'Inside link').region, 'main');
  assert.equal(find(snapshot, 'Legal').region, 'footer');
  const names = snapshot.elements.map(row => row.name);
  assert.equal(names.includes('Ghost'), false);
  assert.equal(names.includes('Ghost two'), false);
});
