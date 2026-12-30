// @ts-check
// Website enquiries from the public contact form.
const { text, email } = require('../validate');

/**
 * @param {import('../types').Db} db
 * @param {{ name: unknown, email: unknown, message: unknown }} input  Straight from the request body.
 */
function create(db, { name, email: mail, message }) {
  db.prepare('INSERT INTO leads (name,email,message) VALUES (?,?,?)').run(text(name, 2, 80), email(mail), text(message, 5, 2000));
}

module.exports = { create };
