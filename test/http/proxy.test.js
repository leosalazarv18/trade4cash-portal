// Rate limits per visitor behind a proxy (TRUST_PROXY).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, PASSWORD } = require('../helpers');

const loginFrom = (ctx, forwardedFor) => ctx.client(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {})('/api/login', { email: 'nobody@example.com', password: PASSWORD });
const exhaust = async (ctx, forwardedFor) => { for (let i = 0; i < 10; i++) assert.equal((await loginFrom(ctx, forwardedFor)).status, 401); };

test('behind one proxy, each visitor has their own login limit', async (t) => {
  const ctx = await startServer(t, { trustProxy: 1 });
  await exhaust(ctx, '1.1.1.1');
  assert.equal((await loginFrom(ctx, '1.1.1.1')).status, 429);
  assert.equal((await loginFrom(ctx, '2.2.2.2')).status, 401, 'another visitor is not locked out');
});

test('behind one proxy, a forged left-hand entry does not escape the limit', async (t) => {
  const ctx = await startServer(t, { trustProxy: 1 });
  await exhaust(ctx, '1.1.1.1');
  assert.equal((await loginFrom(ctx, '9.9.9.9, 1.1.1.1')).status, 429, 'the proxy appended 1.1.1.1; 9.9.9.9 came from the client');
});

test('with two proxies, the second address from the right is the visitor', async (t) => {
  const ctx = await startServer(t, { trustProxy: 2 });
  await exhaust(ctx, '1.1.1.1, 10.0.0.2');
  assert.equal((await loginFrom(ctx, '6.6.6.6, 1.1.1.1, 10.0.0.2')).status, 429);
  assert.equal((await loginFrom(ctx, '2.2.2.2, 10.0.0.2')).status, 401);
});

test('without TRUST_PROXY, X-Forwarded-For is ignored and cannot reset the limit', async (t) => {
  const ctx = await startServer(t);
  for (let i = 0; i < 10; i++) await loginFrom(ctx, `9.9.9.${i}`);
  assert.equal((await loginFrom(ctx, '8.8.8.8')).status, 429);
});

test('the forwarded visitor address is what the request log records', async (t) => {
  const ctx = await startServer(t, { trustProxy: 1 });
  await ctx.client({ 'x-forwarded-for': '203.0.113.7' }).raw('/legal');
  assert.equal(ctx.logs[0].ip, '203.0.113.7');
});

test('every rate-limited route counts per visitor behind a proxy', async (t) => {
  const ctx = await startServer(t, { trustProxy: 1 });
  const contact = (ip) => ctx.client({ 'x-forwarded-for': ip })('/api/contact', { name: 'Ana', email: 'a@b.co', message: 'hello there' });
  const register = (ip, n) => ctx.client({ 'x-forwarded-for': ip })('/api/register', { name: 'Ana', email: `a${n}@b.co`, country: 'CL', password: 'short', acceptDemo: true });
  for (let i = 0; i < 5; i++) await contact('1.1.1.1');
  assert.equal((await contact('1.1.1.1')).status, 429);
  assert.equal((await contact('2.2.2.2')).status, 200);
  for (let i = 0; i < 10; i++) await register('1.1.1.1', i);
  assert.equal((await register('1.1.1.1', 99)).status, 429);
  assert.equal((await register('2.2.2.2', 99)).status, 400, 'reaches validation');
});
