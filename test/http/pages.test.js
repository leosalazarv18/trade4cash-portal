// Static pages, files and their security headers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, rawGet } = require('../helpers');

const PAGES = ['/', '/legal', '/portal'];
const FILES = {
  '/css/base.css': 'text/css', '/css/site.css': 'text/css', '/css/portal.css': 'text/css',
  '/js/i18n.js': 'text/javascript', '/js/site.js': 'text/javascript', '/js/portal.js': 'text/javascript',
  '/favicon.svg': 'image/svg+xml', '/index.html': 'text/html; charset=utf-8',
};
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
  'x-robots-tag': 'noindex, nofollow',
};

test('the three pages are HTML and keep the demo notice', async (t) => {
  const { client } = await startServer(t);
  for (const p of PAGES) {
    const res = await client().raw(p);
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8', p);
    assert.match(res.text, /class="demo-bar"/, `${p} keeps the demo notice`);
  }
});

test('every response carries the security headers: pages, files, API and errors', async (t) => {
  const { client } = await startServer(t);
  for (const p of [...PAGES, '/css/base.css', '/missing', '/api/health', '/api/me', '/api/nope']) {
    const res = await client().raw(p);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers.get(name), value, `${p} ${name}`);
  }
});

test('the content security policy allows no outside sources', async (t) => {
  const { client } = await startServer(t);
  const csp = (await client().raw('/')).headers.get('content-security-policy');
  assert.doesNotMatch(csp, /https?:|unsafe-inline|unsafe-eval|\*/);
});

test('files are served with their content type', async (t) => {
  const { client } = await startServer(t);
  for (const [p, type] of Object.entries(FILES)) {
    const res = await client().raw(p);
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.get('content-type'), type, p);
  }
});

test('the site uses only the Trade4Ca$h name', async (t) => {
  const { client } = await startServer(t);
  for (const p of [...PAGES, ...Object.keys(FILES)]) assert.doesNotMatch((await client().raw(p)).text, /b2latam|b2broker|b2prime/i, p);
});

test('no page asks for card, bank or identity details', async (t) => {
  const { client } = await startServer(t);
  for (const p of [...PAGES, '/js/portal.js']) {
    const text = (await client().raw(p)).text;
    assert.doesNotMatch(text, /name="(card|cvv|iban|account_?number|passport|ssn|dob|birth|document)/i, p);
  }
});

test('API responses are never cached; pages may be', async (t) => {
  const { client } = await startServer(t);
  assert.equal((await client().raw('/api/health')).headers.get('cache-control'), 'no-store');
  assert.equal((await client().raw('/')).headers.get('cache-control'), null);
});

test('missing files, other extensions and paths outside public/ are 404', async (t) => {
  const { client, port } = await startServer(t);
  for (const p of ['/missing', '/server.js', '/index.txt', '/css', '/css/']) assert.equal((await client().raw(p)).status, 404, p);
  for (const p of ['/../server.js', '/..%2fserver.js', '/%2e%2e/server.js', '/../data/trade4cash.db', '/css/../../server.js']) {
    assert.equal((await rawGet(port, p)).status, 404, p);
  }
});

test('only GET reads pages', async (t) => {
  const { client } = await startServer(t);
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await client().raw('/', { method })).status, 404, method);
});
