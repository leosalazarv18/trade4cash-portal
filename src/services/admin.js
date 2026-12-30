// @ts-check
// Back-office actions. Approving a transaction here is the only way money moves.
const { fail } = require('../errors');
const { text, oneOf } = require('../validate');
const { balance } = require('./transactions');

/** @typedef {import('../types').Db} Db */
/** @typedef {import('../types').Transaction} Transaction */
/** @typedef {{ name: string, email: string }} Owner */

/**
 * @param {Db} db
 * @returns {{
 *   clients: (Pick<import('../types').User, 'id' | 'name' | 'email' | 'country' | 'kyc'> & { created_at: string })[],
 *   transactions: (Transaction & Owner)[],
 *   tickets: (import('../types').Ticket & Owner)[],
 *   leads: import('../types').Lead[],
 * }}
 */
const overview = (db) => /** @type {ReturnType<typeof overview>} */ (/** @type {unknown} */ ({
  clients: db.prepare("SELECT id,name,email,country,kyc,created_at FROM users WHERE role='client' ORDER BY id DESC").all(),
  transactions: db.prepare(`SELECT t.*, u.name, u.email FROM transactions t JOIN accounts a ON a.id=t.account_id
    JOIN users u ON u.id=a.user_id WHERE t.status='pending' ORDER BY t.id`).all(),
  tickets: db.prepare(`SELECT k.*, u.name, u.email FROM tickets k JOIN users u ON u.id=k.user_id
    ORDER BY (k.reply IS NOT NULL), k.id DESC`).all(),
  leads: db.prepare('SELECT * FROM leads ORDER BY id DESC LIMIT 100').all(),
}));

/**
 * @param {Db} db
 * @param {number} userId
 * @param {{ status: unknown }} input  Straight from the request body.
 */
function decideKyc(db, userId, { status }) {
  const s = oneOf(status, ['verified', 'rejected']);
  const r = db.prepare("UPDATE users SET kyc=? WHERE id=? AND kyc='pending'").run(s, userId);
  if (!r.changes) fail('already_processed');
}

// Only a pending transaction can be decided, once.
/**
 * @param {Db} db
 * @param {number} transactionId
 * @param {{ status: unknown }} input  Straight from the request body.
 */
function decideTransaction(db, transactionId, { status }) {
  const s = oneOf(status, ['approved', 'rejected']);
  const tx = /** @type {Transaction | undefined} */ (db.prepare("SELECT * FROM transactions WHERE id=? AND status='pending'").get(transactionId));
  if (!tx) return fail('already_processed');
  if (s === 'approved' && tx.kind === 'withdrawal' && tx.cents > balance(db, tx.account_id).balance) fail('insufficient_funds');
  db.prepare('UPDATE transactions SET status=? WHERE id=?').run(s, tx.id);
}

/**
 * @param {Db} db
 * @param {number} ticketId
 * @param {{ reply: unknown }} input  Straight from the request body.
 */
function replyTicket(db, ticketId, { reply }) {
  const r = db.prepare('UPDATE tickets SET reply=? WHERE id=?').run(text(reply, 2, 2000), ticketId);
  if (!r.changes) fail('not_found');
}

module.exports = { overview, decideKyc, decideTransaction, replyTicket };
