// Client flows: KYC, accounts and the account limit, deposits and withdrawals, admin approval, tickets.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, openAccount, addTransaction, errorOf } = require('../helpers');

const balanceOf = async (c, accountId) => (await c('/api/me')).data.accounts.find((a) => a.id === accountId);

describe('KYC flow', () => {
  test('requesting review needs the confirmation box ticked', async (t) => {
    const { as } = await startServer(t);
    const ana = as();
    for (const confirm of [undefined, false, 'yes']) assert.deepEqual((await ana('/api/kyc', { confirm })).data, errorOf('must_accept'));
    assert.equal((await ana('/api/me')).data.user.kyc, 'not_started');
  });

  test('a request moves not_started to pending, and cannot be repeated while pending', async (t) => {
    const { as } = await startServer(t);
    const ana = as();
    assert.equal((await ana('/api/kyc', { confirm: true })).status, 200);
    assert.equal((await ana('/api/me')).data.user.kyc, 'pending');
    const again = await ana('/api/kyc', { confirm: true });
    assert.equal(again.status, 409);
    assert.deepEqual(again.data, errorOf('kyc_locked'));
  });

  test('an admin verifies a pending request; a verified client cannot request again', async (t) => {
    const { as } = await startServer(t);
    const ana = as(), boss = as({ role: 'admin' });
    await ana('/api/kyc', { confirm: true });
    assert.equal((await boss(`/api/admin/kyc/${ana.user.id}`, { status: 'verified' })).status, 200);
    assert.equal((await ana('/api/me')).data.user.kyc, 'verified');
    assert.deepEqual((await ana('/api/kyc', { confirm: true })).data, errorOf('kyc_locked'));
  });

  test('a rejected client can ask again', async (t) => {
    const { as } = await startServer(t);
    const ana = as(), boss = as({ role: 'admin' });
    await ana('/api/kyc', { confirm: true });
    await boss(`/api/admin/kyc/${ana.user.id}`, { status: 'rejected' });
    assert.equal((await ana('/api/me')).data.user.kyc, 'rejected');
    assert.equal((await ana('/api/kyc', { confirm: true })).status, 200);
    assert.equal((await ana('/api/me')).data.user.kyc, 'pending');
  });

  test('an admin can only decide a pending request, once, with verified or rejected', async (t) => {
    const { as } = await startServer(t);
    const ana = as(), bob = as(), boss = as({ role: 'admin' });
    await ana('/api/kyc', { confirm: true });
    assert.deepEqual((await boss(`/api/admin/kyc/${ana.user.id}`, { status: 'approved' })).data, errorOf('invalid_input'));
    assert.deepEqual((await boss(`/api/admin/kyc/${bob.user.id}`, { status: 'verified' })).data, errorOf('already_processed'), 'not pending');
    assert.deepEqual((await boss('/api/admin/kyc/9999', { status: 'verified' })).data, errorOf('already_processed'), 'no such user');
    await boss(`/api/admin/kyc/${ana.user.id}`, { status: 'verified' });
    const twice = await boss(`/api/admin/kyc/${ana.user.id}`, { status: 'rejected' });
    assert.equal(twice.status, 409);
    assert.deepEqual(twice.data, errorOf('already_processed'));
    assert.equal((await ana('/api/me')).data.user.kyc, 'verified');
  });
});

describe('opening accounts and the account limit', () => {
  test('a client opens an account with a type, platform and leverage, starting at zero', async (t) => {
    const { as } = await startServer(t);
    const ana = as();
    assert.equal((await ana('/api/accounts', { type: 'raw', platform: 'desktop', leverage: 100 })).status, 200);
    const [account] = (await ana('/api/me')).data.accounts;
    assert.deepEqual({ type: account.type, platform: account.platform, leverage: account.leverage, balance: account.balance, held: account.held },
      { type: 'raw', platform: 'desktop', leverage: 100, balance: 0, held: 0 });
  });

  test('opening an account does not need verification', async (t) => {
    const { as } = await startServer(t);
    assert.equal((await as({ kyc: 'not_started' })('/api/accounts', { type: 'standard', platform: 'web', leverage: 30 })).status, 200);
  });

  test('leverage must be a single value, not an array or boolean', async (t) => {
    const { as } = await startServer(t);
    const ana = as();
    for (const leverage of [[30], ['30'], true]) {
      assert.deepEqual((await ana('/api/accounts', { type: 'standard', platform: 'web', leverage })).data, errorOf('invalid_input'), JSON.stringify(leverage));
    }
  });

  test('leverage may arrive as a string from the form', async (t) => {
    const { as } = await startServer(t);
    assert.equal((await as()('/api/accounts', { type: 'standard', platform: 'web', leverage: '50' })).status, 200);
  });

  test('anything outside the lists is invalid_input', async (t) => {
    const { as } = await startServer(t);
    const ana = as();
    for (const body of [
      { type: 'gold', platform: 'web', leverage: 30 }, { type: 'raw', platform: 'mobile', leverage: 30 },
      { type: 'raw', platform: 'web', leverage: 500 }, { type: 'raw', platform: 'web' }, {},
    ]) assert.deepEqual((await ana('/api/accounts', body)).data, errorOf('invalid_input'), JSON.stringify(body));
    assert.equal((await ana('/api/me')).data.accounts.length, 0);
  });

  test('a client can hold five accounts; the sixth is 409 account_limit', async (t) => {
    const { as } = await startServer(t);
    const ana = as();
    for (let i = 0; i < 5; i++) assert.equal((await ana('/api/accounts', { type: 'standard', platform: 'web', leverage: 30 })).status, 200);
    const sixth = await ana('/api/accounts', { type: 'standard', platform: 'web', leverage: 30 });
    assert.equal(sixth.status, 409);
    assert.deepEqual(sixth.data, errorOf('account_limit'));
    assert.equal((await ana('/api/me')).data.accounts.length, 5);
  });

  test('a client only sees their own accounts', async (t) => {
    const { as, db } = await startServer(t);
    const ana = as(), bob = as();
    openAccount(db, bob.user.id);
    assert.deepEqual((await ana('/api/me')).data.accounts, []);
  });
});

describe('deposits and withdrawals', () => {
  const setup = async (t, { kyc = 'verified', cents = 0 } = {}) => {
    const ctx = await startServer(t);
    const ana = ctx.as({ kyc });
    const accountId = openAccount(ctx.db, ana.user.id);
    if (cents) addTransaction(ctx.db, accountId, 'deposit', cents);
    return { ...ctx, ana, accountId };
  };

  test('funding needs approved verification (403 kyc_required)', async (t) => {
    for (const kyc of ['not_started', 'pending', 'rejected']) {
      const { ana, accountId } = await setup(t, { kyc });
      const res = await ana('/api/transactions', { accountId, kind: 'deposit', amount: '100' });
      assert.equal(res.status, 403, kyc);
      assert.deepEqual(res.data, errorOf('kyc_required'));
    }
  });

  test('a deposit request is pending and does not change the balance', async (t) => {
    const { ana, accountId, db } = await setup(t);
    assert.equal((await ana('/api/transactions', { accountId, kind: 'deposit', amount: '500.10' })).status, 200);
    assert.deepEqual({ ...db.prepare('SELECT kind,cents,status FROM transactions').get() }, { kind: 'deposit', cents: 50010, status: 'pending' });
    assert.equal((await balanceOf(ana, accountId)).balance, 0);
  });

  test('amounts are 1.00 to 1,000,000.00 with up to two decimals, stored as integer cents', async (t) => {
    const { ana, accountId, db } = await setup(t);
    for (const amount of ['-5', '0', '0.99', '1.234', '1e3', '1e9', '1,000', 'abc', '', ' 5', '5.', '.5', '1000000.01', '10000000', 1e-7, null]) {
      const res = await ana('/api/transactions', { accountId, kind: 'deposit', amount });
      assert.equal(res.status, 400, String(amount));
      assert.deepEqual(res.data, errorOf('invalid_amount'));
    }
    for (const [amount, cents] of [['1', 100], ['1.5', 150], [5.5, 550], ['0019.99', 1999], [1000000, 100000000], ['1000000.00', 100000000], ['0.10', null]]) {
      const res = await ana('/api/transactions', { accountId, kind: 'deposit', amount });
      if (cents === null) { assert.equal(res.status, 400, `${amount} is under the minimum`); continue; }
      assert.equal(res.status, 200, String(amount));
      assert.equal(db.prepare('SELECT cents FROM transactions ORDER BY id DESC LIMIT 1').get().cents, cents);
    }
    assert.ok(db.prepare('SELECT cents FROM transactions').all().every((r) => Number.isInteger(r.cents)));
  });

  test('account id and amount must be a single string or number, not an array, object or boolean', async (t) => {
    const { ana, accountId, db } = await setup(t, { cents: 10000 });
    for (const amount of [['5'], [5], { value: '5' }, true]) {
      assert.deepEqual((await ana('/api/transactions', { accountId, kind: 'deposit', amount })).data, errorOf('invalid_amount'), JSON.stringify(amount));
    }
    for (const id of [[accountId], { id: accountId }, true]) {
      assert.deepEqual((await ana('/api/transactions', { accountId: id, kind: 'deposit', amount: '5' })).data, errorOf('not_found'), JSON.stringify(id));
    }
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE status='pending'").get().n, 0);
    assert.equal((await ana('/api/transactions', { accountId: String(accountId), kind: 'deposit', amount: 5 })).status, 200, 'string id and number amount still work');
  });

  test('the kind must be deposit or withdrawal', async (t) => {
    const { ana, accountId } = await setup(t);
    assert.deepEqual((await ana('/api/transactions', { accountId, kind: 'transfer', amount: '5' })).data, errorOf('invalid_input'));
  });

  test("another client's account, or a missing one, is 404 not_found", async (t) => {
    const { as, db, ana } = await setup(t);
    const bob = as({ kyc: 'verified' });
    const bobsAccount = openAccount(db, bob.user.id);
    addTransaction(db, bobsAccount, 'deposit', 10000);
    for (const accountId of [bobsAccount, 9999, 'abc', undefined]) {
      const res = await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '1' });
      assert.equal(res.status, 404, String(accountId));
      assert.deepEqual(res.data, errorOf('not_found'));
    }
  });

  test('a withdrawal above the balance is 409 insufficient_funds', async (t) => {
    const { ana, accountId } = await setup(t, { cents: 10000 });
    const res = await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '100.01' });
    assert.equal(res.status, 409);
    assert.deepEqual(res.data, errorOf('insufficient_funds'));
    assert.equal((await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '100' })).status, 200, 'the whole balance is fine');
  });

  test('money is held while a withdrawal is pending', async (t) => {
    const { ana, accountId } = await setup(t, { cents: 50000 });
    await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '400' });
    assert.deepEqual(await balanceOf(ana, accountId).then(({ balance, held }) => ({ balance, held })), { balance: 50000, held: 40000 });
    assert.deepEqual((await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '100.01' })).data, errorOf('insufficient_funds'));
    assert.equal((await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '100' })).status, 200);
  });

  test('pending deposits do not count toward what can be withdrawn', async (t) => {
    const { ana, accountId, db } = await setup(t);
    addTransaction(db, accountId, 'deposit', 50000, 'pending');
    assert.deepEqual((await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '1' })).data, errorOf('insufficient_funds'));
  });

  test('a rejected withdrawal releases the held money; rejected deposits never count', async (t) => {
    const { ana, accountId, as } = await setup(t, { cents: 50000 });
    const boss = as({ role: 'admin' });
    await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '400' });
    await ana('/api/transactions', { accountId, kind: 'deposit', amount: '999' });
    const pending = (await boss('/api/admin/overview')).data.transactions;
    for (const tx of pending) await boss(`/api/admin/transactions/${tx.id}`, { status: 'rejected' });
    const { balance, held } = await balanceOf(ana, accountId);
    assert.deepEqual({ balance, held }, { balance: 50000, held: 0 });
  });

  test('a client sees their own requests, newest first', async (t) => {
    const { ana, accountId, as, db } = await setup(t, { cents: 100 });
    const bob = as({ kyc: 'verified' });
    addTransaction(db, openAccount(db, bob.user.id), 'deposit', 777);
    await ana('/api/transactions', { accountId, kind: 'deposit', amount: '2' });
    const list = (await ana('/api/me')).data.transactions;
    assert.deepEqual(list.map((x) => x.cents), [200, 100]);
  });
});

describe('admin approval', () => {
  const ADMIN_ROUTES = [['GET', '/api/admin/overview'], ['POST', '/api/admin/kyc/1'], ['POST', '/api/admin/transactions/1'], ['POST', '/api/admin/tickets/1']];

  test('signed-out visitors get 401 on every admin route', async (t) => {
    const { client } = await startServer(t);
    for (const [method, path] of ADMIN_ROUTES) {
      const res = method === 'GET' ? await client()(path) : await client()(path, { status: 'approved' });
      assert.equal(res.status, 401, path);
      assert.deepEqual(res.data, errorOf('unauthorized'));
    }
  });

  test('clients, even verified ones, get 403 on every admin route', async (t) => {
    const { as } = await startServer(t);
    const ana = as({ kyc: 'verified' });
    for (const [method, path] of ADMIN_ROUTES) {
      const res = method === 'GET' ? await ana(path) : await ana(path, { status: 'approved' });
      assert.equal(res.status, 403, path);
      assert.deepEqual(res.data, errorOf('forbidden'));
    }
  });

  test('a client cannot approve their own deposit', async (t) => {
    const { as, db } = await startServer(t);
    const ana = as({ kyc: 'verified' });
    const accountId = openAccount(db, ana.user.id);
    await ana('/api/transactions', { accountId, kind: 'deposit', amount: '100' });
    assert.equal((await ana('/api/admin/transactions/1', { status: 'approved' })).status, 403);
    assert.equal((await balanceOf(ana, accountId)).balance, 0);
  });

  test("an admin's approval credits a deposit and debits a withdrawal", async (t) => {
    const { as, db } = await startServer(t);
    const ana = as({ kyc: 'verified' }), boss = as({ role: 'admin' });
    const accountId = openAccount(db, ana.user.id);
    await ana('/api/transactions', { accountId, kind: 'deposit', amount: '500.10' });
    const [deposit] = (await boss('/api/admin/overview')).data.transactions;
    assert.equal((await boss(`/api/admin/transactions/${deposit.id}`, { status: 'approved' })).status, 200);
    assert.equal((await balanceOf(ana, accountId)).balance, 50010);
    await ana('/api/transactions', { accountId, kind: 'withdrawal', amount: '0010.10' });
    const [withdrawal] = (await boss('/api/admin/overview')).data.transactions;
    await boss(`/api/admin/transactions/${withdrawal.id}`, { status: 'approved' });
    assert.deepEqual(await balanceOf(ana, accountId).then(({ balance, held }) => ({ balance, held })), { balance: 49000, held: 0 });
  });

  test('a transaction is decided once: a second decision is 409 already_processed', async (t) => {
    const { as, db } = await startServer(t);
    const ana = as({ kyc: 'verified' }), boss = as({ role: 'admin' });
    const id = addTransaction(db, openAccount(db, ana.user.id), 'deposit', 1000, 'pending');
    await boss(`/api/admin/transactions/${id}`, { status: 'approved' });
    for (const status of ['approved', 'rejected']) {
      const res = await boss(`/api/admin/transactions/${id}`, { status });
      assert.equal(res.status, 409);
      assert.deepEqual(res.data, errorOf('already_processed'));
    }
    assert.deepEqual((await boss('/api/admin/transactions/9999', { status: 'approved' })).data, errorOf('already_processed'), 'missing');
    assert.equal(db.prepare('SELECT status FROM transactions WHERE id=?').get(id).status, 'approved');
  });

  test('the decision must be approved or rejected', async (t) => {
    const { as, db } = await startServer(t);
    const boss = as({ role: 'admin' });
    const id = addTransaction(db, openAccount(db, as().user.id), 'deposit', 1000, 'pending');
    for (const status of ['pending', 'APPROVED', undefined]) {
      assert.deepEqual((await boss(`/api/admin/transactions/${id}`, { status })).data, errorOf('invalid_input'));
    }
  });

  test('approving a withdrawal larger than the balance is refused', async (t) => {
    const { as, db } = await startServer(t);
    const boss = as({ role: 'admin' });
    const accountId = openAccount(db, as().user.id);
    addTransaction(db, accountId, 'deposit', 1000);
    const first = addTransaction(db, accountId, 'withdrawal', 800, 'pending');
    const second = addTransaction(db, accountId, 'withdrawal', 800, 'pending'); // e.g. made before the first was held
    assert.equal((await boss(`/api/admin/transactions/${first}`, { status: 'approved' })).status, 200);
    const res = await boss(`/api/admin/transactions/${second}`, { status: 'approved' });
    assert.equal(res.status, 409);
    assert.deepEqual(res.data, errorOf('insufficient_funds'));
    assert.equal((await boss(`/api/admin/transactions/${second}`, { status: 'rejected' })).status, 200, 'it can still be rejected');
  });

  test('the overview lists clients, pending transactions only, tickets unanswered first, and leads', async (t) => {
    const { as, db, client } = await startServer(t);
    const ana = as({ kyc: 'verified', name: 'Ana Client' }), boss = as({ role: 'admin' });
    const accountId = openAccount(db, ana.user.id);
    addTransaction(db, accountId, 'deposit', 100);
    const pendingId = addTransaction(db, accountId, 'deposit', 200, 'pending');
    await ana('/api/tickets', { subject: 'First one', message: 'hello there' });
    await ana('/api/tickets', { subject: 'Second one', message: 'hello there' });
    await boss('/api/admin/tickets/2', { reply: 'Answered' });
    await client()('/api/contact', { name: 'Lead', email: 'lead@example.com', message: 'hello there' });
    const o = (await boss('/api/admin/overview')).data;
    assert.deepEqual(o.clients.map((c) => c.name), ['Ana Client'], 'admins are not listed');
    assert.equal(o.clients[0].password, undefined, 'no password hashes');
    assert.deepEqual(o.transactions.map((x) => [x.id, x.name, x.email]), [[pendingId, 'Ana Client', ana.user.email]]);
    assert.deepEqual(o.tickets.map((k) => k.subject), ['First one', 'Second one']);
    assert.deepEqual(o.leads.map((l) => l.email), ['lead@example.com']);
  });
});

describe('tickets', () => {
  test('a client sends a ticket and sees only their own', async (t) => {
    const { as } = await startServer(t);
    const ana = as(), bob = as();
    assert.equal((await ana('/api/tickets', { subject: 'Need help', message: 'How do I deposit?' })).status, 200);
    await bob('/api/tickets', { subject: 'Other', message: 'Something else' });
    const mine = (await ana('/api/me')).data.tickets;
    assert.deepEqual(mine.map((k) => [k.subject, k.message, k.reply]), [['Need help', 'How do I deposit?', null]]);
  });

  test('subject 3-120 and message 5-2000 characters', async (t) => {
    const { as } = await startServer(t);
    const ana = as();
    for (const body of [{ subject: 'ab', message: 'hello there' }, { subject: 'x'.repeat(121), message: 'hello there' },
      { subject: 'Help', message: 'hey' }, { subject: 'Help', message: 'x'.repeat(2001) }, { subject: 'Help' }]) {
      assert.deepEqual((await ana('/api/tickets', body)).data, errorOf('invalid_input'), JSON.stringify(body).slice(0, 60));
    }
  });

  test('an admin reply is shown to the client', async (t) => {
    const { as } = await startServer(t);
    const ana = as(), boss = as({ role: 'admin' });
    await ana('/api/tickets', { subject: 'Need help', message: 'How do I deposit?' });
    const [ticket] = (await boss('/api/admin/overview')).data.tickets;
    assert.equal((await boss(`/api/admin/tickets/${ticket.id}`, { reply: '  Use the Funding page.  ' })).status, 200);
    assert.equal((await ana('/api/me')).data.tickets[0].reply, 'Use the Funding page.');
  });

  test('a reply needs 2-2000 characters and an existing ticket', async (t) => {
    const { as } = await startServer(t);
    const ana = as(), boss = as({ role: 'admin' });
    await ana('/api/tickets', { subject: 'Need help', message: 'How do I deposit?' });
    assert.deepEqual((await boss('/api/admin/tickets/1', { reply: 'x' })).data, errorOf('invalid_input'));
    const missing = await boss('/api/admin/tickets/9999', { reply: 'Hello' });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.data, errorOf('not_found'));
  });

  test('ten tickets per client per hour, then 429; other clients are not affected', async (t) => {
    const { as } = await startServer(t);
    const ana = as(), bob = as();
    for (let i = 0; i < 10; i++) assert.equal((await ana('/api/tickets', { subject: `Ticket ${i}`, message: 'hello there' })).status, 200);
    assert.equal((await ana('/api/tickets', { subject: 'One more', message: 'hello there' })).status, 429);
    assert.equal((await bob('/api/tickets', { subject: 'Mine', message: 'hello there' })).status, 200);
  });

  test('the contact form stores a lead; five per visitor per hour', async (t) => {
    const { client, db } = await startServer(t);
    const lead = { name: 'Ana', email: 'Ana@Example.com', message: 'hello there' };
    for (let i = 0; i < 5; i++) assert.equal((await client()('/api/contact', lead)).status, 200);
    assert.equal((await client()('/api/contact', lead)).status, 429);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 5);
    assert.equal(db.prepare('SELECT email FROM leads LIMIT 1').get().email, 'ana@example.com');
  });
});
