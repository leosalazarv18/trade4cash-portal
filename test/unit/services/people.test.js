// services/users.js, kyc.js, tickets.js, leads.js and admin.js on an in-memory database.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const users = require('../../../src/services/users');
const kyc = require('../../../src/services/kyc');
const tickets = require('../../../src/services/tickets');
const leads = require('../../../src/services/leads');
const admin = require('../../../src/services/admin');
const auth = require('../../../src/auth');
const { AppError } = require('../../../src/errors');
const { memoryDb, insertUser, openAccount, addTransaction, PASSWORD } = require('../../helpers');

const code = (c) => (e) => e instanceof AppError && e.code === c;
const rejects = (p, c) => assert.rejects(p, code(c));
const NEW = { name: 'Ana Test', email: 'Ana@Example.com', country: 'Chile', password: PASSWORD, acceptDemo: true };

describe('users.register', () => {
  test('stores a client with a hashed password and returns the id', async () => {
    const db = memoryDb();
    const id = await users.register(db, NEW);
    const row = db.prepare('SELECT * FROM users WHERE id=?').get(id);
    assert.deepEqual([row.email, row.role, row.kyc], ['ana@example.com', 'client', 'not_started']);
    assert.equal(await auth.verifyPassword(PASSWORD, row.password), true);
  });
  test('validates in order: name, email, country, password, acceptance, then uniqueness', async () => {
    const db = memoryDb();
    await rejects(users.register(db, { ...NEW, name: 'A', email: 'bad', password: 'x' }), 'invalid_input');
    await rejects(users.register(db, { ...NEW, email: 'not-an-email', password: 'x' }), 'invalid_email');
    await rejects(users.register(db, { ...NEW, country: '', password: 'x' }), 'invalid_input');
    await rejects(users.register(db, { ...NEW, password: 'x', acceptDemo: false }), 'weak_password');
    await rejects(users.register(db, { ...NEW, acceptDemo: 'true' }), 'must_accept');
    await users.register(db, NEW);
    await rejects(users.register(db, { ...NEW, email: 'ana@example.com' }), 'email_taken');
  });
});

describe('users.checkCredentials', () => {
  test('returns the id for the right password, any email case', async () => {
    const db = memoryDb();
    const id = await users.register(db, NEW);
    assert.equal(await users.checkCredentials(db, { email: 'ANA@example.com', password: PASSWORD }), id);
  });
  test('wrong password, unknown email and a non-string password are all bad_credentials', async () => {
    const db = memoryDb();
    await users.register(db, NEW);
    await rejects(users.checkCredentials(db, { email: 'ana@example.com', password: 'nope-nope-nope' }), 'bad_credentials');
    await rejects(users.checkCredentials(db, { email: 'nobody@example.com', password: PASSWORD }), 'bad_credentials');
    await rejects(users.checkCredentials(db, { email: 'ana@example.com', password: 42 }), 'bad_credentials');
    await rejects(users.checkCredentials(db, { email: 'bad', password: PASSWORD }), 'invalid_input');
  });
  test('only the first 128 characters of a password are compared', async () => {
    const db = memoryDb();
    await users.register(db, { ...NEW, password: 'p'.repeat(128) });
    assert.ok(await users.checkCredentials(db, { email: NEW.email, password: `${'p'.repeat(128)}extra` }));
  });
});

describe('users.changePassword', () => {
  test('needs the current password, sets the new one and ends every session', async () => {
    const db = memoryDb();
    const id = await users.register(db, NEW);
    auth.createSession(db, id);
    auth.createSession(db, id);
    await rejects(users.changePassword(db, id, { current: 'wrong-password', next: 'another-password-2' }), 'wrong_password');
    await rejects(users.changePassword(db, id, { current: undefined, next: 'another-password-2' }), 'wrong_password');
    await rejects(users.changePassword(db, id, { current: PASSWORD, next: 'short' }), 'weak_password');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 2, 'failed attempts end nothing');
    await users.changePassword(db, id, { current: PASSWORD, next: 'another-password-2' });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
    assert.ok(await users.checkCredentials(db, { email: NEW.email, password: 'another-password-2' }));
  });
});

describe('kyc.request', () => {
  test('moves not_started or rejected to pending', () => {
    for (const status of ['not_started', 'rejected']) {
      const db = memoryDb();
      const u = insertUser(db, { kyc: status });
      kyc.request(db, { id: u.id, kyc: status }, { confirm: true });
      assert.equal(db.prepare('SELECT kyc FROM users').get().kyc, 'pending');
    }
  });
  test('is locked while pending or verified, checked before the confirmation', () => {
    for (const status of ['pending', 'verified']) {
      const db = memoryDb();
      const u = insertUser(db, { kyc: status });
      assert.throws(() => kyc.request(db, { id: u.id, kyc: status }, { confirm: false }), code('kyc_locked'));
    }
  });
  test('needs confirm === true', () => {
    const db = memoryDb();
    const u = insertUser(db);
    assert.throws(() => kyc.request(db, { id: u.id, kyc: 'not_started' }, { confirm: 'true' }), code('must_accept'));
  });
});

describe('tickets and leads', () => {
  test('tickets.create trims and validates; listForUser is per user, newest first', () => {
    const db = memoryDb();
    const a = insertUser(db), b = insertUser(db);
    tickets.create(db, a.id, { subject: ' First ', message: ' hello there ' });
    tickets.create(db, a.id, { subject: 'Second', message: 'hello there' });
    tickets.create(db, b.id, { subject: 'Other', message: 'hello there' });
    assert.deepEqual(tickets.listForUser(db, a.id).map((k) => [k.subject, k.message]), [['Second', 'hello there'], ['First', 'hello there']]);
    assert.throws(() => tickets.create(db, a.id, { subject: 'ab', message: 'hello there' }), code('invalid_input'));
    assert.throws(() => tickets.create(db, a.id, { subject: 'Fine', message: 'hey' }), code('invalid_input'));
  });
  test('leads.create stores a lower-cased email and validates', () => {
    const db = memoryDb();
    leads.create(db, { name: 'Ana', email: 'A@B.co', message: 'hello there' });
    assert.equal(db.prepare('SELECT email FROM leads').get().email, 'a@b.co');
    assert.throws(() => leads.create(db, { name: 'A', email: 'a@b.co', message: 'hello there' }), code('invalid_input'));
    assert.throws(() => leads.create(db, { name: 'Ana', email: 'not-an-email', message: 'hello there' }), code('invalid_email'));
    assert.throws(() => leads.create(db, { name: 'Ana', email: 'a@b.co', message: 'hi' }), code('invalid_input'));
  });
});

describe('admin', () => {
  test('decideKyc only decides pending users, with verified or rejected', () => {
    const db = memoryDb();
    const p = insertUser(db, { kyc: 'pending' }), n = insertUser(db);
    assert.throws(() => admin.decideKyc(db, p.id, { status: 'approved' }), code('invalid_input'));
    assert.throws(() => admin.decideKyc(db, n.id, { status: 'verified' }), code('already_processed'));
    admin.decideKyc(db, p.id, { status: 'rejected' });
    assert.equal(db.prepare('SELECT kyc FROM users WHERE id=?').get(p.id).kyc, 'rejected');
    assert.throws(() => admin.decideKyc(db, p.id, { status: 'verified' }), code('already_processed'));
  });
  test('decideTransaction approves or rejects a pending transaction once', () => {
    const db = memoryDb();
    const acc = openAccount(db, insertUser(db).id);
    const dep = addTransaction(db, acc, 'deposit', 500, 'pending');
    assert.throws(() => admin.decideTransaction(db, dep, { status: 'maybe' }), code('invalid_input'));
    admin.decideTransaction(db, dep, { status: 'approved' });
    assert.throws(() => admin.decideTransaction(db, dep, { status: 'rejected' }), code('already_processed'));
    assert.throws(() => admin.decideTransaction(db, 999, { status: 'approved' }), code('already_processed'));
    assert.equal(db.prepare('SELECT status FROM transactions WHERE id=?').get(dep).status, 'approved');
  });
  test('an approved withdrawal may not take the balance below zero; a rejection always works', () => {
    const db = memoryDb();
    const acc = openAccount(db, insertUser(db).id);
    addTransaction(db, acc, 'deposit', 500);
    const w = addTransaction(db, acc, 'withdrawal', 501, 'pending');
    assert.throws(() => admin.decideTransaction(db, w, { status: 'approved' }), code('insufficient_funds'));
    admin.decideTransaction(db, w, { status: 'rejected' });
    const ok = addTransaction(db, acc, 'withdrawal', 500, 'pending');
    admin.decideTransaction(db, ok, { status: 'approved' });
  });
  test('approving a pending deposit is what makes it count', () => {
    const db = memoryDb();
    const acc = openAccount(db, insertUser(db).id);
    const dep = addTransaction(db, acc, 'deposit', 500, 'pending');
    const before = db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE status='approved'").get().n;
    admin.decideTransaction(db, dep, { status: 'approved' });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE status='approved'").get().n, before + 1);
  });
  test('replyTicket trims, validates and needs an existing ticket', () => {
    const db = memoryDb();
    const u = insertUser(db);
    tickets.create(db, u.id, { subject: 'Help', message: 'hello there' });
    admin.replyTicket(db, 1, { reply: ' Done. ' });
    assert.equal(db.prepare('SELECT reply FROM tickets').get().reply, 'Done.');
    assert.throws(() => admin.replyTicket(db, 1, { reply: 'x' }), code('invalid_input'));
    assert.throws(() => admin.replyTicket(db, 2, { reply: 'Done.' }), code('not_found'));
  });
  test('overview: clients only, pending transactions oldest first, unanswered tickets first, last 100 leads', () => {
    const db = memoryDb();
    insertUser(db, { role: 'admin', name: 'Boss' });
    const a = insertUser(db, { name: 'Ana' });
    const acc = openAccount(db, a.id);
    addTransaction(db, acc, 'deposit', 1);
    const p1 = addTransaction(db, acc, 'deposit', 2, 'pending');
    const p2 = addTransaction(db, acc, 'withdrawal', 1, 'pending');
    tickets.create(db, a.id, { subject: 'Old', message: 'hello there' });
    tickets.create(db, a.id, { subject: 'New', message: 'hello there' });
    admin.replyTicket(db, 2, { reply: 'ok' });
    for (let i = 0; i < 101; i++) leads.create(db, { name: 'Lead', email: `l${i}@b.co`, message: 'hello there' });
    const o = admin.overview(db);
    assert.deepEqual(o.clients.map((c) => c.name), ['Ana']);
    assert.ok(!('password' in o.clients[0]));
    assert.deepEqual(o.transactions.map((x) => x.id), [p1, p2]);
    assert.equal(o.transactions[0].name, 'Ana');
    assert.deepEqual(o.tickets.map((k) => k.subject), ['Old', 'New']);
    assert.equal(o.leads.length, 100);
    assert.equal(o.leads[0].email, 'l100@b.co');
  });
});
