'use strict';
// Balances of the Steam and Epic accounts: reading the stores' answers and the service.
const test = require('node:test'),
  assert = require('node:assert/strict');
const w = require('../src/wallets.cjs');
const { Wallets } = require('../src/main/wallets.cjs');

const plain = s => s.replace(/\s/g, ' ');

test('Steam wallet: minor units and the currency code; no wallet → nothing', () => {
  assert.deepEqual(
    w.parseSteamWallet({
      response: { has_wallet: true, balance: '400500', delayed_balance: '0', currency_code: 37 },
    }),
    { balance: { amount: 400500, currency: 'KZT' }, pending: null }
  );
  assert.deepEqual(
    w.parseSteamWallet({
      response: { has_wallet: true, balance: '1250', delayed_balance: '300', currency_code: 1 },
    }),
    { balance: { amount: 1250, currency: 'USD' }, pending: { amount: 300, currency: 'USD' } }
  );
  assert.equal(w.parseSteamWallet({ response: { has_wallet: false } }), null);
  assert.equal(
    w.parseSteamWallet({ response: { has_wallet: true, balance: '5', currency_code: 999 } }),
    null
  );
  assert.equal(w.parseSteamWallet(null), null);
});

test('Epic wallet: only when Epic has it active; rewards with the pending and expiring part', () => {
  assert.deepEqual(
    w.parseEpicWallet({ isActive: true, currency: 'UAH', walletBalance: { amount: 15000, currency: 'UAH' } }),
    { balance: { amount: 15000, currency: 'UAH' } }
  );
  assert.equal(w.parseEpicWallet({ isActive: false, walletBalance: { amount: 0, currency: 'UAH' } }), null);
  const r = w.parseEpicRewards({
    totalAvailableBalance: { amount: 2000, currency: 'USD' },
    totalPendingBalance: { amount: 0, currency: 'USD' },
    soonestExpiringBalance: { amount: 500, currency: 'USD' },
    expirationDate: '2027-03-01T00:00:00.000Z',
  });
  assert.deepEqual(r, {
    balance: { amount: 2000, currency: 'USD' },
    pending: null,
    expiring: { amount: 500, currency: 'USD' },
    expiresAt: Date.parse('2027-03-01T00:00:00.000Z'),
  });
  assert.equal(w.parseEpicRewards({}), null);
});

test('money text: whole amounts without kopecks, the rest with them', () => {
  assert.equal(plain(w.formatMoney({ amount: 400500, currency: 'KZT' }, 'ru')), '4 005 ₸');
  assert.equal(w.formatMoney({ amount: 1250, currency: 'USD' }, 'en'), '$12.50');
  assert.equal(w.formatMoney({ amount: 1200, currency: 'USD' }, 'en'), '$12');
  assert.equal(w.formatMoney(null), '');
});

function service(connected) {
  const ctx = {
    accounts: { connected: p => connected.filter(a => a.provider === p) },
    hub: { publish() {} },
  };
  return new Wallets(ctx);
}

test('service: balances per account; a failed read keeps the last one, a gone account is dropped', async () => {
  const steam = { provider: 'steam', key: 'steam:1', id: '1' };
  const epic = { provider: 'epic', key: 'epic:a', id: 'a' };
  const s = service([steam, epic]);
  let fail = false;
  s.steam = async () => {
    if (fail) throw Error('HTTP 500');
    return { wallet: { balance: { amount: 400500, currency: 'KZT' }, pending: null }, rewards: null };
  };
  s.epic = async () => ({
    wallet: null,
    rewards: { balance: { amount: 2000, currency: 'USD' }, pending: null },
  });
  let snap = await s.refresh();
  assert.equal(plain(snap['steam:1'].wallet), '4 005 ₸');
  assert.equal(snap['epic:a'].wallet, '');
  assert.ok(snap['epic:a'].rewards);
  fail = true;
  snap = await s.refresh();
  assert.equal(plain(snap['steam:1'].wallet), '4 005 ₸');
  assert.equal(snap['steam:1'].error, 'HTTP 500');
  s.ctx.accounts.connected = p => (p === 'epic' ? [epic] : []);
  snap = await s.refresh();
  assert.deepEqual(Object.keys(snap), ['epic:a']);
});

test('service: parallel refreshes share one run', async () => {
  const s = service([{ provider: 'steam', key: 'steam:1', id: '1' }]);
  let calls = 0;
  s.steam = async () => {
    calls++;
    return { wallet: null, rewards: null };
  };
  await Promise.all([s.refresh(), s.refresh()]);
  assert.equal(calls, 1);
});

test('service: Epic — the wallet may be missing, the rewards still count', async () => {
  const s = service([]);
  s.ctx.accounts.tokens = { accessToken: async () => 'tok' };
  s.ctx.publicFetch = async url =>
    url.endsWith('wallet/balance')
      ? { ok: false, status: 404 }
      : { ok: true, json: async () => ({ totalAvailableBalance: { amount: 700, currency: 'EUR' } }) };
  const x = await s.epic({ id: 'a' });
  assert.equal(x.wallet, null);
  assert.deepEqual(x.rewards.balance, { amount: 700, currency: 'EUR' });
  s.ctx.publicFetch = async () => ({ ok: false, status: 401 });
  await assert.rejects(s.epic({ id: 'a' }), /HTTP 401/);
});

test('service: empty Epic Rewards are hidden next to a wallet, shown when they are all there is', async () => {
  const s = service([{ provider: 'epic', key: 'epic:a', id: 'a' }]);
  const zero = { balance: { amount: 0, currency: 'USD' }, pending: null };
  s.epic = async () => ({ wallet: { balance: { amount: 0, currency: 'UAH' } }, rewards: zero });
  assert.equal((await s.refresh())['epic:a'].rewards, '');
  s.epic = async () => ({ wallet: null, rewards: zero });
  assert.notEqual((await s.refresh())['epic:a'].rewards, '');
});
