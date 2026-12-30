// @ts-check
// Support tickets from clients.
const { text } = require('../validate');

/** @typedef {import('../types').Db} Db */

/**
 * @param {Db} db
 * @param {number} userId
 * @returns {import('../types').Ticket[]}
 */
const listForUser = (db, userId) => /** @type {import('../types').Ticket[]} */ (db.prepare('SELECT * FROM tickets WHERE user_id=? ORDER BY id DESC').all(userId));

/**
 * @param {Db} db
 * @param {number} userId
 * @param {{ subject: unknown, message: unknown }} input  Straight from the request body.
 */
function create(db, userId, { subject, message }) {
  db.prepare('INSERT INTO tickets (user_id,subject,message) VALUES (?,?,?)')
    .run(userId, text(subject, 3, 120), text(message, 5, 2000));
}

module.exports = { listForUser, create };
