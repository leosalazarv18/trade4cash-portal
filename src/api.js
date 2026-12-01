const auth = require('./auth');

class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}
const fail = (status, code) => { throw new HttpError(status, code); };

const text = (v, min, max) => {
  if (typeof v !== 'string') fail(400, 'invalid_input');
  const s = v.trim();
  if (s.length < min || s.length > max) fail(400, 'invalid_input');
  return s;
};
const email = (v) => {
  const s = text(v, 5, 160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail(400, 'invalid_email');
  return s;
};
const password = (v) => {
  if (typeof v !== 'string' || v.length < 10 || v.length > 128) fail(400, 'weak_password');
  return v;
};
const oneOf = (v, list) => (list.includes(v) ? v : fail(400, 'invalid_input'));

function createApi(db) {
  const hits = new Map();
  function limit(key, max, windowMs) {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    let h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, (h = { n: 0, reset: now + windowMs }));
    if (++h.n > max) fail(429, 'too_many_requests');
  }

  // Balance is always derived from the ledger, in integer cents.
  const balance = (accountId) => db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN status='approved' THEN CASE kind WHEN 'deposit' THEN cents ELSE -cents END END),0) AS balance,
      COALESCE(SUM(CASE WHEN status='pending' AND kind='withdrawal' THEN cents END),0) AS held
    FROM transactions WHERE account_id=?`).get(accountId);

  const routes = [];
  const route = (method, pattern, access, handler) => routes.push({ method, pattern, access, handler });

  route('POST', /^\/api\/register$/, 'public', async ({ body, ip, setCookie }) => {
    limit(`reg:${ip}`, 10, 3600e3);
    const name = text(body.name, 2, 80);
    const mail = email(body.email);
    const country = text(body.country, 2, 60);
    const hash = await auth.hashPassword(password(body.password));
    if (body.acceptDemo !== true) fail(400, 'must_accept');
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(mail)) fail(409, 'email_taken');
    const { lastInsertRowid } = db.prepare('INSERT INTO users (name,email,password,country) VALUES (?,?,?,?)').run(name, mail, hash, country);
    setCookie(auth.sessionCookie(auth.createSession(db, Number(lastInsertRowid))));
    return { ok: true };
  });

  route('POST', /^\/api\/login$/, 'public', async ({ body, ip, setCookie }) => {
    limit(`login:${ip}`, 10, 15 * 60e3);
    const user = db.prepare('SELECT id,password FROM users WHERE email=?').get(email(body.email));
    const pass = typeof body.password === 'string' ? body.password.slice(0, 128) : '';
    // Hash even for unknown emails so response time does not reveal who is registered.
    const ok = user ? await auth.verifyPassword(pass, user.password) : (await auth.hashPassword(pass), false);
    if (!ok) fail(401, 'bad_credentials');
    setCookie(auth.sessionCookie(auth.createSession(db, user.id)));
    return { ok: true };
  });

  route('POST', /^\/api\/logout$/, 'public', ({ req, setCookie }) => {
    auth.destroySession(db, req);
    setCookie(auth.sessionCookie('', 0));
    return { ok: true };
  });

  route('POST', /^\/api\/contact$/, 'public', ({ body, ip }) => {
    limit(`contact:${ip}`, 5, 3600e3);
    db.prepare('INSERT INTO leads (name,email,message) VALUES (?,?,?)')
      .run(text(body.name, 2, 80), email(body.email), text(body.message, 5, 2000));
    return { ok: true };
  });

  route('GET', /^\/api\/me$/, 'client', ({ user }) => {
    const accounts = db.prepare('SELECT * FROM accounts WHERE user_id=? ORDER BY id').all(user.id)
      .map((a) => ({ ...a, ...balance(a.id) }));
    const transactions = db.prepare(`SELECT t.* FROM transactions t JOIN accounts a ON a.id=t.account_id
      WHERE a.user_id=? ORDER BY t.id DESC LIMIT 100`).all(user.id);
    const tickets = db.prepare('SELECT * FROM tickets WHERE user_id=? ORDER BY id DESC').all(user.id);
    return { user, accounts, transactions, tickets };
  });

  route('POST', /^\/api\/kyc$/, 'client', ({ user, body }) => {
    if (!['not_started', 'rejected'].includes(user.kyc)) fail(409, 'kyc_locked');
    if (body.confirm !== true) fail(400, 'must_accept');
    db.prepare("UPDATE users SET kyc='pending' WHERE id=?").run(user.id);
    return { ok: true };
  });

  route('POST', /^\/api\/accounts$/, 'client', ({ user, body }) => {
    const type = oneOf(body.type, ['standard', 'raw']);
    const platform = oneOf(body.platform, ['web', 'desktop']);
    const leverage = oneOf(Number(body.leverage), [10, 30, 50, 100]);
    if (db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE user_id=?').get(user.id).n >= 5) fail(409, 'account_limit');
    db.prepare('INSERT INTO accounts (user_id,type,platform,leverage) VALUES (?,?,?,?)').run(user.id, type, platform, leverage);
    return { ok: true };
  });

  route('POST', /^\/api\/transactions$/, 'client', ({ user, body }) => {
    if (user.kyc !== 'verified') fail(403, 'kyc_required');
    const account = db.prepare('SELECT id FROM accounts WHERE id=? AND user_id=?').get(Number(body.accountId) || 0, user.id);
    if (!account) fail(404, 'not_found');
    const kind = oneOf(body.kind, ['deposit', 'withdrawal']);
    const amount = String(body.amount);
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(amount)) fail(400, 'invalid_amount');
    const cents = Math.round(Number(amount) * 100);
    if (cents < 100 || cents > 100000000) fail(400, 'invalid_amount');
    const b = balance(account.id);
    if (kind === 'withdrawal' && cents > b.balance - b.held) fail(409, 'insufficient_funds');
    db.prepare('INSERT INTO transactions (account_id,kind,cents) VALUES (?,?,?)').run(account.id, kind, cents);
    return { ok: true };
  });

  route('POST', /^\/api\/tickets$/, 'client', ({ user, body }) => {
    limit(`ticket:${user.id}`, 10, 3600e3);
    db.prepare('INSERT INTO tickets (user_id,subject,message) VALUES (?,?,?)')
      .run(user.id, text(body.subject, 3, 120), text(body.message, 5, 2000));
    return { ok: true };
  });

  route('POST', /^\/api\/password$/, 'client', async ({ user, body, setCookie }) => {
    limit(`pw:${user.id}`, 5, 3600e3);
    const { password: stored } = db.prepare('SELECT password FROM users WHERE id=?').get(user.id);
    if (typeof body.current !== 'string' || !(await auth.verifyPassword(body.current.slice(0, 128), stored))) fail(403, 'wrong_password');
    db.prepare('UPDATE users SET password=? WHERE id=?').run(await auth.hashPassword(password(body.next)), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
    setCookie(auth.sessionCookie(auth.createSession(db, user.id)));
    return { ok: true };
  });

  route('GET', /^\/api\/admin\/overview$/, 'admin', () => ({
    clients: db.prepare("SELECT id,name,email,country,kyc,created_at FROM users WHERE role='client' ORDER BY id DESC").all(),
    transactions: db.prepare(`SELECT t.*, u.name, u.email FROM transactions t JOIN accounts a ON a.id=t.account_id
      JOIN users u ON u.id=a.user_id WHERE t.status='pending' ORDER BY t.id`).all(),
    tickets: db.prepare(`SELECT k.*, u.name, u.email FROM tickets k JOIN users u ON u.id=k.user_id
      ORDER BY (k.reply IS NOT NULL), k.id DESC`).all(),
    leads: db.prepare('SELECT * FROM leads ORDER BY id DESC LIMIT 100').all(),
  }));

  route('POST', /^\/api\/admin\/kyc\/(\d+)$/, 'admin', ({ params, body }) => {
    const status = oneOf(body.status, ['verified', 'rejected']);
    const r = db.prepare("UPDATE users SET kyc=? WHERE id=? AND kyc='pending'").run(status, Number(params[0]));
    if (!r.changes) fail(409, 'already_processed');
    return { ok: true };
  });

  route('POST', /^\/api\/admin\/transactions\/(\d+)$/, 'admin', ({ params, body }) => {
    const status = oneOf(body.status, ['approved', 'rejected']);
    const tx = db.prepare("SELECT * FROM transactions WHERE id=? AND status='pending'").get(Number(params[0]));
    if (!tx) fail(409, 'already_processed');
    if (status === 'approved' && tx.kind === 'withdrawal' && tx.cents > balance(tx.account_id).balance) fail(409, 'insufficient_funds');
    db.prepare('UPDATE transactions SET status=? WHERE id=?').run(status, tx.id);
    return { ok: true };
  });

  route('POST', /^\/api\/admin\/tickets\/(\d+)$/, 'admin', ({ params, body }) => {
    const r = db.prepare('UPDATE tickets SET reply=? WHERE id=?').run(text(body.reply, 2, 2000), Number(params[0]));
    if (!r.changes) fail(404, 'not_found');
    return { ok: true };
  });

  return async function handle(ctx) {
    for (const r of routes) {
      const m = r.method === ctx.req.method && r.pattern.exec(ctx.path);
      if (!m) continue;
      const user = auth.currentUser(db, ctx.req);
      if (r.access !== 'public' && !user) fail(401, 'unauthorized');
      if (r.access === 'admin' && user.role !== 'admin') fail(403, 'forbidden');
      return r.handler({ ...ctx, user, params: m.slice(1) });
    }
    fail(404, 'not_found');
  };
}
module.exports = { createApi, HttpError };
