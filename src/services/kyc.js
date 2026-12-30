// @ts-check
// Verification is a confirmation plus an admin review. No identity data is ever collected.
const { fail } = require('../errors');

/**
 * @param {import('../types').Db} db
 * @param {{ id: number, kyc: string }} user
 * @param {{ confirm: unknown }} input  Straight from the request body.
 */
function request(db, user, { confirm }) {
  if (!['not_started', 'rejected'].includes(user.kyc)) fail('kyc_locked');
  if (confirm !== true) fail('must_accept');
  db.prepare("UPDATE users SET kyc='pending' WHERE id=?").run(user.id);
}

module.exports = { request };
