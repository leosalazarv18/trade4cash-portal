// @ts-check
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

/** @typedef {import('./types').Db} Db */
/** @typedef {import('./types').User} User */
/** @typedef {import('./types').HasCookies} HasCookies */

const SESSION_MS = 8 * 60 * 60 * 1000;

/**
 * @param {string} password
 * @returns {Promise<string>} "salt:key" in hex
 */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = /** @type {Buffer} */ (await scrypt(password, salt, 64));
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

/**
 * @param {string} password
 * @param {string} stored  A hash from hashPassword.
 * @returns {Promise<boolean>}
 */
async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':');
  const candidate = /** @type {Buffer} */ (await scrypt(password, Buffer.from(salt, 'hex'), 64));
  return crypto.timingSafeEqual(candidate, Buffer.from(key, 'hex'));
}

/** @param {string} v */
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

/**
 * @param {Db} db
 * @param {number} userId
 * @returns {string} The token for the cookie; only its hash is stored.
 */
function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(sha(token), userId, Date.now() + SESSION_MS);
  return token;
}

/**
 * @param {HasCookies} req
 * @returns {string | null}
 */
function readToken(req) {
  const match = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '');
  return match ? match[1] : null;
}

/**
 * @param {Db} db
 * @param {HasCookies} req
 * @returns {User | null}
 */
function currentUser(db, req) {
  const token = readToken(req);
  if (!token) return null;
  return /** @type {User | undefined} */ (db.prepare(`SELECT u.id,u.name,u.email,u.country,u.role,u.kyc FROM sessions s
    JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(token), Date.now())) || null;
}

/**
 * @param {Db} db
 * @param {HasCookies} req
 */
function destroySession(db, req) {
  const token = readToken(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
}

/**
 * @param {string} token
 * @param {number} [maxAge] seconds
 */
function sessionCookie(token, maxAge = SESSION_MS / 1000) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

module.exports = { hashPassword, verifyPassword, createSession, currentUser, destroySession, sessionCookie };
