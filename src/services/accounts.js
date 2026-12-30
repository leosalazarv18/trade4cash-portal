// @ts-check
// Trading accounts. Each account's balance comes from the ledger.
const { fail } = require('../errors');
const { oneOf, scalar } = require('../validate');
const { balance } = require('./transactions');

/** @typedef {import('../types').Db} Db */
/** @typedef {import('../types').Account & import('../types').Balance} AccountWithBalance */

const MAX_ACCOUNTS = 5;

/**
 * @param {Db} db
 * @param {number} userId
 * @returns {AccountWithBalance[]}
 */
const listForUser = (db, userId) => /** @type {import('../types').Account[]} */ (db.prepare('SELECT * FROM accounts WHERE user_id=? ORDER BY id').all(userId))
  .map((a) => ({ ...a, ...balance(db, a.id) }));

/**
 * @param {Db} db
 * @param {number} userId
 * @param {{ type: unknown, platform: unknown, leverage: unknown }} input  Straight from the request body.
 */
function open(db, userId, { type, platform, leverage }) {
  const t = oneOf(type, ['standard', 'raw']);
  const p = oneOf(platform, ['web', 'desktop']);
  const l = oneOf(Number(scalar(leverage)), [10, 30, 50, 100]);
  if (/** @type {{ n: number }} */ (db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE user_id=?').get(userId)).n >= MAX_ACCOUNTS) fail('account_limit');
  db.prepare('INSERT INTO accounts (user_id,type,platform,leverage) VALUES (?,?,?,?)').run(userId, t, p, l);
}

module.exports = { listForUser, open };
