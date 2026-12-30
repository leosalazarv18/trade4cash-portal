// Registration, login and lockout, sessions and logout, CSRF.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, PASSWORD, JSON_HEADERS, errorOf } = require('../helpers');

const signup = (c, fields = {}) => c('/api/register', {
  name: 'Ana Test', email: 'ana@example.com', country: 'Chile', password: PASSWORD, acceptDemo: true, ...fields,
});

describe('registration rules', () => {
  test('a valid sign-up creates a client with verification not started and signs them in', async (t) => {
    const { client } = await startServer(t);
    const ana = client();
    const res = await signup(ana);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { ok: true });
    const me = await ana('/api/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.user.role, 'client');
    assert.equal(me.data.user.kyc, 'not_started');
    assert.deepEqual([me.data.accounts, me.data.transactions, me.data.tickets], [[], [], []]);
  });

  test('email is trimmed and lower-cased, name and country are trimmed', async (t) => {
    const { client, db } = await startServer(t);
    await signup(client(), { email: '  Ana@Example.COM ', name: '  Ana Test ', country: ' Chile ' });
    assert.deepEqual({ ...db.prepare('SELECT name,email,country FROM users').get() }, { name: 'Ana Test', email: 'ana@example.com', country: 'Chile' });
  });

  test('the password is stored as a salted scrypt hash, never in plain text', async (t) => {
    const { client, db } = await startServer(t);
    await signup(client());
    const { password } = db.prepare('SELECT password FROM users').get();
    assert.doesNotMatch(password, new RegExp(PASSWORD));
    assert.match(password, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
  });

  test('name 2-80 and country 2-60 characters, else invalid_input', async (t) => {
    const { client } = await startServer(t);
    for (const fields of [{ name: 'A' }, { name: 'A'.repeat(81) }, { name: 42 }, { country: 'C' }, { country: 'C'.repeat(61) }, { country: undefined }]) {
      const res = await signup(client(), fields);
      assert.equal(res.status, 400, JSON.stringify(fields));
      assert.deepEqual(res.data, errorOf('invalid_input'));
    }
  });

  test('a malformed email is invalid_email', async (t) => {
    const { client } = await startServer(t);
    for (const email of ['not-an-email', 'ana@example', 'a b@example.com']) {
      assert.deepEqual((await signup(client(), { email })).data, errorOf('invalid_email'), email);
    }
  });

  test('a password under 10 or over 128 characters is weak_password', async (t) => {
    const { client } = await startServer(t);
    for (const password of ['short', 'x'.repeat(9), 'x'.repeat(129), 1234567890]) {
      const res = await signup(client(), { password });
      assert.equal(res.status, 400);
      assert.deepEqual(res.data, errorOf('weak_password'));
    }
    assert.equal((await signup(client(), { password: 'x'.repeat(128) })).status, 200, '128 is allowed');
  });

  test('acceptDemo must be exactly true', async (t) => {
    const { client } = await startServer(t);
    for (const acceptDemo of [undefined, false, 'true', 1]) {
      assert.deepEqual((await signup(client(), { acceptDemo })).data, errorOf('must_accept'), String(acceptDemo));
    }
  });

  test('an email can register once, whatever its case', async (t) => {
    const { client } = await startServer(t);
    await signup(client());
    const again = await signup(client(), { email: 'ANA@example.com' });
    assert.equal(again.status, 409);
    assert.deepEqual(again.data, errorOf('email_taken'));
  });

  test('no identity or financial fields are stored, even if sent', async (t) => {
    const { client, db } = await startServer(t);
    await signup(client(), { cardNumber: '4111111111111111', iban: 'DE89370400440532013000', passport: 'X123' });
    const columns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    assert.deepEqual(columns, ['id', 'name', 'email', 'password', 'country', 'role', 'kyc', 'created_at']);
  });
});

describe('login and lockout', () => {
  test('the right email and password sign in, whatever the email case', async (t) => {
    const { client } = await startServer(t);
    await signup(client());
    const ana = client();
    const res = await ana('/api/login', { email: 'ANA@example.com', password: PASSWORD });
    assert.equal(res.status, 200);
    assert.match(res.setCookie, /^sid=[\w-]{43};/);
    assert.equal((await ana('/api/me')).status, 200);
  });

  test('a wrong password and an unknown email get the same 401 bad_credentials', async (t) => {
    const { client } = await startServer(t);
    await signup(client());
    const wrong = await client()('/api/login', { email: 'ana@example.com', password: 'wrong-password' });
    const unknown = await client()('/api/login', { email: 'nobody@example.com', password: PASSWORD });
    for (const res of [wrong, unknown]) {
      assert.equal(res.status, 401);
      assert.deepEqual(res.data, errorOf('bad_credentials'));
      assert.equal(res.setCookie, null);
    }
  });

  test('a missing or non-string password is bad_credentials, a malformed email is invalid_email', async (t) => {
    const { client } = await startServer(t);
    await signup(client());
    assert.deepEqual((await client()('/api/login', { email: 'ana@example.com' })).data, errorOf('bad_credentials'));
    assert.deepEqual((await client()('/api/login', { email: 'ana@example.com', password: 123 })).data, errorOf('bad_credentials'));
    assert.deepEqual((await client()('/api/login', { email: 'not-an-email', password: PASSWORD })).data, errorOf('invalid_email'));
  });

  test('after 10 attempts from one visitor, the 11th is 429 even with the right password', async (t) => {
    const { client } = await startServer(t);
    await signup(client());
    for (let i = 0; i < 10; i++) assert.equal((await client()('/api/login', { email: 'ana@example.com', password: 'nope' })).status, 401);
    const locked = await client()('/api/login', { email: 'ana@example.com', password: PASSWORD });
    assert.equal(locked.status, 429);
    assert.deepEqual(locked.data, errorOf('too_many_requests'));
  });
});

describe('sessions and logout', () => {
  test('the session cookie is HttpOnly, SameSite=Strict, Path=/ and lasts 8 hours', async (t) => {
    const { client } = await startServer(t);
    const res = await signup(client());
    assert.match(res.setCookie, /^sid=[\w-]+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=28800$/);
  });

  test('only a hash of the session token is stored', async (t) => {
    const { client, db } = await startServer(t);
    const ana = client();
    await signup(ana);
    const token = ana.cookie.slice('sid='.length);
    const { token_hash: hash } = db.prepare('SELECT token_hash FROM sessions').get();
    assert.notEqual(hash, token);
    assert.match(hash, /^[0-9a-f]{64}$/);
  });

  test('logout ends the session and clears the cookie', async (t) => {
    const { client } = await startServer(t);
    const ana = client();
    await signup(ana);
    const stolen = ana.cookie;
    const res = await ana('/api/logout', {});
    assert.equal(res.status, 200);
    assert.match(res.setCookie, /^sid=; HttpOnly; SameSite=Strict; Path=\/; Max-Age=0$/);
    const replay = client();
    replay.cookie = stolen;
    assert.equal((await replay('/api/me')).status, 401, 'the old token no longer works');
  });

  test('logout without a session still succeeds', async (t) => {
    const { client } = await startServer(t);
    assert.equal((await client()('/api/logout', {})).status, 200);
  });

  test('an expired or unknown session is 401 unauthorized', async (t) => {
    const { as, db, client } = await startServer(t);
    const ana = as();
    db.prepare('UPDATE sessions SET expires_at=?').run(Date.now() - 1);
    const expired = await ana('/api/me');
    assert.equal(expired.status, 401);
    assert.deepEqual(expired.data, errorOf('unauthorized'));
    const forged = client();
    forged.cookie = 'sid=not-a-real-token';
    assert.equal((await forged('/api/me')).status, 401);
  });

  test('changing the password signs out other sessions and keeps this one with a new cookie', async (t) => {
    const { client } = await startServer(t);
    const ana = client(), phone = client();
    await signup(ana);
    await phone('/api/login', { email: 'ana@example.com', password: PASSWORD });
    const before = ana.cookie;
    const res = await ana('/api/password', { current: PASSWORD, next: 'another-password-2' });
    assert.equal(res.status, 200);
    assert.notEqual(ana.cookie, before);
    assert.equal((await ana('/api/me')).status, 200);
    assert.equal((await phone('/api/me')).status, 401);
    assert.equal((await client()('/api/login', { email: 'ana@example.com', password: 'another-password-2' })).status, 200);
  });

  test('a password change needs the current password and a strong new one', async (t) => {
    const { client } = await startServer(t);
    const ana = client();
    await signup(ana);
    const wrong = await ana('/api/password', { current: 'wrong-password', next: 'another-password-2' });
    assert.equal(wrong.status, 403);
    assert.deepEqual(wrong.data, errorOf('wrong_password'));
    assert.deepEqual((await ana('/api/password', { next: 'another-password-2' })).data, errorOf('wrong_password'));
    assert.deepEqual((await ana('/api/password', { current: PASSWORD, next: 'short' })).data, errorOf('weak_password'));
    assert.equal((await ana('/api/me')).status, 200, 'still signed in after failed attempts');
  });

  test('five password attempts per user per hour, then 429', async (t) => {
    const { as } = await startServer(t);
    const ana = as();
    for (let i = 0; i < 5; i++) assert.equal((await ana('/api/password', { current: 'nope', next: 'another-password-2' })).status, 403);
    assert.equal((await ana('/api/password', { current: 'nope', next: 'another-password-2' })).status, 429);
  });
});

describe('CSRF: every POST needs X-Requested-With: trade4cash and a JSON content type', () => {
  const POSTS = ['/api/register', '/api/login', '/api/logout', '/api/contact', '/api/kyc', '/api/accounts',
    '/api/transactions', '/api/tickets', '/api/password', '/api/admin/kyc/1', '/api/admin/transactions/1', '/api/admin/tickets/1'];
  const BAD = {
    'missing header': { 'content-type': 'application/json' },
    'wrong header value': { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest' },
    'form content type': { 'content-type': 'application/x-www-form-urlencoded', 'x-requested-with': 'trade4cash' },
    'text content type': { 'content-type': 'text/plain', 'x-requested-with': 'trade4cash' },
    'no content type': { 'x-requested-with': 'trade4cash' },
  };
  for (const [label, headers] of Object.entries(BAD)) {
    test(`${label} is 403 forbidden on every POST route`, async (t) => {
      const { as } = await startServer(t);
      const boss = as({ role: 'admin' }); // signed in as admin, so only the CSRF check can refuse
      for (const path of POSTS) {
        const res = await boss.raw(path, { method: 'POST', headers, body: '{}' });
        assert.equal(res.status, 403, `${path}`);
        assert.deepEqual(res.data, errorOf('forbidden'), path);
      }
    });
  }

  test('a refused request changes nothing', async (t) => {
    const { client, db } = await startServer(t);
    await client().raw('/api/contact', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ name: 'Ana', email: 'a@b.co', message: 'hello there' }) });
    await client().raw('/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ana', email: 'a@b.co', country: 'CL', password: PASSWORD, acceptDemo: true }) });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  });

  test('a JSON content type with a charset is accepted', async (t) => {
    const { client } = await startServer(t);
    const res = await client().raw('/api/logout', { method: 'POST', headers: { ...JSON_HEADERS, 'content-type': 'application/json; charset=utf-8' }, body: '{}' });
    assert.equal(res.status, 200);
  });

  test('GET requests need no header', async (t) => {
    const { as } = await startServer(t);
    assert.equal((await as().raw('/api/me')).status, 200);
  });
});
