// Shared test setup. Every HTTP test calls startServer(t) and gets its own server, in-memory database
// and rate limiter, so no test depends on another test's data or rate-limit window.
const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const { openDb } = require('../src/db');
const { createServer } = require('../server');
const auth = require('../src/auth');
const { MESSAGES } = require('../src/errors');

const JSON_HEADERS = { 'content-type': 'application/json', 'x-requested-with': 'trade4cash' };
const PASSWORD = 'long-password-1';
// A real scrypt hash of PASSWORD in auth.js's format, computed once, so helper users can log in.
const PASSWORD_HASH = (() => {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${crypto.scryptSync(PASSWORD, salt, 64).toString('hex')}`;
})();

async function startServer(t, options = {}) {
  const logs = [];
  const db = openDb(':memory:');
  const server = createServer(db, { log: (e) => logs.push(e), ...options });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  const { port } = server.address();
  const ctx = { db, logs, server, port, base: `http://127.0.0.1:${port}` };
  ctx.client = (extraHeaders) => client(ctx, extraHeaders);
  ctx.as = (fields) => signedIn(ctx, fields);
  return ctx;
}

// A cookie-keeping API client: c(path) is a GET, c(path, body) is a POST with the CSRF headers.
// c.raw(path, { method, headers, body }) sends exactly what it is given (plus the cookie).
function client(ctx, extraHeaders = {}) {
  const c = async (path, body) => c.raw(path, body === undefined
    ? {} : { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
  c.cookie = '';
  c.raw = async (path, { method = 'GET', headers = {}, body } = {}) => {
    const res = await fetch(ctx.base + path, { method, headers: { ...extraHeaders, ...(c.cookie && { cookie: c.cookie }), ...headers }, body });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) c.cookie = setCookie.split(';')[0];
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, headers: res.headers, setCookie, text, data };
  };
  return c;
}

let seq = 0;
// Insert a user straight into the database and give a client a real session for it.
// Password is PASSWORD (pre-hashed once), so it is fast; tests of registration and login go through the API instead.
function insertUser(db, { role = 'client', kyc = 'not_started', email, name = 'Test User', country = 'Chile', password = PASSWORD_HASH } = {}) {
  const mail = email || `user${++seq}@example.com`;
  const { lastInsertRowid } = db.prepare('INSERT INTO users (name,email,password,country,role,kyc) VALUES (?,?,?,?,?,?)')
    .run(name, mail, password, country, role, kyc);
  return { id: Number(lastInsertRowid), email: mail };
}

function signedIn(ctx, fields) {
  const user = insertUser(ctx.db, fields);
  const c = client(ctx);
  c.cookie = `sid=${auth.createSession(ctx.db, user.id)}`;
  c.user = user;
  return c;
}

// Ledger helpers for tests that need money in an account without going through the whole flow.
function openAccount(db, userId) {
  return Number(db.prepare("INSERT INTO accounts (user_id,type,platform,leverage) VALUES (?,'standard','web',30)").run(userId).lastInsertRowid);
}
function addTransaction(db, accountId, kind, cents, status = 'approved') {
  return Number(db.prepare('INSERT INTO transactions (account_id,kind,cents,status) VALUES (?,?,?,?)').run(accountId, kind, cents, status).lastInsertRowid);
}

// A raw HTTP request (no URL normalisation, unlike fetch).
function rawGet(port, path) {
  return new Promise((resolve, reject) => {
    http.get({ port, host: '127.0.0.1', path }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
}

function rawSocket(port) {
  const socket = net.connect(port, '127.0.0.1');
  return new Promise((r) => socket.on('connect', () => r(socket)));
}

const errorOf = (code) => ({ error: { code, message: MESSAGES[code] } });

module.exports = {
  JSON_HEADERS, PASSWORD, startServer, insertUser, openAccount, addTransaction, rawGet, rawSocket, errorOf,
  memoryDb: () => openDb(':memory:'),
};
