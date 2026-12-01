const test = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../src/db');
const { createServer } = require('../server');

test('public pages, static files and security headers', async (t) => {
  const server = createServer(openDb(':memory:'));
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  for (const path of ['/', '/legal', '/portal']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), /^text\/html/, path);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/, path);
    assert.equal(res.headers.get('x-frame-options'), 'DENY', path);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', path);
    assert.match(await res.text(), /class="demo-bar"/, `${path} keeps the demo notice`);
  }

  for (const path of ['/', '/legal', '/portal', '/css/base.css', '/css/site.css', '/css/portal.css', '/js/i18n.js', '/js/site.js', '/js/portal.js', '/favicon.svg']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.doesNotMatch(await res.text(), /b2latam|b2broker|b2prime/i, `${path} uses only the Trade4Ca$h name`);
  }

  for (const path of ['/missing', '/server.js', '/../data/app.db', '/index.txt'])
    assert.equal((await fetch(base + path)).status, 404, path);
  assert.equal((await fetch(base + '/', { method: 'POST' })).status, 404, 'POST to a page');
});
