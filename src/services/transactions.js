// @ts-check
// The ledger. Balances are always derived from transactions, in integer cents; nothing stores a balance.
const { fail } = require('../errors');
const { oneOf, scalar } = require('../validate');

/** @typedef {import('../types').Db} Db */
/** @typedef {import('../types').Balance} Balance */
/** @typedef {import('../types').Transaction} Transaction */

// balance: approved deposits minus approved withdrawals. held: pending withdrawals.
/**
 * @param {Db} db
 * @param {number} accountId
 * @returns {Balance}
 */
const balance = (db, accountId) => /** @type {Balance} */ (db.prepare(`SELECT
    COALESCE(SUM(CASE WHEN status='approved' THEN CASE kind WHEN 'deposit' THEN cents ELSE -cents END END),0) AS balance,
    COALESCE(SUM(CASE WHEN status='pending' AND kind='withdrawal' THEN cents END),0) AS held
  FROM transactions WHERE account_id=?`).get(accountId));

/**
 * @param {Db} db
 * @param {number} userId
 * @returns {Transaction[]}
 */
const listForUser = (db, userId) => /** @type {Transaction[]} */ (db.prepare(`SELECT t.* FROM transactions t JOIN accounts a ON a.id=t.account_id
    WHERE a.user_id=? ORDER BY t.id DESC LIMIT 100`).all(userId));

// A client asks for a deposit or withdrawal. It is always created pending: only an admin decision moves money.
/**
 * @param {Db} db
 * @param {{ id: number, kyc: string }} user
 * @param {{ accountId: unknown, kind: unknown, amount: unknown }} input  Straight from the request body.
 */
function request(db, user, { accountId, kind, amount }) {
  if (user.kyc !== 'verified') fail('kyc_required');
  const account = /** @type {{ id: number } | undefined} */ (db.prepare('SELECT id FROM accounts WHERE id=? AND user_id=?').get(Number(scalar(accountId)) || 0, user.id));
  if (!account) return fail('not_found');
  const k = oneOf(kind, /** @type {const} */ (['deposit', 'withdrawal']));
  const text = String(scalar(amount));
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) fail('invalid_amount');
  const cents = Math.round(Number(text) * 100);
  if (cents < 100 || cents > 100000000) fail('invalid_amount');
  const b = balance(db, account.id);
  if (k === 'withdrawal' && cents > b.balance - b.held) fail('insufficient_funds');
  db.prepare('INSERT INTO transactions (account_id,kind,cents) VALUES (?,?,?)').run(account.id, k, cents);
}

module.exports = { balance, listForUser, request };
