// @ts-check
// Creates (or resets) one admin and one sample client with random passwords.
const crypto = require('node:crypto');
const { openDb } = require('./db');
const { hashPassword } = require('./auth');

(async () => {
  const db = openDb();
  for (const [name, mail, role, kyc] of [
    ['Demo Admin', 'admin@trade4cash.test', 'admin', 'verified'],
    ['Demo Client', 'client@trade4cash.test', 'client', 'verified'],
  ]) {
    const pass = crypto.randomBytes(12).toString('base64url');
    db.prepare(`INSERT INTO users (name,email,password,role,kyc,country) VALUES (?,?,?,?,?,'Demo')
      ON CONFLICT(email) DO UPDATE SET password=excluded.password`).run(name, mail, await hashPassword(pass), role, kyc);
    console.log(`${role.padEnd(6)}  ${mail}  ${pass}`);
  }
  const { id } = /** @type {{ id: number }} */ (db.prepare("SELECT id FROM users WHERE email='client@trade4cash.test'").get());
  if (!db.prepare('SELECT 1 FROM accounts WHERE user_id=?').get(id)) {
    const acc = db.prepare("INSERT INTO accounts (user_id,type,platform,leverage) VALUES (?,'standard','web',30)").run(id);
    db.prepare("INSERT INTO transactions (account_id,kind,cents,status) VALUES (?,'deposit',1000000,'approved')").run(acc.lastInsertRowid);
  }
  console.log('\nSave these passwords now. Run the seed again to reset them.');
})();
