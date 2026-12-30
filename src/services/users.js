// @ts-check
// Sign-up, credentials and password changes. Sessions and cookies are the HTTP layer's job.
const auth = require('../auth');
const { fail } = require('../errors');
const { text, email, password } = require('../validate');

/** @typedef {import('../types').Db} Db */

// Returns the new user's id.
/**
 * @param {Db} db
 * @param {{ name: unknown, email: unknown, country: unknown, password: unknown, acceptDemo: unknown }} input  Straight from the request body.
 * @returns {Promise<number>}
 */
async function register(db, { name, email: mail, country, password: pass, acceptDemo }) {
  const n = text(name, 2, 80);
  const m = email(mail);
  const c = text(country, 2, 60);
  const hash = await auth.hashPassword(password(pass));
  if (acceptDemo !== true) fail('must_accept');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(m)) fail('email_taken');
  const { lastInsertRowid } = db.prepare('INSERT INTO users (name,email,password,country) VALUES (?,?,?,?)').run(n, m, hash, c);
  return Number(lastInsertRowid);
}

// Returns the user's id, or throws bad_credentials.
/**
 * @param {Db} db
 * @param {{ email: unknown, password: unknown }} input  Straight from the request body.
 * @returns {Promise<number>}
 */
async function checkCredentials(db, { email: mail, password: pass }) {
  const user = /** @type {{ id: number, password: string } | undefined} */ (db.prepare('SELECT id,password FROM users WHERE email=?').get(email(mail)));
  const p = typeof pass === 'string' ? pass.slice(0, 128) : '';
  // Hash even for unknown emails so response time does not reveal who is registered.
  const ok = user ? await auth.verifyPassword(p, user.password) : (await auth.hashPassword(p), false);
  if (!ok || !user) return fail('bad_credentials'); // ok is only true when user exists; "|| !user" is for TypeScript
  return user.id;
}

// Changing the password signs out every session of that user.
/**
 * @param {Db} db
 * @param {number} userId
 * @param {{ current: unknown, next: unknown }} input  Straight from the request body.
 */
async function changePassword(db, userId, { current, next }) {
  const { password: stored } = /** @type {{ password: string }} */ (db.prepare('SELECT password FROM users WHERE id=?').get(userId));
  if (typeof current !== 'string' || !(await auth.verifyPassword(current.slice(0, 128), stored))) fail('wrong_password');
  db.prepare('UPDATE users SET password=? WHERE id=?').run(await auth.hashPassword(password(next)), userId);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
}

module.exports = { register, checkCredentials, changePassword };
