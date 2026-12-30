// services/transactions.js and services/accounts.js: the ledger and accounts, on an in-memory database.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const transactions = require('../../../src/services/transactions');
const accounts = require('../../../src/services/accounts');
const { AppError } = require('../../../src/errors');
const { memoryDb, insertUser, openAccount, addTransaction } = require('../../helpers');

const code = (c) => (e) => e instanceof AppError && e.code === c;
const setup = (kyc = 'verified') => {
  const db = memoryDb();
  const user = insertUser(db, { kyc });
  return { db, user: { ...user, kyc }, accountId: openAccount(db, user.id) };
};

describe('transactions.balance', () => {
  test('approved deposits minus approved withdrawals; held is pending withdrawals', () => {
    const { db, accountId } = setup();
    addTransaction(db, accountId, 'deposit', 10000);
    addTransaction(db, accountId, 'deposit', 5000, 'pending');
    addTransaction(db, accountId, 'deposit', 7000, 'rejected');
    addTransaction(db, accountId, 'withdrawal', 2500);
    addTransaction(db, accountId, 'withdrawal', 1000, 'pending');
    addTransaction(db, accountId, 'withdrawal', 900, 'rejected');
    assert.deepEqual({ ...transactions.balance(db, accountId) }, { balance: 7500, held: 1000 });
  });
  test('an account with no transactions has zero, as integers', () => {
    const { db, accountId } = setup();
    const b = transactions.balance(db, accountId);
    assert.deepEqual({ ...b }, { balance: 0, held: 0 });
    assert.ok(Number.isInteger(b.balance) && Number.isInteger(b.held));
  });
  test('only counts its own account', () => {
    const { db, accountId, user } = setup();
    addTransaction(db, openAccount(db, user.id), 'deposit', 999);
    assert.equal(transactions.balance(db, accountId).balance, 0);
  });
});

describe('transactions.request', () => {
  test('creates a pending row in integer cents', () => {
    const { db, user, accountId } = setup();
    transactions.request(db, user, { accountId, kind: 'deposit', amount: '12.34' });
    assert.deepEqual({ ...db.prepare('SELECT account_id,kind,cents,status FROM transactions').get() }, { account_id: accountId, kind: 'deposit', cents: 1234, status: 'pending' });
  });
  test('needs a verified user', () => {
    for (const kyc of ['not_started', 'pending', 'rejected']) {
      const { db, user, accountId } = setup(kyc);
      assert.throws(() => transactions.request(db, user, { accountId, kind: 'deposit', amount: '5' }), code('kyc_required'));
    }
  });
  test("refuses other users' and missing accounts", () => {
    const { db, user } = setup();
    const other = insertUser(db);
    for (const accountId of [openAccount(db, other.id), 0, 999, 'x', null]) {
      assert.throws(() => transactions.request(db, user, { accountId, kind: 'deposit', amount: '5' }), code('not_found'));
    }
  });
  test('arrays, objects and booleans are not accepted as an account id or amount', () => {
    const { db, user, accountId } = setup();
    assert.throws(() => transactions.request(db, user, { accountId: [accountId], kind: 'deposit', amount: '5' }), code('not_found'));
    assert.throws(() => transactions.request(db, user, { accountId: true, kind: 'deposit', amount: '5' }), code('not_found'));
    assert.throws(() => transactions.request(db, user, { accountId, kind: 'deposit', amount: ['5'] }), code('invalid_amount'));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transactions').get().n, 0);
  });
  test('accepts a numeric string account id', () => {
    const { db, user, accountId } = setup();
    transactions.request(db, user, { accountId: String(accountId), kind: 'deposit', amount: '5' });
  });
  test('validates kind and amount', () => {
    const { db, user, accountId } = setup();
    assert.throws(() => transactions.request(db, user, { accountId, kind: 'gift', amount: '5' }), code('invalid_input'));
    for (const amount of ['0.99', '1000000.01', '1.001', '-1', 'abc', undefined]) {
      assert.throws(() => transactions.request(db, user, { accountId, kind: 'deposit', amount }), code('invalid_amount'), String(amount));
    }
    transactions.request(db, user, { accountId, kind: 'deposit', amount: '1000000' });
    transactions.request(db, user, { accountId, kind: 'deposit', amount: '1.00' });
  });
  test('cents are exact for amounts that are inexact as floats', () => {
    const { db, user, accountId } = setup();
    for (const amount of ['1.29', '1.15', '4.35', '1005.07', '999999.99']) transactions.request(db, user, { accountId, kind: 'deposit', amount });
    assert.deepEqual(db.prepare('SELECT cents FROM transactions ORDER BY id').all().map((r) => r.cents), [129, 115, 435, 100507, 99999999]);
  });
  test('a withdrawal may not exceed balance minus what is already held', () => {
    const { db, user, accountId } = setup();
    addTransaction(db, accountId, 'deposit', 1000);
    addTransaction(db, accountId, 'withdrawal', 600, 'pending');
    assert.throws(() => transactions.request(db, user, { accountId, kind: 'withdrawal', amount: '4.01' }), code('insufficient_funds'));
    transactions.request(db, user, { accountId, kind: 'withdrawal', amount: '4.00' });
    assert.throws(() => transactions.request(db, user, { accountId, kind: 'withdrawal', amount: '1' }), code('insufficient_funds'));
  });
  test('a deposit has no balance check', () => {
    const { db, user, accountId } = setup();
    transactions.request(db, user, { accountId, kind: 'deposit', amount: '1000000' });
  });
});

describe('transactions.listForUser', () => {
  test("lists only the user's transactions, newest first, at most 100", () => {
    const { db, user, accountId } = setup();
    const other = insertUser(db);
    addTransaction(db, openAccount(db, other.id), 'deposit', 1);
    for (let i = 1; i <= 105; i++) addTransaction(db, accountId, 'deposit', i);
    const list = transactions.listForUser(db, user.id);
    assert.equal(list.length, 100);
    assert.equal(list[0].cents, 105);
    assert.ok(list.every((x) => x.account_id === accountId));
  });
});

describe('accounts', () => {
  test('open validates type, platform and leverage, and listForUser adds balance and held', () => {
    const { db, user } = setup();
    accounts.open(db, user.id, { type: 'raw', platform: 'desktop', leverage: '100' });
    const list = accounts.listForUser(db, user.id);
    assert.equal(list.length, 2);
    assert.deepEqual([list[1].type, list[1].platform, list[1].leverage, list[1].balance, list[1].held], ['raw', 'desktop', 100, 0, 0]);
    for (const bad of [{ type: 'x', platform: 'web', leverage: 30 }, { type: 'raw', platform: 'x', leverage: 30 }, { type: 'raw', platform: 'web', leverage: 25 }]) {
      assert.throws(() => accounts.open(db, user.id, bad), code('invalid_input'));
    }
  });
  test('five accounts at most', () => {
    const { db, user } = setup();
    for (let i = 0; i < 4; i++) accounts.open(db, user.id, { type: 'standard', platform: 'web', leverage: 10 });
    assert.throws(() => accounts.open(db, user.id, { type: 'standard', platform: 'web', leverage: 10 }), code('account_limit'));
  });
  test('listForUser shows each account its own ledger balance', () => {
    const { db, user, accountId } = setup();
    const second = openAccount(db, user.id);
    addTransaction(db, accountId, 'deposit', 100);
    addTransaction(db, second, 'withdrawal', 0 + 50, 'pending');
    assert.deepEqual(accounts.listForUser(db, user.id).map((a) => [a.balance, a.held]), [[100, 0], [0, 50]]);
  });
});
