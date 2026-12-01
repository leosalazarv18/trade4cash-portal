const test = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../src/db');
const { createServer } = require('../server');

test('portal API: auth, permissions, ledger and protections', async (t) => {
  const db = openDb(':memory:');
  const server = createServer(db);
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const client = () => {
    let cookie = '';
    return async (path, body, headers) => {
      const res = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, ...(body && (headers || { 'content-type': 'application/json', 'x-requested-with': 'trade4cash' })) },
        body: body && JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, set, data: await res.json().catch(() => null) };
    };
  };
  const ana = client(), bob = client(), boss = client();
  const signup = (c, mail) => c('/api/register', { name: 'Test User', email: mail, country: 'Chile', password: 'long-password-1', acceptDemo: true });

  assert.equal((await ana('/api/me')).status, 401);
  const reg = await signup(ana, 'ana@example.com');
  assert.equal(reg.status, 200);
  assert.match(reg.set, /HttpOnly; SameSite=Strict/);
  assert.equal((await signup(client(), 'ana@example.com')).status, 409);
  assert.equal((await ana('/api/admin/overview')).status, 403);
  assert.equal((await ana('/api/tickets', { subject: 'x' }, { 'content-type': 'text/plain' })).status, 403, 'CSRF check');

  await ana('/api/accounts', { type: 'raw', platform: 'web', leverage: 30 });
  const accountId = (await ana('/api/me')).data.accounts[0].id;
  assert.equal((await ana('/api/transactions', { accountId, kind: 'deposit', amount: '500' })).status, 403, 'KYC gate');

  await signup(boss, 'boss@example.com');
  db.prepare("UPDATE users SET role='admin' WHERE email='boss@example.com'").run();
  await ana('/api/kyc', { confirm: true });
  const anaId = (await ana('/api/me')).data.user.id;
  assert.equal((await boss(`/api/admin/kyc/${anaId}`, { status: 'verified' })).status, 200);

  for (const amount of ['-5', '0', '1.234', '1e9', 'abc'])
    assert.equal((await ana('/api/transactions', { accountId, kind: 'deposit', amount })).status, 400, amount);
  await ana('/api/transactions', { accountId, kind: 'deposit', amount: '500.10' });
  assert.equal((await ana('/api/me')).data.accounts[0].balance, 0, 'pending is not credited');
  const dep = (await boss('/api/admin/overview')).data.transactions[0];
  await boss(`/api/admin/transactions/${dep.id}`, { status: 'approved' });
  assert.equal((await boss(`/api/admin/transactions/${dep.id}`, { status: 'approved' })).status, 409);
  assert.equal((await ana('/api/me')).data.accounts[0].balance, 50010);

  assert.equal((await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '400' })).status, 200);
  assert.equal((await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '200' })).status, 409, 'held funds');

  await signup(bob, 'bob@example.com');
  db.prepare("UPDATE users SET kyc='verified' WHERE email='bob@example.com'").run();
  assert.equal((await bob('/api/transactions', { accountId, kind: 'withdrawal', amount: '1' })).status, 404, 'no cross-user access');

  assert.equal((await ana('/api/password', { current: 'wrong', next: 'another-password-2' })).status, 403);
  assert.equal((await ana('/api/password', { current: 'long-password-1', next: 'another-password-2' })).status, 200);
  await ana('/api/logout', {});
  assert.equal((await ana('/api/me')).status, 401);

  assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 404);
  assert.equal((await fetch(`${base}/portal`)).status, 200 );

  let last;
  for (let i = 0; i < 12; i++) last = await client()('/api/login', { email: 'ana@example.com', password: 'nope' });
  assert.equal(last.status, 429, 'rate limit');
});
