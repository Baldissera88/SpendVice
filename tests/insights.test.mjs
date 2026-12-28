import test from 'node:test';
import assert from 'node:assert/strict';

import { weekStartDay, weekOf, lastWeek, weekInsight, hasUnseenWeek, feesPaid, monthTrend, shiftMonth } from '../www/js/insights.js';
import { defaultState } from '../www/js/store.js';

let serial = 0;
const buy = (date, merchant, home, extra = {}) => ({
  id: `p${++serial}`, at: new Date(`${date}T12:00:00`).toISOString(), amount: home, currency: 'DKK', home,
  homeSource: 'same', merchant, category: 'other', catManual: false, source: null, pkgs: [], note: '', mergedFrom: [],
  pending: false, ...extra,
});
const state = (...purchases) => {
  const s = defaultState();
  s.settings.home = 'DKK';
  s.purchases = purchases.flat();
  return s;
};
// Wednesday; with Monday weeks the last week is 8–14 June.
const TODAY = '2026-06-17';
const food = { category: 'dining' };

test('the week starts where the locale says', () => {
  assert.equal(weekStartDay('da-DK'), 1);
  assert.equal(weekStartDay('en-US'), 7);
  assert.deepEqual(weekOf('2026-06-14', 1), { from: '2026-06-08', to: '2026-06-14' });
  assert.deepEqual(weekOf('2026-06-14', 7), { from: '2026-06-14', to: '2026-06-20' });
  assert.deepEqual(lastWeek(TODAY, 1), { from: '2026-06-08', to: '2026-06-14' });
  assert.deepEqual(lastWeek(TODAY, 7), { from: '2026-06-07', to: '2026-06-13' });
  assert.deepEqual(lastWeek('2027-01-04', 1), { from: '2026-12-28', to: '2027-01-03' });
  assert.deepEqual(lastWeek('2027-01-03', 1), { from: '2026-12-21', to: '2026-12-27' });
});

test('nothing to say before the first week with purchases is over', () => {
  assert.equal(weekInsight(state(), TODAY, 1), null);
  assert.equal(weekInsight(state(buy('2026-06-16', 'Corner Deli', 10)), TODAY, 1), null);
});

test('a first week has no comparisons', () => {
  const w = weekInsight(state(buy('2026-06-10', 'Corner Deli', 80, food)), TODAY, 1);
  assert.deepEqual([w.total, w.previous, w.average, w.freeDays, w.days], [80, null, null, 4, 5]);
  assert.deepEqual(w.headline, { id: 'first', amount: 80, category: 'dining' });
  assert.equal(w.categories[0].change, null);
});

const history = () => state(
  buy('2026-05-11', 'Corner Deli', 400, food),
  buy('2026-05-19', 'Corner Deli', 600, food),
  buy('2026-05-26', 'Corner Deli', 500, food),
  buy('2026-06-02', 'Corner Deli', 700, food),
  buy('2026-06-03', 'Netto Eksempel', 300, { category: 'groceries' }),
  buy('2026-06-08', 'Corner Deli', 100, food),
  buy('2026-06-08', 'CORNER DELI 4471', 120, food),
  buy('2026-06-12', 'Netto Eksempel', 400, { category: 'groceries' }),
  buy('2026-06-14', 'Kino Eksempel', 200, { category: 'fun' }),
  // Outside the week, and waiting for a rate inside it.
  buy('2026-06-15', 'Corner Deli', 999, food),
  buy('2026-06-13', 'Hotel Eksempel', null, { currency: 'AED', amount: 50, homeSource: 'rate', pending: true, category: 'travel' }),
);

test('totals, comparisons, top categories, shop and days', () => {
  const w = weekInsight(history(), TODAY, 1);
  assert.deepEqual([w.total, w.pending, w.count, w.previous, w.average, w.averageWeeks], [820, 1, 5, 1000, 625, 4]);
  assert.equal(w.biggest.merchant, 'Netto Eksempel');
  assert.deepEqual(w.categories.map((c) => [c.id, c.total, c.change]),
    [['groceries', 400, 100], ['dining', 220, -480], ['fun', 200, 200]]);
  assert.deepEqual(w.shop, { name: 'CORNER DELI 4471', visits: 2, total: 220 });
  assert.deepEqual([w.freeDays, w.days], [3, 7]);
  assert.deepEqual(w.headline, { id: 'less', amount: 180, ratio: 1 - 820 / 1000, category: 'dining' });
});

test('headlines for more, much more, about the same, from nothing and a quiet week', () => {
  const two = (before, now) => weekInsight(state(
    buy('2026-06-01', 'A Shop', before, food), buy('2026-06-09', 'B Shop', now, { category: 'fun' })), TODAY, 1).headline;
  assert.deepEqual([two(100, 150).id, two(100, 150).category], ['more', 'fun']);
  assert.equal(two(100, 500).id, 'muchMore');
  assert.equal(two(100, 102).id, 'same');
  const gap = state(buy('2026-05-20', 'A Shop', 50), buy('2026-06-09', 'B Shop', 80));
  assert.equal(weekInsight(gap, TODAY, 1).headline.id, 'fromZero');
  const quiet = weekInsight(state(buy('2026-06-01', 'A Shop', 50)), TODAY, 1);
  assert.deepEqual([quiet.headline.id, quiet.total, quiet.freeDays, quiet.shop, quiet.biggest], ['quiet', 0, 7, null, null]);
  const waiting = weekInsight(state(buy('2026-06-09', 'A Shop', null, { amount: 5, currency: 'AED', pending: true })), TODAY, 1);
  assert.equal(waiting.headline.id, 'pending');
});

test('fees are what the bank took above the reference rate', () => {
  const s = state(
    buy('2026-06-09', 'A', 102, { currency: 'SEK', amount: 150, homeSource: 'bank' }),
    // Not from the bank, and one without a rate near its date.
    buy('2026-06-09', 'B', 70, { currency: 'EUR', amount: 10, homeSource: 'rate' }),
    buy('2026-06-09', 'C', 500, { currency: 'THB', amount: 2000, homeSource: 'bank' }),
  );
  s.rates = { DKK: { '2026-06-08': { SEK: 1.5 }, '2026-05-01': { THB: 5 } } };
  assert.deepEqual(feesPaid(s.purchases, s), { fee: 2, count: 1, unknown: 1, pct: 0.02 });
  s.purchases[0].home = 99;
  assert.equal(feesPaid(s.purchases, s).fee, -1);
});

test('the dot shows for an unseen finished week with purchases', () => {
  const s = history();
  assert.equal(hasUnseenWeek(s, TODAY, 1), true);
  s.insights.lastSeenWeek = '2026-06-08';
  assert.equal(hasUnseenWeek(s, TODAY, 1), false);
  assert.equal(hasUnseenWeek(s, '2026-06-23', 1), true);
  // A week without purchases, and the free tier, stay quiet.
  assert.equal(hasUnseenWeek(s, '2026-06-30', 1), false);
  s.insights.lastSeenWeek = null;
  s.settings.pro = false;
  assert.equal(hasUnseenWeek(s, TODAY, 1), false);
});

test('the month trend crosses the year and starts at the first purchase', () => {
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  const s = state(buy('2026-11-30', 'A', 100), buy('2026-12-31', 'A', 300), buy('2027-01-01', 'A', 50));
  const t = monthTrend(s, '2027-01', '2027-01-10');
  assert.deepEqual(t.months.map((m) => [m.month, m.total, m.partial]),
    [['2026-11', 100, false], ['2026-12', 300, false], ['2027-01', 50, true]]);
  assert.equal(t.average, 200);
  const long = state(buy('2025-01-15', 'A', 10), buy('2026-06-01', 'A', 20));
  assert.deepEqual(monthTrend(long, '2026-06', TODAY).months.map((m) => m.month),
    ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']);
  // An old month chosen in the list moves the window back to it.
  assert.equal(monthTrend(long, '2025-01', TODAY).months[0].month, '2025-01');
  assert.equal(monthTrend(state(), '2026-06', TODAY).average, null);
});
