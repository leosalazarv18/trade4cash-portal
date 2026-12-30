// The error table, 404 and 405, the body limit, health, logs, malformed URLs, aborted requests and timeouts.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, openAccount, addTransaction, rawGet, rawSocket, errorOf, PASSWORD } = require('../helpers');
const { MESSAGES } = require('../../src/errors');

const post = (c, p, body) => c(p, body);
const verifiedWithAccount = (ctx, cents = 0) => {
  const ana = ctx.as({ kyc: 'verified' });
  ana.accountId = openAccount(ctx.db, ana.user.id);
  if (cents) addTransaction(ctx.db, ana.accountId, 'deposit', cents);
  return ana;
};

// Every error code: its status, and one way to make the API return it. Each row runs on its own server.
const ERROR_TABLE = {
  bad_request: [400, async ({ port }) => rawGet(port, 'http://[bad/api/health')], // always plain text: an unparsable URL has no known path, /api or not
  invalid_json: [400, ({ client }) => client().raw('/api/contact', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'trade4cash' }, body: '{oops' })],
  too_large: [413, ({ client }) => client().raw('/api/contact', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'trade4cash' }, body: JSON.stringify({ x: 'a'.repeat(20000) }) })],
  forbidden: [403, ({ as }) => as()('/api/admin/overview')],
  unauthorized: [401, ({ client }) => client()('/api/me')],
  not_found: [404, ({ client }) => client()('/api/nothing-here')],
  method_not_allowed: [405, ({ client }) => client()('/api/login')],
  invalid_input: [400, ({ client }) => post(client(), '/api/contact', {})],
  invalid_email: [400, ({ client }) => post(client(), '/api/contact', { name: 'Ana', email: 'not-an-email', message: 'hello there' })],
  weak_password: [400, ({ client }) => post(client(), '/api/register', { name: 'Ana', email: 'a@b.co', country: 'CL', password: 'short', acceptDemo: true })],
  must_accept: [400, ({ client }) => post(client(), '/api/register', { name: 'Ana', email: 'a@b.co', country: 'CL', password: PASSWORD })],
  email_taken: [409, async ({ client, as }) => post(client(), '/api/register', { name: 'Ana', email: as().user.email, country: 'CL', password: PASSWORD, acceptDemo: true })],
  bad_credentials: [401, ({ client }) => post(client(), '/api/login', { email: 'nobody@example.com', password: PASSWORD })],
  too_many_requests: [429, async ({ client }) => {
    for (let i = 0; i < 5; i++) await post(client(), '/api/contact', { name: 'Ana', email: 'a@b.co', message: 'hello there' });
    return post(client(), '/api/contact', { name: 'Ana', email: 'a@b.co', message: 'hello there' });
  }],
  kyc_locked: [409, ({ as }) => post(as({ kyc: 'pending' }), '/api/kyc', { confirm: true })],
  kyc_required: [403, ({ as }) => post(as(), '/api/transactions', { accountId: 1, kind: 'deposit', amount: '5' })],
  account_limit: [409, async ({ as, db }) => {
    const ana = as();
    for (let i = 0; i < 5; i++) openAccount(db, ana.user.id);
    return post(ana, '/api/accounts', { type: 'raw', platform: 'web', leverage: 30 });
  }],
  invalid_amount: [400, (ctx) => { const a = verifiedWithAccount(ctx); return post(a, '/api/transactions', { accountId: a.accountId, kind: 'deposit', amount: '0.5' }); }],
  insufficient_funds: [409, (ctx) => { const a = verifiedWithAccount(ctx); return post(a, '/api/transactions', { accountId: a.accountId, kind: 'withdrawal', amount: '5' }); }],
  wrong_password: [403, ({ as }) => post(as(), '/api/password', { current: 'not-my-password', next: 'another-password-2' })],
  already_processed: [409, ({ as }) => post(as({ role: 'admin' }), '/api/admin/transactions/9999', { status: 'approved' })],
  server_error: [500, ({ db, client }) => { db.close(); return client()('/api/health'); }],
};

describe('every row of the error table', () => {
  test('the table covers every code in src/errors.js', () => {
    assert.deepEqual(Object.keys(ERROR_TABLE).sort(), Object.keys(MESSAGES).sort());
  });

  for (const [code, [status, trigger]] of Object.entries(ERROR_TABLE)) {
    test(`${code} is ${status}`, async (t) => {
      const ctx = await startServer(t);
      const res = await trigger(ctx);
      assert.equal(res.status, status);
      if (code === 'bad_request') return assert.equal(res.body, MESSAGES.bad_request);
      assert.match(res.headers.get('content-type'), /^application\/json/);
      assert.deepEqual(res.data, errorOf(code));
    });
  }

  test('every code has English and Spanish text in the portal', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../public/js/portal.js'), 'utf8');
    const start = src.indexOf('const ERRORS = {');
    const block = src.slice(start, src.indexOf('};', start));
    for (const code of Object.keys(MESSAGES)) assert.match(block, new RegExp(`\\b${code}: \\['[^']+', '[^']+'\\]`), code);
  });
});

describe('404 and 405', () => {
  test('an unknown /api path is a JSON 404, with or without a trailing segment', async (t) => {
    const { client } = await startServer(t);
    for (const p of ['/api', '/api/', '/api/nope', '/api/admin/kyc/abc', '/api/me/extra']) {
      const res = await client()(p);
      assert.equal(res.status, 404, p);
      assert.deepEqual(res.data, errorOf('not_found'), p);
    }
  });

  test('a known path with the wrong method is 405 with Allow', async (t) => {
    const { client } = await startServer(t);
    for (const [p, method, allow] of [['/api/login', 'GET', 'POST'], ['/api/me', 'POST', 'GET'], ['/api/admin/overview', 'POST', 'GET'], ['/api/admin/kyc/7', 'GET', 'POST']]) {
      const res = method === 'GET' ? await client()(p) : await client()(p, {});
      assert.equal(res.status, 405, `${method} ${p}`);
      assert.equal(res.headers.get('allow'), allow);
      assert.deepEqual(res.data, errorOf('method_not_allowed'));
    }
  });

  test('405 comes before the session check', async (t) => {
    const { client } = await startServer(t);
    assert.equal((await client()('/api/admin/overview', {})).status, 405, 'signed out, still 405 not 401');
  });

  test('the CSRF check comes before 405 for non-GET methods', async (t) => {
    const { client } = await startServer(t);
    for (const method of ['DELETE', 'PUT', 'PATCH']) {
      const res = await client().raw('/api/me', { method });
      assert.equal(res.status, 403, method);
    }
  });

  test('pages answer 404 in plain text', async (t) => {
    const { client } = await startServer(t);
    const res = await client().raw('/nope.html');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /^text\/plain/);
    assert.equal(res.text, 'Not found');
  });
});

describe('the body limit', () => {
  const send = (c, bytes) => c.raw('/api/contact', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'trade4cash' },
    body: `{"name":"${'a'.repeat(bytes - 11)}"}`,
  });

  test('16384 bytes are read (and then validated)', async (t) => {
    const { client } = await startServer(t);
    const res = await send(client(), 16384);
    assert.deepEqual(res.data, errorOf('invalid_input'), 'reached validation, not 413');
  });

  test('16385 bytes are 413 too_large and the connection is closed', async (t) => {
    const { client } = await startServer(t);
    const res = await send(client(), 16385);
    assert.equal(res.status, 413);
    assert.equal(res.headers.get('connection'), 'close');
    assert.deepEqual(res.data, errorOf('too_large'));
  });

  test('the body must be a JSON object', async (t) => {
    const { client } = await startServer(t);
    for (const body of ['[1]', 'null', '"text"', '42', '{bad']) {
      const res = await client().raw('/api/contact', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'trade4cash' }, body });
      assert.deepEqual(res.data, errorOf('invalid_json'), body);
    }
  });

  test('an empty body counts as {}', async (t) => {
    const { client } = await startServer(t);
    const res = await client().raw('/api/logout', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'trade4cash' } });
    assert.equal(res.status, 200);
  });
});

describe('health', () => {
  test('GET /api/health is 200 { ok: true }, uncached, and not logged', async (t) => {
    const { client, logs } = await startServer(t);
    const res = await client()('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { ok: true });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(logs.length, 0);
  });

  test('with the database gone it is 500 server_error with no details, and one JSON log line', async (t) => {
    const { client, db, logs } = await startServer(t);
    db.close();
    const res = await client()('/api/health');
    assert.equal(res.status, 500);
    assert.deepEqual(res.data, errorOf('server_error'));
    assert.doesNotMatch(res.text, /database|stack|at /i);
    assert.equal(logs.length, 1);
    assert.deepEqual([logs[0].level, logs[0].msg, logs[0].status, logs[0].path], ['error', 'unhandled_error', 500, '/api/health']);
    assert.ok(logs[0].stack && logs[0].ip && typeof logs[0].ms === 'number');
  });
});

describe('request logs', () => {
  test('one JSON line per request with method, path without query, status, time and IP', async (t) => {
    const { client, logs } = await startServer(t);
    await client().raw('/legal?token=secret');
    assert.equal(logs.length, 1);
    const [entry] = logs;
    assert.deepEqual([entry.level, entry.msg, entry.method, entry.path, entry.status], ['info', 'request', 'GET', '/legal', 200]);
    assert.equal(typeof entry.ms, 'number');
    assert.equal(entry.ip, '127.0.0.1');
    assert.ok(!JSON.stringify(logs).includes('secret'));
  });

  test('4xx are info, 5xx are error', async (t) => {
    const { client, logs } = await startServer(t);
    await client()('/api/me');
    assert.deepEqual([logs[0].level, logs[0].status], ['info', 401]);
  });
});

describe('malformed URLs, aborted requests and timeouts', () => {
  test('paths starting with // stay paths; an unparsable URL is 400 and its query is not logged', async (t) => {
    const { port, logs } = await startServer(t);
    for (const p of ['//', '//a:b', '//api/health']) assert.equal((await rawGet(port, p)).status, 404, p);
    const bad = await rawGet(port, 'http://[bad/x?token=secret');
    assert.equal(bad.status, 400);
    assert.match(bad.headers['content-type'], /^text\/plain/);
    assert.ok(!logs.some((l) => l.msg === 'unhandled_error'));
    assert.ok(logs.some((l) => l.path === '//api/health'));
    assert.ok(!JSON.stringify(logs).includes('secret'));
  });

  test('an absolute-form request URL is routed by its path', async (t) => {
    const { port } = await startServer(t);
    const res = await rawGet(port, 'http://example.com/api/health');
    assert.equal(res.status, 200);
  });

  test('a client that aborts mid-body is logged once as aborted, not as an error', async (t) => {
    const { port, logs } = await startServer(t);
    const socket = await rawSocket(port);
    socket.write('POST /api/contact HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nX-Requested-With: trade4cash\r\nContent-Length: 50\r\n\r\n{"a":');
    await new Promise((r) => setTimeout(r, 50));
    socket.destroy();
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(logs.map((l) => [l.msg, l.level, l.aborted, l.status]), [['request', 'info', true, null]]);
  });

  test('the header timeout is enforced promptly with a 408', async (t) => {
    const { port, logs } = await startServer(t, { headersTimeoutMs: 300, requestTimeoutMs: 600, timeoutCheckMs: 100 });
    const socket = await rawSocket(port);
    let reply = '';
    socket.on('data', (c) => { reply += c; });
    const startedAt = Date.now();
    socket.write('GET /api/health HTTP/1.1\r\nHost: x\r\n'); // the head never ends
    await new Promise((r) => socket.on('close', r));
    assert.match(reply, /^HTTP\/1\.1 408/);
    assert.ok(Date.now() - startedAt < 1500);
    assert.ok(!logs.some((l) => l.msg === 'unhandled_error'));
  });

  test('a body that stalls past the request timeout is cut off and logged as aborted', async (t) => {
    const { port, logs } = await startServer(t, { headersTimeoutMs: 300, requestTimeoutMs: 400, timeoutCheckMs: 100 });
    const socket = await rawSocket(port);
    let reply = '';
    socket.on('data', (c) => { reply += c; }); // a socket nobody reads never emits 'close'
    socket.write('POST /api/contact HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nX-Requested-With: trade4cash\r\nContent-Length: 50\r\n\r\n{');
    await new Promise((r) => socket.on('close', r));
    await new Promise((r) => setTimeout(r, 50));
    assert.match(reply, /^HTTP\/1\.1 408/);
    assert.deepEqual(logs.map((l) => [l.msg, l.aborted]), [['request', true]]);
  });
});
