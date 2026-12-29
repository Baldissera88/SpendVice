// The year in review: boundaries, partial and leap years, refunds, cash, fees and comparisons.

import test from 'node:test';
import assert from 'node:assert/strict';

const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)) };
globalThis.window = {};

const { yearReview, yearsWithData, offeredYear, parseYear } = await import('../www/js/year.js');
const { defaultState } = await import('../www/js/store.js');
const { setLocale, fmtDate } = await import('../www/js/i18n/index.js');
const { monthName } = await import('../www/js/dates.js');

let n = 0;
const buy = (at, home, merchant = 'Corner Deli', category = 'dining', extra = {}) => ({
  id: `p${n++}`, at: at.length === 10 ? `${at}T12:00:00` : at, amount: home, currency: 'DKK', home, homeSource: 'same',
  merchant, category, mergedFrom: [], pkgs: [], note: '', ...extra,
});
const stateOf = (purchases, extra = {}) => {
  const s = { ...defaultState(), purchases, ...extra };
  s.settings.home = 'DKK';
  return s;
};

test('the year runs from 1 January to 31 December in local time', () => {
  const s = stateOf([
    buy('2025-12-31T23:59:00', 1), buy('2026-01-01T00:01:00', 10), buy('2026-12-31T23:59:00', 100), buy('2027-01-01T00:01:00', 1000),
  ]);
  const r = yearReview(s, 2026, '2027-01-10');
  assert.deepEqual([r.total, r.count, r.from, r.to, r.days, r.partial, r.ongoing], [110, 2, '2026-01-01', '2026-12-31', 365, false, false]);
  assert.deepEqual(yearsWithData(s, '2027-01-10'), [2027, 2026, 2025]);
});

test('a leap year has 366 days and its 29 February counts', () => {
  const s = stateOf([buy('2027-12-01', 1), buy('2028-02-29', 366)]);
  const r = yearReview(s, 2028, '2029-02-01');
  assert.deepEqual([r.days, r.perDay, r.months[1].total, r.topDay.date], [366, 1, 366, '2028-02-29']);
});

test('a partial year says where the data starts and averages over those days', () => {
  const s = stateOf([buy('2026-03-14', 300), buy('2026-03-23', 700)]);
  const r = yearReview(s, 2026, '2026-03-23');
  assert.deepEqual([r.partial, r.ongoing, r.from, r.to, r.days, r.perDay, r.total], [true, true, '2026-03-14', '2026-03-23', 10, 100, 1000]);
  assert.deepEqual(r.months.map((m) => m.covered), [false, false, true, false, false, false, false, false, false, false, false, false]);
  assert.equal(r.previous, null);
});

test('no purchases, no review', () => {
  assert.equal(yearReview(stateOf([]), 2026, '2026-06-01'), null);
  assert.equal(yearReview(stateOf([buy('2026-03-14', 1)]), 2025, '2026-06-01'), null);
  assert.equal(yearReview(stateOf([buy('2026-03-14', 1)]), 2030, '2026-06-01'), null);
  assert.equal(yearReview(stateOf([buy('2025-03-14', 1)]), 2026, '2026-06-01'), null);
});

test('refunds lower totals, shops and categories and are reported', () => {
  const s = stateOf([
    buy('2026-02-01', 500, 'Netto Eksempel', 'groceries', { refunded: 500 }),
    buy('2026-02-02', 300, 'Netto Eksempel', 'groceries', { refunded: 100 }),
    buy('2026-02-03', 200, 'Corner Deli'),
    buy('2026-02-04', -50, 'Corner Deli', 'dining', { kind: 'refund', amount: -50 }),
  ]);
  const r = yearReview(s, 2026, '2026-12-31');
  assert.deepEqual([r.total, r.count], [350, 3]);
  assert.deepEqual(r.refunds, { total: 650, count: 3 });
  assert.deepEqual(r.categories.map((c) => [c.id, c.total]), [['groceries', 200], ['dining', 150]]);
  assert.equal(Math.round(r.categories.reduce((a, c) => a + c.share, 0) * 100), 100);
  assert.deepEqual(r.shops.byAmount.map((x) => [x.name, x.total, x.visits]), [['Netto Eksempel', 200, 2], ['Corner Deli', 150, 1]]);
});

test('top five categories and shops, by amount and by visits', () => {
  const list = ['A', 'B', 'C', 'D', 'E', 'F'].map((name, i) => buy('2026-05-05', 100 * (i + 1), `${name} Eksempel`));
  list.push(buy('2026-05-06', 1, 'A Eksempel'), buy('2026-05-07', 1, 'A Eksempel 4471'), buy('2026-05-08', 40, ''));
  const r = yearReview(stateOf(list), 2026, '2026-06-01');
  assert.equal(r.shops.byAmount.length, 5);
  assert.equal(r.shops.byAmount[0].name, 'F Eksempel');
  assert.deepEqual([r.shops.byVisits[0].visits, r.shops.byVisits[0].total], [3, 102]);
  assert.equal(r.shops.count, 6);
});

test('cash share only when something was paid in cash', () => {
  const s = stateOf([buy('2026-01-02', 750), buy('2026-01-03', 250, 'Kiosk Eksempel', 'other', { paidWith: 'cash' })]);
  s.cash.entries = [{ id: 'c', at: '2026-01-02T10:00:00', amount: 5000, currency: 'DKK', home: 5000, source: 'atm' }];
  const r = yearReview(s, 2026, '2026-06-01');
  assert.deepEqual([r.total, r.cash], [1000, { total: 250, share: 0.25, count: 1 }]);
  s.purchases.pop();
  assert.equal(yearReview(s, 2026, '2026-06-01').cash, null);
});

test('several currencies: what has no home amount is counted apart, fees come from the bank amounts', () => {
  const s = stateOf([
    buy('2026-04-10', 138.4, 'Godis Exempel', 'groceries', { amount: 200, currency: 'SEK', homeSource: 'bank' }),
    buy('2026-04-11', null, 'Kiosk Exempel', 'other', { amount: 500, currency: 'THB', homeSource: 'rate', pending: true }),
    buy('2026-04-12', 80, 'Cafe Exemple', 'dining', { amount: 10, currency: 'EUR', homeSource: 'bank' }),
  ]);
  s.rates = { DKK: { '2026-04-10': { SEK: 1.5 } } };
  const r = yearReview(s, 2026, '2026-04-30');
  assert.deepEqual([r.total, r.count, r.pending], [218.4, 3, 1]);
  assert.deepEqual([r.fees.fee, r.fees.count, r.fees.unknown], [5.07, 1, 1]);
});

test('trips with their days and totals, also across New Year', () => {
  const s = stateOf([buy('2025-12-30', 100), buy('2026-01-02', 200), buy('2026-07-02', 300)], {
    trips: [
      { id: 'ny', name: 'Winter', from: '2025-12-29', to: '2026-01-03' },
      { id: 's', name: 'Summer', from: '2026-07-01', to: '2026-07-07' },
      { id: 'later', name: 'Autumn', from: '2026-10-01', to: '2026-10-02' },
      { id: 'none', name: 'Empty', from: '2026-03-01', to: '2026-03-02' },
    ],
  });
  const r = yearReview(s, 2026, '2026-07-04');
  assert.deepEqual(r.trips.map((t) => [t.name, t.days, t.total, t.partial]), [['Winter', 3, 200, true], ['Summer', 4, 300, false]]);
});

test('subscriptions are what was paid for them during the year', () => {
  const months = ['2025-12', '2026-01', '2026-02', '2026-03'];
  const s = stateOf([
    ...months.map((m) => buy(`${m}-03`, 99, 'Streamly', 'subs')),
    ...months.slice(1).map((m) => buy(`${m}-10`, 25, 'Cloudbox', 'other')),
    buy('2026-02-20', 400),
  ]);
  const r = yearReview(s, 2026, '2026-12-31');
  assert.deepEqual(r.subscriptions, { total: 372, shops: 2 });
});

test('the year before is compared only over the same months with data', () => {
  const both = [buy('2025-01-01', 100), buy('2025-02-10', 100), buy('2025-11-01', 5000), buy('2026-01-05', 150), buy('2026-02-09', 100)];
  const r = yearReview(stateOf(both), 2026, '2026-02-20');
  assert.deepEqual([r.previous.year, r.previous.total, r.previous.change, r.previous.ratio], [2025, 200, 50, 0.25]);
  // A month missing the year before.
  assert.equal(yearReview(stateOf(both.filter((p) => !p.at.startsWith('2025-02'))), 2026, '2026-02-20').previous, null);
  // Data that starts later the year before.
  assert.equal(yearReview(stateOf([buy('2025-01-15', 1), buy('2026-01-05', 1)]), 2026, '2026-01-31').previous, null);
  // A short year against a leap year keeps the 29th of February.
  const whole = [buy('2028-01-01', 30), buy('2028-02-29', 70), buy('2029-01-01', 30), buy('2029-02-10', 70)];
  assert.equal(yearReview(stateOf(whole), 2029, '2029-02-28').previous.total, 100);
});

test('offered from 15 December through January, for years that have data', () => {
  const s = stateOf([buy('2026-06-01', 1)]);
  assert.equal(offeredYear(s, '2026-12-14'), null);
  assert.equal(offeredYear(s, '2026-12-15'), 2026);
  assert.equal(offeredYear(s, '2027-01-31'), 2026);
  assert.equal(offeredYear(s, '2027-02-01'), null);
  assert.equal(offeredYear(s, '2027-12-20'), null);
  assert.equal(offeredYear(stateOf([]), '2026-12-20'), null);
});

test('the year in the address is checked', () => {
  assert.equal(parseYear('2026'), 2026);
  for (const bad of ['', '26', '2026x', '-026', '9999', '<b>', '2026/1']) assert.equal(parseYear(bad), null, bad);
});

test('month and day names come from the locale', () => {
  setLocale('da', []);
  assert.equal(monthName('2026-05', { month: 'long' }), 'maj');
  assert.match(fmtDate('2026-05-09', { weekday: 'long' }), /lørdag/);
  setLocale('en', ['en-GB']);
  assert.equal(monthName('2026-05', { month: 'long' }), 'May');
});
