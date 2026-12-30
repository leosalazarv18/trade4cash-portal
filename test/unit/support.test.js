// Unit tests for the small modules the services and HTTP layer stand on.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppError, fail, errorBody, MESSAGES } = require('../../src/errors');
const { HttpError, httpFail, toHttpError, STATUS } = require('../../src/http/errors');
const { createLimiter } = require('../../src/http/rateLimit');
const { parseTrustProxy, clientIp } = require('../../src/proxy');
const auth = require('../../src/auth');
const { openDb, ping } = require('../../src/db');
const { memoryDb, insertUser } = require('../helpers');

describe('errors', () => {
  test('AppError carries a code and its English message', () => {
    const e = new AppError('email_taken');
    assert.equal(e.code, 'email_taken');
    assert.equal(e.message, MESSAGES.email_taken);
    assert.throws(() => fail('kyc_required'), (x) => x instanceof AppError && x.code === 'kyc_required');
  });
  test('an unknown code keeps the code as its message', () => assert.equal(new AppError('mystery').message, 'mystery'));
  test('errorBody is { error: { code, message } }', () => {
    assert.deepEqual(errorBody('not_found'), { error: { code: 'not_found', message: 'Not found.' } });
    assert.deepEqual(errorBody('mystery'), { error: { code: 'mystery', message: 'mystery' } });
  });
  test('every code has a status, and every status code has a message', () => {
    assert.deepEqual(Object.keys(STATUS).sort(), Object.keys(MESSAGES).sort());
  });
  test('toHttpError keeps HttpErrors, maps known AppErrors, and returns null for anything else', () => {
    const h = new HttpError(413, 'too_large', { Connection: 'close' });
    assert.equal(toHttpError(h), h);
    const mapped = toHttpError(new AppError('insufficient_funds'));
    assert.deepEqual([mapped.status, mapped.code, mapped.headers], [409, 'insufficient_funds', {}]);
    assert.equal(toHttpError(new AppError('mystery')), null);
    assert.equal(toHttpError(new Error('boom')), null);
    assert.equal(toHttpError('string'), null);
    assert.throws(() => httpFail(429, 'too_many_requests'), (e) => e instanceof HttpError && e.status === 429);
  });
});

describe('rate limiter', () => {
  test('allows max hits per key per window, then 429', () => {
    const limit = createLimiter();
    for (let i = 0; i < 3; i++) limit('a', 3, 1000);
    assert.throws(() => limit('a', 3, 1000), (e) => e.status === 429 && e.code === 'too_many_requests');
    limit('b', 3, 1000); // other keys are separate
  });
  test('the window resets after it expires', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 0 });
    const limit = createLimiter();
    limit('a', 1, 1000);
    assert.throws(() => limit('a', 1, 1000));
    t.mock.timers.tick(1001);
    limit('a', 1, 1000);
  });
  test('expired keys are swept once more than 5000 are stored', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 0 });
    const limit = createLimiter();
    for (let i = 0; i <= 5000; i++) limit(`k${i}`, 1, 10);
    t.mock.timers.tick(11);
    limit('fresh', 1, 10); // sweeps; old keys start over
    limit('k0', 1, 10);
    assert.throws(() => limit('k0', 1, 10));
  });
});

describe('TRUST_PROXY and client IP', () => {
  test('parseTrustProxy accepts whole numbers only', () => {
    assert.equal(parseTrustProxy(undefined), 0);
    assert.equal(parseTrustProxy(''), 0);
    assert.equal(parseTrustProxy('0'), 0);
    assert.equal(parseTrustProxy('2'), 2);
    for (const bad of ['true', '-1', '1.5', ' 1', '1 ', 'abc', '1e3', '0x1', '99999999999999999999']) assert.throws(() => parseTrustProxy(bad), /whole number/, bad);
  });
  test('clientIp takes the Nth address from the right of X-Forwarded-For plus the socket', () => {
    const req = (xff, remote = '10.0.0.1') => ({ socket: { remoteAddress: remote }, headers: xff === undefined ? {} : { 'x-forwarded-for': xff } });
    assert.equal(clientIp(req('6.6.6.6'), 0), '10.0.0.1');
    assert.equal(clientIp(req('6.6.6.6, 1.2.3.4'), 1), '1.2.3.4');
    assert.equal(clientIp(req('1.2.3.4, 5.5.5.5'), 2), '1.2.3.4');
    assert.equal(clientIp(req(''), 1), '10.0.0.1');
    assert.equal(clientIp(req(undefined), 1), '10.0.0.1');
    assert.equal(clientIp(req('1.2.3.4'), 5), '1.2.3.4', 'more proxies than entries: leftmost');
    assert.equal(clientIp({ socket: {}, headers: {} }, 0), '');
  });
});

describe('auth', () => {
  test('hashPassword salts; verifyPassword checks', async () => {
    const a = await auth.hashPassword('long-password-1'), b = await auth.hashPassword('long-password-1');
    assert.notEqual(a, b);
    assert.equal(await auth.verifyPassword('long-password-1', a), true);
    assert.equal(await auth.verifyPassword('long-password-2', a), false);
  });
  test('sessions: create, read from the cookie, expire, destroy', (t) => {
    const db = memoryDb();
    const { id } = insertUser(db, { name: 'Ana' });
    const token = auth.createSession(db, id);
    const req = (cookie) => ({ headers: { cookie } });
    assert.equal(auth.currentUser(db, req(`theme=dark; sid=${token}`)).name, 'Ana');
    assert.equal(auth.currentUser(db, req(undefined)), null);
    assert.equal(auth.currentUser(db, req('sid=bad')), null);
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 8 * 3600e3 + 1 });
    assert.equal(auth.currentUser(db, req(`sid=${token}`)), null, 'expired after 8 hours');
    t.mock.timers.reset();
    auth.destroySession(db, req(`sid=${token}`));
    assert.equal(auth.currentUser(db, req(`sid=${token}`)), null);
    auth.destroySession(db, req(undefined)); // no cookie: nothing to do
  });
  test('createSession deletes expired sessions', () => {
    const db = memoryDb();
    const { id } = insertUser(db);
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run('old', id, 1);
    auth.createSession(db, id);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash='old'").get().n, 0);
  });
  test('the cookie is HttpOnly and SameSite=Strict, and Secure only in production', (t) => {
    const before = process.env.NODE_ENV;
    t.after(() => { if (before === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before; });
    delete process.env.NODE_ENV;
    assert.equal(auth.sessionCookie('tok'), 'sid=tok; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800');
    process.env.NODE_ENV = 'production';
    assert.equal(auth.sessionCookie('', 0), 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure');
  });
});

describe('db', () => {
  test('openDb creates the folder and schema for a file, and ping checks it', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't4c-db-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const db = openDb(path.join(dir, 'nested', 'x.db'));
    ping(db);
    assert.ok(fs.existsSync(path.join(dir, 'nested', 'x.db')));
    db.close();
    assert.throws(() => ping(db));
  });
  test('openDb defaults to DB_FILE', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't4c-db-'));
    const before = process.env.DB_FILE;
    t.after(() => { if (before === undefined) delete process.env.DB_FILE; else process.env.DB_FILE = before; fs.rmSync(dir, { recursive: true, force: true }); });
    process.env.DB_FILE = path.join(dir, 'env.db');
    openDb().close();
    assert.ok(fs.existsSync(process.env.DB_FILE));
  });
  test('the schema refuses non-positive amounts and unknown statuses', () => {
    const db = memoryDb();
    const { id } = insertUser(db);
    const acc = db.prepare("INSERT INTO accounts (user_id,type,platform,leverage) VALUES (?,'raw','web',30)").run(id).lastInsertRowid;
    assert.throws(() => db.prepare("INSERT INTO transactions (account_id,kind,cents) VALUES (?,'deposit',0)").run(acc), /CHECK/);
    assert.throws(() => db.prepare("INSERT INTO transactions (account_id,kind,cents,status) VALUES (?,'deposit',5,'done')").run(acc), /CHECK/);
    assert.throws(() => db.prepare("UPDATE users SET kyc='maybe'").run(), /CHECK/);
  });
});
