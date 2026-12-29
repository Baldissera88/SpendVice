// The cash wallet: sums in minor units, withdrawals with and without what the bank charged, fees,
// counting, trips, statements and what a backup keeps. All names are made up.

import test from 'node:test';
import assert from 'node:assert/strict';

const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)) };
globalThis.window = {};

const { defaultState, migrate } = await import('../www/js/store.js');
const { backupText, readBackup } = await import('../www/js/backup.js');
const { ingest, saveEdit } = await import('../www/js/ingest.js');
const { changeHome, losesAmounts } = await import('../www/js/home-currency.js');
const { sum, inTrip } = await import('../www/js/totals.js');
const {
  applyCash, convertCash, cashRateDates, balance, balances, cashRate, addMoney, countCash, keepCash, spendRest,
  removeEntry, leftover, tripCash, tripCurrency, keptCash, history, looksLikeWithdrawal,
  takeStatementWithdrawals, undoStatementWithdrawals,
} = await import('../www/js/cash.js');

const AT = '2026-06-10T10:00:00.000Z';
const DAY = '2026-06-10';
const ms = (iso) => Date.parse(iso);
const item = (extra = {}) => ({
  id: 'n1', kind: 'cash', pkg: 'com.example.bank', appLabel: 'Sample Bank', postedAt: ms(AT), amount: 500, currency: 'DKK',
  fee: 0, place: '', ...extra,
});

function fresh(home = 'DKK', feePct = 0) {
  const s = defaultState();
  Object.assign(s.settings, { home, feePct });
  // Units per 1 DKK.
  s.rates = { DKK: { [DAY]: { SEK: 1.6, EUR: 0.134, THB: 5 } } };
  return s;
}
const buy = (s, amount, currency, at = AT, extra = {}) => saveEdit(s, null, {
  at, merchant: 'Market Stall', category: 'dining', amount, currency, note: '', paidWith: 'cash', ...extra,
});

test('a withdrawal becomes cash, never a purchase, and only once', () => {
  const s = fresh();
  ingest(s, [item()]);
  assert.deepEqual(s.purchases, []);
  assert.equal(balance(s, 'DKK'), 500);
  const [e] = s.cash.entries;
  assert.deepEqual([e.source, e.home, e.homeSource, e.tripId], ['atm', 500, 'same', null]);
  // The same item again after a failed save.
  applyCash(s, item());
  assert.equal(s.cash.entries.length, 1);
  assert.equal(applyCash(s, item({ id: 'bad', amount: 0 })).entry, null);
  assert.equal(applyCash(s, item({ id: 'bad', currency: 'money' })).entry, null);
});

test('cash purchases come out of the wallet and count as spending; withdrawals do not', () => {
  const s = fresh();
  applyCash(s, item());
  buy(s, 0.1, 'DKK');
  buy(s, 0.2, 'DKK');
  buy(s, 149.95, 'DKK');
  assert.equal(balance(s, 'DKK'), 349.75);
  assert.equal(sum(s.purchases).total, 150.25);
  // A card purchase does not touch the wallet.
  saveEdit(s, null, { at: AT, merchant: 'Corner Deli', category: 'dining', amount: 40, currency: 'DKK', note: '' });
  assert.equal(balance(s, 'DKK'), 349.75);
  assert.equal(history(s).length, 4);
});

test('cash handed back over the counter returns to the wallet, a card refund does not', () => {
  const s = fresh();
  applyCash(s, item());
  buy(s, 100, 'DKK');
  s.purchases[0].refunds = [{ id: 'r1', amount: 30, currency: 'DKK', source: 'manual', of: 30 }];
  assert.equal(balance(s, 'DKK'), 430);
  s.purchases[0].refunds[0].source = 'notification';
  assert.equal(balance(s, 'DKK'), 400);
});

test('each currency has its own wallet', () => {
  const s = fresh();
  applyCash(s, item());
  applyCash(s, item({ id: 'n2', amount: 1000, currency: 'SEK', postedAt: ms(AT) + 3600000 }));
  buy(s, 120.5, 'SEK');
  buy(s, 5, 'EUR');
  assert.deepEqual(Object.fromEntries(balances(s)), { DKK: 500, SEK: 879.5, EUR: -5 });
});

test('a foreign withdrawal is worth what the bank charged, or an estimate with the card fee', () => {
  const s = fresh('DKK', 2);
  applyCash(s, item({ currency: 'SEK', home: 340, homeCurrency: 'DKK' }));
  applyCash(s, item({ id: 'n2', currency: 'EUR', amount: 67, postedAt: ms(AT) + 4e6 }));
  const [sek, eur] = s.cash.entries;
  assert.deepEqual([sek.home, sek.homeSource], [340, 'bank']);
  assert.deepEqual([eur.home, eur.homeSource], [510, 'rate']);
  assert.deepEqual(cashRate(s, 'SEK'), { rate: 0.68, estimate: false });
  // A charge stated in a home currency that has since changed is not used.
  applyCash(s, item({ id: 'n3', currency: 'SEK', amount: 160, home: 999, homeCurrency: 'NOK', postedAt: ms(AT) + 8e6 }));
  assert.deepEqual([s.cash.entries[2].home, s.cash.entries[2].homeSource], [102, 'rate']);
});

test('without a rate an entry waits and asks for its day', () => {
  const s = fresh();
  s.rates = {};
  applyCash(s, item({ currency: 'SEK' }));
  assert.equal(s.cash.entries[0].home, null);
  assert.equal(cashRateDates(s).length, 1);
  assert.equal(convertCash(s), 0);
  s.rates = { DKK: { [DAY]: { SEK: 1.6 } } };
  assert.equal(convertCash(s), 1);
  assert.equal(s.cash.entries[0].home, 312.5);
  assert.equal(convertCash(s), 0);
  assert.deepEqual(cashRateDates(s), []);
});

test('the fee is a purchase in the category fees, not paid in cash', () => {
  const s = fresh();
  applyCash(s, item({ fee: 30 }));
  const [p] = s.purchases;
  assert.deepEqual([p.category, p.amount, p.home, p.paidWith], ['fees', 30, 30, undefined]);
  assert.equal(s.cash.entries[0].feeId, p.id);
  assert.equal(balance(s, 'DKK'), 500);
  assert.equal(migrate(structuredClone(s)).purchases[0].category, 'fees');
  // With the bank's own rate for the withdrawal, the fee costs what the text said.
  applyCash(s, item({ id: 'n2', currency: 'SEK', amount: 500, home: 340, homeCurrency: 'DKK', fee: 44.12, postedAt: ms(AT) + 9e6 }));
  assert.deepEqual([s.purchases[1].home, s.purchases[1].homeSource], [30, 'bank']);
  assert.equal(removeEntry(s, 'n1'), true);
  assert.equal(s.purchases.length, 1);
});

test('two apps, or one app twice, tell about one withdrawal', () => {
  const s = fresh();
  applyCash(s, item());
  applyCash(s, item({ id: 'w', pkg: 'com.example.wallet', fee: 25, postedAt: ms(AT) + 60000 }));
  applyCash(s, item({ id: 'again', postedAt: ms(AT) + 30000 }));
  assert.equal(s.cash.entries.length, 1);
  assert.equal(s.purchases.length, 1);
  assert.deepEqual(s.cash.entries[0].mergedFrom, ['n1', 'w', 'again']);
  applyCash(s, item({ id: 'later', postedAt: ms(AT) + 3600000 }));
  assert.equal(s.cash.entries.length, 2);
});

test('the bank names kroner, the other app the foreign notes', () => {
  const s = fresh();
  applyCash(s, item({ amount: 315 }));
  applyCash(s, item({ id: 'w', pkg: 'com.example.wallet', amount: 500, currency: 'SEK', postedAt: ms(AT) + 60000 }));
  assert.equal(s.cash.entries.length, 1);
  assert.deepEqual(Object.fromEntries(balances(s)), { SEK: 500 });
  assert.deepEqual([s.cash.entries[0].home, s.cash.entries[0].homeSource], [315, 'bank']);
});

test('money added and taken out by hand', () => {
  const s = fresh();
  addMoney(s, { amount: 300, currency: 'EUR', paid: 2250, note: ' from the drawer ', at: AT });
  addMoney(s, { amount: -100, currency: 'EUR', at: AT });
  assert.equal(balance(s, 'EUR'), 200);
  assert.deepEqual(s.cash.entries.map((e) => [e.home, e.homeSource, e.note]), [[2250, 'manual', 'from the drawer'], [-746.27, 'rate', '']]);
  assert.equal(losesAmounts(s), true);
  assert.equal(s.purchases.length, 0);
});

test('counting: missing money as estimated spending, or only a correction', () => {
  const s = fresh();
  applyCash(s, item());
  assert.deepEqual(countCash(s, 'DKK', 500, 'spending', AT), { difference: 0 });
  const spent = countCash(s, 'DKK', 420.4, 'spending', AT);
  assert.equal(spent.difference, -79.6);
  assert.deepEqual([spent.purchase.amount, spent.purchase.paidWith, spent.purchase.home], [79.6, 'cash', 79.6]);
  assert.match(spent.purchase.merchant, /estimate/);
  assert.equal(balance(s, 'DKK'), 420.4);
  assert.equal(sum(s.purchases).total, 79.6);
  const corrected = countCash(s, 'DKK', 400, 'correct', AT);
  assert.deepEqual([corrected.entry.source, corrected.entry.amount, s.purchases.length], ['count', -20.4, 1]);
  // More than expected is never spending, whatever is asked for.
  assert.equal(countCash(s, 'DKK', 450, 'spending', AT).entry.amount, 50);
  assert.equal(balance(s, 'DKK'), 450);
  assert.equal(s.purchases.length, 1);
});

const TRIP = { id: 't', name: 'Sample Trip', from: '2026-06-09', to: '2026-06-12', budget: null, dailyBudget: null, currency: 'SEK' };

function travelled() {
  const s = fresh();
  s.trips = [{ ...TRIP }];
  applyCash(s, item({ currency: 'SEK', home: 340, homeCurrency: 'DKK', fee: 44.12 }));
  buy(s, 260, 'SEK');
  return s;
}

test('on a trip: what is left and what the cash really cost', () => {
  const s = travelled();
  assert.equal(s.cash.entries[0].tripId, 't');
  const found = tripCash(s, s.trips[0]);
  assert.deepEqual(
    [found.currency, found.left, found.withdrawn, found.cost, found.fees, found.estimate, found.unpriced, found.active],
    ['SEK', 240, 500, 340, 30, false, 0, true],
  );
  assert.equal(Math.round(found.rate * 100), 74);
  assert.equal(tripCurrency(s, { ...TRIP, currency: null }), 'SEK');
});

test('after a trip: keep it, or mark it spent on the trip', () => {
  const s = travelled();
  const [trip] = s.trips;
  assert.equal(leftover(s, trip, '2026-06-11'), null);
  assert.deepEqual(leftover(s, trip, '2026-06-13'), { currency: 'SEK', left: 240 });
  assert.equal(leftover(s, trip, '2026-09-01'), null);
  const kept = structuredClone(s);
  keepCash(kept, kept.trips[0], 'SEK');
  keepCash(kept, kept.trips[0], 'SEK');
  assert.equal(kept.cash.entries.length, 2);
  assert.equal(keptCash(kept, kept.trips[0], 'SEK'), true);
  assert.equal(leftover(kept, kept.trips[0], '2026-06-13'), null);
  assert.equal(balance(kept, 'SEK'), 240);

  const p = spendRest(s, trip, 'SEK', ms('2026-06-20T12:00:00Z'));
  assert.equal(p.amount, 240);
  assert.equal(balance(s, 'SEK'), 0);
  assert.equal(inTrip(s.purchases, trip).includes(p), true);
  assert.equal(leftover(s, trip, '2026-06-13'), null);
  assert.equal(spendRest(s, trip, 'SEK'), null);
});

test('a new home currency reaches every entry that has a rate', () => {
  const s = travelled();
  s.rates.SEK = { [DAY]: { DKK: 0.625 } };
  changeHome(s, 'SEK', DAY);
  assert.deepEqual(s.cash.entries.map((e) => [e.home, e.homeSource]), [[500, 'same']]);
  assert.deepEqual(cashRate(s, 'SEK'), { rate: 1, estimate: false });
});

test('a backup keeps the wallet as it is', async () => {
  const s = travelled();
  applyCash(s, item({ id: 'n2', place: 'Sample Station', postedAt: ms(AT) + 9e6 }));
  addMoney(s, { amount: 20, currency: 'EUR', paid: 150, note: 'drawer', at: AT });
  countCash(s, 'SEK', 200, 'correct', AT);
  keepCash(s, s.trips[0], 'SEK', AT);
  const restored = readBackup(await backupText(s)).state;
  assert.deepEqual(restored.cash, s.cash);
  assert.deepEqual(restored.purchases.map((p) => [p.category, p.paidWith]), s.purchases.map((p) => [p.category, p.paidWith]));
  assert.deepEqual(Object.fromEntries(balances(restored)), Object.fromEntries(balances(s)));
});

const WITHDRAWALS = [
  'ATM 1234 MAIN STREET', 'ATM SAMPLE BANK · 500,00', '10.06 · ATM Torvet', 'Cash withdrawal Sample Town', 'ATM WITHDRAWAL 0042',
  'Kontanthævning', 'Hævet i automat nr. 12', 'Dankort-hævning Nordbank', 'KONTANTUTTAG BANKOMAT 12', 'Kontantuttak minibank',
  'BANKOMAT 4411', 'Minibank 12 Sentrum', 'GELDAUTOMAT 00213', 'Bargeldabhebung', 'RETRAIT DAB 12/06', 'RETIRADA CAJERO 4B',
  'REINTEGRO EFECTIVO', 'ATM取款', '取现 示例银行', 'Card payment at ATM 500', 'Kontanthævning inkl. gebyr',
];
const PURCHASES = [
  'ATM Pizza', 'ATM Records Aarhus', 'Bankomaten Bar', 'Cash & Carry 12', 'Cash Express', 'The Cash Machine Diner',
  'ATM fee', 'Hævegebyr', 'Uttagsavgift bankomat', 'Cash advance fee', 'Cash deposit ATM', 'Indbetaling i automat',
  'Cashback cash withdrawal offer', 'Netto 1234', 'Sodavandsautomat 5', 'Overførsel til opsparing', 'Withdrawal Sample Gym', '',
];

test('statement rows: what is cash and what is a purchase', () => {
  for (const text of WITHDRAWALS) assert.equal(looksLikeWithdrawal(text), true, text);
  for (const text of PURCHASES) assert.equal(looksLikeWithdrawal(text), false, text);
  assert.equal(looksLikeWithdrawal(null), false);
});

test('withdrawals of a statement go into the wallet once, and an undo takes them out', () => {
  const s = fresh();
  applyCash(s, item({ postedAt: ms('2026-06-09T18:00:00Z') }));
  const row = (id, text, extra = {}) => ({ id, text, out: true, date: DAY, bought: DAY, amount: 500, currency: 'DKK', orig: null, ...extra });
  const plan = { items: [
    // Already known from the phone.
    { action: 'skip', row: row('stmt-a', 'ATM 1234') },
    { action: 'skip', row: row('stmt-b', 'ATM 1234', { amount: 700 }) },
    { action: 'skip', row: row('stmt-c', 'RETRAIT DAB', { amount: 340, orig: { amount: 500, currency: 'SEK' } }) },
    { action: 'new', row: row('stmt-d', 'ATM 99') },
    { action: 'skip', row: row('stmt-e', 'Netto 1234') },
  ] };
  const made = takeStatementWithdrawals(s, plan);
  assert.deepEqual(made, ['stmt-b', 'stmt-c']);
  assert.deepEqual(Object.fromEntries(balances(s)), { DKK: 1200, SEK: 500 });
  assert.deepEqual([s.cash.entries[2].source, s.cash.entries[2].home, s.cash.entries[2].homeSource], ['import', 340, 'bank']);
  assert.deepEqual(takeStatementWithdrawals(s, plan), []);
  undoStatementWithdrawals(s, made);
  assert.deepEqual(Object.fromEntries(balances(s)), { DKK: 500 });
});
