// @ts-check
// Every /api route: gets the body server.js parsed, applies rate limits and sessions, calls a service.
// Business rules and SQL live in src/services/; error codes become statuses in ./errors.js.
const auth = require('../auth');
const { ping } = require('../db');
const { createRouter } = require('./router');
const { createLimiter } = require('./rateLimit');
const transactions = require('../services/transactions');
const accounts = require('../services/accounts');
const kyc = require('../services/kyc');
const tickets = require('../services/tickets');
const admin = require('../services/admin');
const users = require('../services/users');
const leads = require('../services/leads');

/**
 * @param {import('../types').Db} db
 * @returns {(ctx: import('./router').RequestContext) => Promise<unknown>}
 */
function createApi(db) {
  const { route, handle } = createRouter(db);
  const limit = createLimiter();

  route('GET', /^\/api\/health$/, 'public', () => {
    ping(db); // throws (500) if the database is closed or broken
    return { ok: true };
  });

  route('POST', /^\/api\/register$/, 'public', async ({ body, ip, setCookie }) => {
    limit(`reg:${ip}`, 10, 3600e3);
    const userId = await users.register(db, {
      name: body.name, email: body.email, country: body.country, password: body.password, acceptDemo: body.acceptDemo,
    });
    setCookie(auth.sessionCookie(auth.createSession(db, userId)));
    return { ok: true };
  });

  route('POST', /^\/api\/login$/, 'public', async ({ body, ip, setCookie }) => {
    limit(`login:${ip}`, 10, 15 * 60e3);
    const userId = await users.checkCredentials(db, { email: body.email, password: body.password });
    setCookie(auth.sessionCookie(auth.createSession(db, userId)));
    return { ok: true };
  });

  route('POST', /^\/api\/logout$/, 'public', ({ req, setCookie }) => {
    auth.destroySession(db, req);
    setCookie(auth.sessionCookie('', 0));
    return { ok: true };
  });

  route('POST', /^\/api\/contact$/, 'public', ({ body, ip }) => {
    limit(`contact:${ip}`, 5, 3600e3);
    leads.create(db, { name: body.name, email: body.email, message: body.message });
    return { ok: true };
  });

  route('GET', /^\/api\/me$/, 'client', ({ user }) => {
    return {
      user,
      accounts: accounts.listForUser(db, user.id),
      transactions: transactions.listForUser(db, user.id),
      tickets: tickets.listForUser(db, user.id),
    };
  });

  route('POST', /^\/api\/kyc$/, 'client', ({ user, body }) => {
    kyc.request(db, user, { confirm: body.confirm });
    return { ok: true };
  });

  route('POST', /^\/api\/accounts$/, 'client', ({ user, body }) => {
    accounts.open(db, user.id, { type: body.type, platform: body.platform, leverage: body.leverage });
    return { ok: true };
  });

  route('POST', /^\/api\/transactions$/, 'client', ({ user, body }) => {
    transactions.request(db, user, { accountId: body.accountId, kind: body.kind, amount: body.amount });
    return { ok: true };
  });

  route('POST', /^\/api\/tickets$/, 'client', ({ user, body }) => {
    limit(`ticket:${user.id}`, 10, 3600e3);
    tickets.create(db, user.id, { subject: body.subject, message: body.message });
    return { ok: true };
  });

  route('POST', /^\/api\/password$/, 'client', async ({ user, body, setCookie }) => {
    limit(`pw:${user.id}`, 5, 3600e3);
    await users.changePassword(db, user.id, { current: body.current, next: body.next });
    setCookie(auth.sessionCookie(auth.createSession(db, user.id)));
    return { ok: true };
  });

  route('GET', /^\/api\/admin\/overview$/, 'admin', () => admin.overview(db));

  route('POST', /^\/api\/admin\/kyc\/(\d+)$/, 'admin', ({ params, body }) => {
    admin.decideKyc(db, Number(params[0]), { status: body.status });
    return { ok: true };
  });

  route('POST', /^\/api\/admin\/transactions\/(\d+)$/, 'admin', ({ params, body }) => {
    admin.decideTransaction(db, Number(params[0]), { status: body.status });
    return { ok: true };
  });

  route('POST', /^\/api\/admin\/tickets\/(\d+)$/, 'admin', ({ params, body }) => {
    admin.replyTicket(db, Number(params[0]), { reply: body.reply });
    return { ok: true };
  });

  return handle;
}

module.exports = { createApi };
