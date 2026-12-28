import test from 'node:test';
import assert from 'node:assert/strict';

import { toHome, rateFor, latestRates, convert } from '../www/js/money.js';
import { setLocale } from '../www/js/i18n/index.js';
import { fetchRates, ensureRates } from '../www/js/rates.js';
import { categorize } from '../www/js/categories.js';
import { ingest, retryPending, saveEdit, applyFee } from '../www/js/ingest.js';
import { sum, budgetStatus, budgetForNative, inTrip, byCategory, byDay, tripPerDay, monthStatus } from '../www/js/totals.js';
import { toCsv } from '../www/js/export.js';
import { defaultState, migrate } from '../www/js/store.js';
import { readBackup, buildBackup } from '../www/js/backup.js';

const RATES = { SEK: 1.5, EUR: 0.134, THB: 4.7 };
const AT = new Date(2026, 5, 10, 12, 0).getTime();
const DAY = '2026-06-10';

setLocale('system', ['da-DK']);

/** A state with the home currency DKK, whatever the machine's locale is. */
const danish = () => {
  const state = defaultState();
  state.settings.home = 'DKK';
  return state;
};
const withRates = () => Object.assign(danish(), { rates: { DKK: { [DAY]: structuredClone(RATES) } } });
let n = 0;
const item = (pkg, amount, currency, extra = {}) => ({
  id: `n${++n}`, pkg, appLabel: { wallet: 'Google Wallet', bank: 'Eksempel Bank', mp: 'MobilePay' }[pkg] || pkg,
  amount, currency, merchant: '', title: '', text: '', postedAt: AT, ...extra,
});

test('toHome divides by the rate and adds the fee', () => {
  assert.equal(toHome(150, 'SEK', 'DKK', RATES), 100);
  assert.equal(toHome(150, 'SEK', 'DKK', RATES, 2), 102);
  assert.equal(toHome(99.999, 'DKK', 'DKK', RATES, 2), 100);
  assert.equal(toHome(12, 'EUR', 'EUR', {}), 12);
  assert.equal(toHome(10, 'AED', 'DKK', RATES), null);
  assert.equal(toHome(10, 'SEK', 'DKK', undefined), null);
});

test('rate lookup falls back to the nearest earlier date', () => {
  const cache = { '2026-06-01': { SEK: 1.4, NOK: 1.6 }, '2026-06-05': { SEK: 1.5 }, '2026-06-20': { SEK: 9 } };
  assert.deepEqual(rateFor(cache, '2026-06-05', 'SEK'), { rate: 1.5, date: '2026-06-05' });
  assert.deepEqual(rateFor(cache, '2026-06-10', 'SEK'), { rate: 1.5, date: '2026-06-05' });
  assert.deepEqual(rateFor(cache, '2026-06-10', 'NOK'), { rate: 1.6, date: '2026-06-01' });
  assert.equal(rateFor(cache, '2026-05-01', 'SEK'), null);
  assert.deepEqual(latestRates(cache, '2026-06-10'), { SEK: 1.5, NOK: 1.6 });
});

test('rates are fetched once per date and home currency, and failures are skipped', async () => {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    const base = new URL(url).searchParams.get('base');
    return { ok: true, json: async () => ({ base, date: '2026-06-09', rates: RATES }) };
  };
  assert.deepEqual(await fetchRates('2026-06-10', 'DKK', fetcher), RATES);
  assert.equal(asked[0], 'https://api.frankfurter.dev/v1/2026-06-10?base=DKK');
  await fetchRates('2999-01-01', 'SEK', fetcher);
  assert.match(asked[1], /\/v1\/latest\?base=SEK$/);
  const cache = {};
  assert.equal(await ensureRates(cache, 'DKK', [DAY, DAY], fetcher), true);
  assert.equal(await ensureRates(cache, 'DKK', [DAY], fetcher), false);
  assert.equal(asked.length, 3);
  assert.equal(await ensureRates(cache, 'NOK', [DAY], fetcher), true);
  assert.deepEqual(Object.keys(cache), ['DKK', 'NOK']);
  assert.equal(await ensureRates({}, 'AED', [DAY], fetcher), false, 'no reference rates, so nothing is asked');
  assert.equal(asked.length, 4);
  assert.equal(await ensureRates({}, 'DKK', [DAY], async () => { throw new TypeError('offline'); }), false);
});

test('categories come from the merchant, and the user\'s choice wins', () => {
  assert.equal(categorize('Netto Roskilde'), 'groceries');
  assert.equal(categorize('Espresso House'), 'dining');
  assert.equal(categorize('DSB'), 'transport');
  assert.equal(categorize('Booking.com'), 'travel');
  assert.equal(categorize('Netflix'), 'subs');
  assert.equal(categorize('Sparta Smedie'), 'other');
  assert.equal(categorize('Alex', { pkg: 'dk.example.mobilepay', label: 'MobilePay' }), 'transfer');
  assert.equal(categorize('Netto', null, { netto: 'other' }), 'other');
});

test('merge (a): the same amount from another app within ten minutes is one purchase', () => {
  const state = withRates();
  ingest(state, [
    item('bank', 45, 'DKK', { merchant: 'NETTO 1234' }),
    item('wallet', 45, 'DKK', { merchant: 'Netto', postedAt: AT + 60000 }),
  ]);
  assert.equal(state.purchases.length, 1);
  assert.equal(state.purchases[0].merchant, 'NETTO 1234', "The bank's name is preferred");
  assert.equal(state.purchases[0].mergedFrom.length, 2);
});

test('no merge for the same app, another amount or a later time', () => {
  const state = withRates();
  ingest(state, [
    item('wallet', 45, 'DKK'),
    item('wallet', 45, 'DKK', { postedAt: AT + 60000 }),
    item('bank', 46, 'DKK', { postedAt: AT + 60000 }),
    item('mp', 45, 'DKK', { postedAt: AT + 4 * 60 * 60000 }),
  ]);
  assert.equal(state.purchases.length, 4);
});

test('an app that reports one payment twice gives one purchase with the bank\'s kroner amount', () => {
  const state = withRates();
  const shop = { merchant: 'Hotel Eksempel', home: 530.75 };
  ingest(state, [item('bank', 790, 'SEK', shop), item('bank', 790, 'SEK', { ...shop, merchant: 'hotel eksempel', postedAt: AT + 2000 })]);
  assert.equal(state.purchases.length, 1);
  const [p] = state.purchases;
  assert.deepEqual([p.amount, p.currency, p.home, p.homeSource, p.pending], [790, 'SEK', 530.75, 'bank', false]);
  assert.equal(p.mergedFrom.length, 2);
  // Another shop, or the same shop later, is another purchase.
  ingest(state, [item('bank', 790, 'SEK', { merchant: 'Kiosken', home: 530.75 }), item('bank', 790, 'SEK', { ...shop, postedAt: AT + 5 * 60000 })]);
  assert.equal(state.purchases.length, 3);
});

test('the wallet\'s estimate takes the charged amount the bank reports', () => {
  const state = withRates();
  ingest(state, [item('wallet', 790, 'SEK', { merchant: 'Hotel Eksempel' })]);
  assert.equal(state.purchases[0].homeSource, 'rate');
  ingest(state, [item('bank', 790, 'SEK', { merchant: 'Hotel Eksempel', home: 530.75, postedAt: AT + 4000 })]);
  assert.equal(state.purchases.length, 1);
  assert.deepEqual([state.purchases[0].home, state.purchases[0].homeSource], [530.75, 'bank']);
});

test('a wallet and a bank far apart in time are paired on the exact amount, with the bank\'s name and the earliest time', () => {
  const state = withRates();
  ingest(state, [
    item('bank', 1796, 'SEK', { merchant: 'Spisestedet', dkk: 1206.61 }),
    item('wallet', 1796, 'SEK', { merchant: 'Et helt andet sted', postedAt: AT + 45 * 60000 }),
    item('wallet', 37.5, 'SEK', { merchant: 'MARKED', postedAt: AT + 40 * 60000 }),
    item('bank', 37.5, 'SEK', { merchant: 'Supermarked Eksempel K', dkk: 25.2, postedAt: AT + 60000 }),
  ]);
  assert.equal(state.purchases.length, 2);
  const [meal, shop] = state.purchases.toSorted((a, b) => b.amount - a.amount);
  assert.deepEqual([meal.merchant, meal.home, meal.homeSource, meal.at], ['Spisestedet', 1206.61, 'bank', new Date(AT).toISOString()]);
  assert.deepEqual([shop.merchant, shop.home, shop.at], ['Supermarked Eksempel K', 25.2, new Date(AT + 60000).toISOString()]);
  // An estimate against a kroner amount is still only paired within ten minutes.
  ingest(state, [item('wallet', 150, 'SEK', { postedAt: AT + 5 * 60 * 60000 }), item('bank', 101.4, 'DKK', { postedAt: AT + 5 * 60 * 60000 + 11 * 60000 })]);
  assert.equal(state.purchases.length, 4);
});

test('two equal purchases stay two when both apps report both', () => {
  const state = withRates();
  ingest(state, [
    item('wallet', 30, 'DKK'), item('bank', 30, 'DKK', { postedAt: AT + 5000 }),
    item('wallet', 30, 'DKK', { postedAt: AT + 120000 }), item('bank', 30, 'DKK', { postedAt: AT + 125000 }),
  ]);
  assert.equal(state.purchases.length, 2);
});

test('merge (b): the bank\'s kroner amount replaces the estimate, in either order', () => {
  for (const order of [['wallet', 'bank'], ['bank', 'wallet']]) {
    const state = withRates();
    const parts = {
      wallet: item('wallet', 150, 'SEK', { merchant: 'Godisboden' }),
      bank: item('bank', 101.4, 'DKK'),
    };
    ingest(state, [{ ...parts[order[0]], postedAt: AT }]);
    ingest(state, [{ ...parts[order[1]], postedAt: AT + 30000 }]);
    assert.equal(state.purchases.length, 1, order.join());
    const [p] = state.purchases;
    assert.deepEqual([p.amount, p.currency, p.home, p.homeSource, p.merchant], [150, 'SEK', 101.4, 'bank', 'Godisboden']);
    ingest(state, [item('mp', 101.4, 'DKK', { postedAt: AT + 40000 })]);
    assert.equal(state.purchases.length, 1, 'a third notification joins too');
  }
});

test('merge (b) stops outside ±6 %', () => {
  const state = withRates();
  ingest(state, [item('wallet', 150, 'SEK'), item('bank', 107, 'DKK')]);
  assert.equal(state.purchases.length, 2);
});

test('draining the same item twice adds it once', () => {
  const state = withRates();
  const one = item('wallet', 45, 'DKK');
  ingest(state, [one]);
  ingest(state, [one]);
  assert.equal(state.purchases.length, 1);
});

test('without a rate a purchase waits, and is joined with the bank once converted', () => {
  const state = danish();
  ingest(state, [item('wallet', 150, 'SEK'), item('bank', 101, 'DKK')]);
  assert.equal(state.purchases.length, 2);
  const waiting = state.purchases.find((p) => p.currency === 'SEK');
  assert.deepEqual([waiting.home, waiting.pending], [null, true]);
  assert.deepEqual(sum(state.purchases), { total: 101, pending: 1, count: 2 });
  assert.equal(retryPending(state), 0);
  state.rates = { DKK: { [DAY]: RATES } };
  assert.equal(retryPending(state), 1);
  assert.equal(state.purchases.length, 1);
  assert.deepEqual([state.purchases[0].home, state.purchases[0].homeSource], [101, 'bank']);
});

test('editing: manual purchase, remembered category and manual kroner amount', () => {
  const state = withRates();
  const at = new Date(AT).toISOString();
  const base = { at, merchant: 'Loppemarked', category: '', amount: 150, currency: 'SEK', note: '', home: undefined };
  const p = saveEdit(state, null, base);
  assert.deepEqual([p.home, p.homeSource, p.source, p.category], [100, 'rate', null, 'other']);
  saveEdit(state, p.id, { ...base, category: 'shopping' });
  assert.equal(state.merchantCategory.loppemarked, 'shopping');
  assert.equal(saveEdit(state, null, base).category, 'shopping');
  saveEdit(state, p.id, { ...base, category: 'shopping', home: 99 });
  assert.deepEqual([p.home, p.homeSource], [99, 'manual']);
  saveEdit(state, p.id, { ...base, category: 'shopping', note: 'gave' });
  assert.equal(p.home, 99, 'an untouched manual amount stays');
  state.settings.feePct = 2;
  applyFee(state);
  assert.equal(p.home, 99);
  saveEdit(state, p.id, { ...base, category: 'shopping', home: null });
  assert.deepEqual([p.home, p.homeSource], [102, 'rate']);
});

test('totals, budget levels and the budget for the listener', () => {
  const state = withRates();
  state.settings.monthBudget = 1000;
  state.trips = [{ id: 't1', name: 'Malmö', from: '2026-06-09', to: '2026-06-11', budget: 200 }];
  ingest(state, [
    item('wallet', 150, 'SEK', { merchant: 'Max' }),
    item('wallet', 70, 'DKK', { merchant: 'Netto', postedAt: AT + 3600000 }),
    item('wallet', 500, 'DKK', { merchant: 'Elgiganten', postedAt: new Date(2026, 5, 1, 9).getTime() }),
  ]);
  assert.equal(sum(inTrip(state.purchases, state.trips[0])).total, 170);
  assert.equal(byDay(state.purchases).length, 2);
  assert.deepEqual(byCategory(state.purchases).map((c) => c.id), ['shopping', 'dining', 'groceries']);
  assert.equal(tripPerDay(state, state.trips[0], DAY), 85);
  assert.equal(monthStatus(state, '2026-06').level, 'ok');
  assert.equal(budgetStatus(79.9, 100).level, 'ok');
  assert.equal(budgetStatus(80, 100).level, 'warn');
  assert.equal(budgetStatus(100, 100).level, 'over');
  assert.equal(budgetStatus(5, null), null);

  const native = budgetForNative(state, new Date(AT));
  assert.deepEqual(native.rates, RATES);
  assert.deepEqual(native.periods.map((p) => [p.key, p.label, p.limit, p.spent]),
    [['m:2026-06', 'juni', 1000, 670], ['m:2026-07', 'juli', 1000, 0], ['t:t1', 'Malmö', 200, 170]]);
  assert.equal(native.periods[0].from, new Date(2026, 5, 1).getTime());
  assert.equal(native.periods[0].to, new Date(2026, 5, 30, 23, 59, 59, 999).getTime());
  state.settings.alerts = false;
  assert.deepEqual(budgetForNative(state, new Date(AT)).periods, []);
});

test('CSV has a BOM, quoting, decimal commas and no formulas', () => {
  const state = withRates();
  ingest(state, [item('wallet', 1500, 'SEK', { merchant: 'Kiosk; "Hjørnet"' }), item('bank', 45, 'DKK', { merchant: '=1+1', postedAt: AT + 3600000 })]);
  state.purchases[1].note = 'to\nlinjer';
  const csv = toCsv(state.purchases, [{ name: 'Malmö', from: DAY, to: DAY }], 'DKK');
  assert.ok(csv.startsWith('\uFEFFDato;Tid;Butik;Kategori;Beløb;Valuta;Kurs;Beløb i DKK;Kilde;Rejse;Note\r\n'));
  const rows = csv.split('\r\n');
  assert.equal(rows[1], '2026-06-10;12:00;"Kiosk; ""Hjørnet""";Andet;1500,00;SEK;0,6667;1000,00;Google Wallet;Malmö;');
  assert.equal(rows[2], '2026-06-10;13:00;\'=1+1;Andet;45,00;DKK;1,0000;45,00;Eksempel Bank;Malmö;"to\nlinjer"');
});

test('stored data is repaired and backups are checked', () => {
  const s = migrate({ purchases: [{ id: 'a', at: '2026-06-10T10:00:00.000Z', amount: 5 }, { id: 'b' }], trips: [{ id: 't' }] });
  assert.equal(s.purchases.length, 1);
  assert.deepEqual([s.purchases[0].currency, s.purchases[0].pending, s.purchases[0].category], ['DKK', true, 'other']);
  assert.equal(s.trips.length, 0);
  convert(s.purchases[0], s, DAY);
  assert.equal(s.purchases[0].home, 5);
  assert.equal(readBackup(JSON.stringify(buildBackup(s))).state.purchases.length, 1);
  assert.throws(() => readBackup('x'), /gyldig backup/);
  assert.throws(() => readBackup('{"app":"other","v":1,"state":{}}'), /SpendVice-backup/);
});
