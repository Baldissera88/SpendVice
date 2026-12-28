// Travel mode: the daily budget, the bank's real rate, the suggestion and the summary.

import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultState } from '../www/js/store.js';
import {
  addDays, dateRange, tripLength, tripPhase, tripStats, localCurrency, bankRate, bankFees, converterRate, quickAmounts,
  suggestTrip, tripSummary, recentlyEnded,
} from '../www/js/travel.js';

let n = 0;
const at = (date, hour = 12) => new Date(`${date}T${String(hour).padStart(2, '0')}:00:00`).toISOString();
const buy = (date, home, extra = {}) => ({
  id: `p${++n}`, at: at(date), amount: home, currency: 'DKK', home, homeSource: 'same', category: 'other', mergedFrom: [], ...extra,
});
const bankBuy = (date, amount, home, extra = {}) => buy(date, home, { amount, currency: 'SEK', homeSource: 'bank', ...extra });
const trip = (extra = {}) => ({ id: 't', name: 'Sample Trip', from: '2026-06-10', to: '2026-06-14', budget: null, dailyBudget: null, currency: null, ...extra });
const state = (purchases = [], trips = [trip()], rates = {}) => {
  const s = defaultState();
  Object.assign(s.settings, { home: 'DKK', feePct: 0 });
  return Object.assign(s, { purchases, trips, rates: { DKK: rates } });
};

test('dates run over month and year ends and the spring clock change', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.deepEqual(dateRange('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(tripLength(trip({ from: '2026-03-27', to: '2026-04-02' })), 7);
  assert.equal(tripLength(trip({ from: '2026-06-10', to: '2026-06-10' })), 1);
  assert.equal(tripPhase(trip(), '2026-06-09'), 'upcoming');
  assert.equal(tripPhase(trip(), '2026-06-14'), 'active');
  assert.equal(tripPhase(trip(), '2026-06-15'), 'ended');
});

test('a total budget is shared over the days that are left', () => {
  const s = state([buy('2026-06-10', 300), buy('2026-06-11', 100), buy('2026-06-09', 999)], [trip({ budget: 1000 })]);
  const stats = tripStats(s, s.trips[0], '2026-06-11');
  assert.deepEqual([stats.dayIndex, stats.daysTotal, stats.daysLeft], [2, 5, 4]);
  assert.deepEqual([stats.total, stats.today, stats.allowance, stats.todayLeft], [400, 100, 175, 75]);
  // 600 left over the three days after today.
  assert.equal(stats.perDayRest, 200);
  assert.equal(stats.perDay, 200);
  assert.equal(stats.dayLimit, 200);
  assert.deepEqual(stats.days.map((d) => [d.total, d.future]), [[300, false], [100, false], [0, true], [0, true], [0, true]]);
});

test('a daily budget wins for today, the total still drives the rest of the trip', () => {
  const s = state([buy('2026-06-10', 500)], [trip({ budget: 1000, dailyBudget: 150 })]);
  const stats = tripStats(s, s.trips[0], '2026-06-10');
  assert.deepEqual([stats.allowance, stats.todayLeft, stats.perDayRest], [150, -350, 125]);
  const only = state([buy('2026-06-12', 40)], [trip({ dailyBudget: 150 })]);
  const other = tripStats(only, only.trips[0], '2026-06-12');
  assert.deepEqual([other.todayLeft, other.perDayRest, other.left], [110, null, null]);
});

test('on the last day nothing is left for later days', () => {
  const s = state([buy('2026-06-10', 700), buy('2026-06-14', 100)], [trip({ budget: 1000 })]);
  const stats = tripStats(s, s.trips[0], '2026-06-14');
  assert.deepEqual([stats.daysLeft, stats.allowance, stats.todayLeft, stats.perDayRest, stats.left], [1, 300, 200, null, 200]);
});

test('an overspent budget never gives a negative share', () => {
  const s = state([buy('2026-06-10', 1200)], [trip({ budget: 1000 })]);
  const stats = tripStats(s, s.trips[0], '2026-06-12');
  assert.deepEqual([stats.allowance, stats.todayLeft, stats.perDayRest, stats.left], [0, 0, 0, -200]);
});

test('trips of one day, without purchases, before they start and after they end', () => {
  const one = state([], [trip({ to: '2026-06-10', budget: 100 })]);
  const stats = tripStats(one, one.trips[0], '2026-06-10');
  assert.deepEqual([stats.daysTotal, stats.daysLeft, stats.allowance, stats.perDayRest, stats.total, stats.perDay], [1, 1, 100, null, 0, 0]);
  const before = tripStats(one, one.trips[0], '2026-06-01');
  assert.deepEqual([before.phase, before.dayIndex, before.allowance, before.todayLeft], ['upcoming', 0, null, null]);
  const after = tripStats(one, one.trips[0], '2026-07-01');
  assert.deepEqual([after.phase, after.daysLeft, after.allowance], ['ended', 0, null]);
});

test('pending purchases are counted apart', () => {
  const s = state([buy('2026-06-10', null, { currency: 'THB', amount: 100, homeSource: 'rate' })]);
  const stats = tripStats(s, s.trips[0], '2026-06-10');
  assert.deepEqual([stats.total, stats.pending], [0, 1]);
});

test('the local currency is chosen, or the most used foreign one', () => {
  const s = state([bankBuy('2026-06-10', 10, 7), bankBuy('2026-06-11', 10, 7), buy('2026-06-10', 5, { currency: 'EUR' }), buy('2026-06-10', 1)]);
  assert.equal(localCurrency(s, s.trips[0]), 'SEK');
  assert.equal(localCurrency(s, trip({ currency: 'NOK' })), 'NOK');
  assert.equal(localCurrency(s, trip({ currency: 'DKK' })), null);
  assert.equal(localCurrency(state([buy('2026-06-10', 1)]), trip()), null);
});

test('the fee is the bank’s markup over the ECB rate of the day', () => {
  // The owner's example: 790,00 SEK charged as 530,75 DKK, 1,01 % over the reference rate.
  const ecb = 790 / (530.75 / 1.0101);
  const s = state([bankBuy('2026-06-10', 790, 530.75)], [trip()], { '2026-06-10': { SEK: ecb } });
  const fees = bankFees(s, s.purchases);
  assert.equal(fees.count, 1);
  assert.ok(Math.abs(fees.pct - 1.01) < 1e-9, String(fees.pct));
  assert.equal(fees.fee, 5.31);
  const rate = bankRate(s, s.purchases, 'SEK');
  assert.ok(Math.abs(rate.rate - 530.75 / 790) < 1e-12);
  assert.ok(Math.abs(rate.ecbRate - 1 / ecb) < 1e-12);
});

test('no fee is shown that cannot be computed', () => {
  // Only the rate of another day is cached; estimates and manual amounts never count.
  const s = state([bankBuy('2026-06-11', 100, 70), buy('2026-06-10', 70, { currency: 'SEK', amount: 100, homeSource: 'rate' }),
    buy('2026-06-10', 90, { currency: 'SEK', amount: 100, homeSource: 'manual' })], [trip()], { '2026-06-10': { SEK: 1.5 } });
  assert.equal(bankFees(s, s.purchases), null);
  const rate = bankRate(s, s.purchases, 'SEK');
  assert.deepEqual([rate.rate, rate.count, rate.ecbRate, rate.fees], [0.7, 1, null, null]);
  assert.equal(bankRate(s, s.purchases, 'NOK'), null);
});

test('the converter uses the bank’s rate, else an estimate with the card fee', () => {
  const s = state([bankBuy('2026-06-10', 200, 134)], [trip()], { '2026-06-09': { SEK: 1.6, NOK: 1.6 } });
  s.settings.feePct = 2;
  assert.deepEqual(converterRate(s, s.trips[0], 'SEK', '2026-06-12'), { rate: 0.67, kind: 'bank' });
  const estimate = converterRate(s, s.trips[0], 'NOK', '2026-06-12');
  assert.deepEqual([estimate.kind, estimate.date, estimate.feePct], ['estimate', '2026-06-09', 2]);
  assert.ok(Math.abs(estimate.rate - 1.02 / 1.6) < 1e-12);
  assert.equal(converterRate(s, s.trips[0], 'THB', '2026-06-12'), null);
});

test('the quick amounts fit the size of the currency', () => {
  assert.deepEqual(quickAmounts(0.67), [50, 100, 200, 500]);
  assert.deepEqual(quickAmounts(0.2), [100, 200, 500, 1000]);
  assert.deepEqual(quickAmounts(0.043), [500, 1000, 2000, 5000]);
  assert.deepEqual(quickAmounts(7.46), [5, 10, 20, 50]);
  assert.deepEqual(quickAmounts(0), [10, 20, 50, 100]);
});

const abroad = (date, extra = {}) => buy(date, 70, { currency: 'SEK', amount: 100, ...extra });

test('a trip is suggested after foreign purchases on two days', () => {
  const s = state([abroad('2026-12-31'), abroad('2027-01-02')], []);
  assert.deepEqual(suggestTrip(s, '2027-01-02'), { currency: 'SEK', from: '2026-12-31', to: '2027-01-02' });
  // One day is not enough, nor are two currencies, subscriptions or old purchases.
  assert.equal(suggestTrip(state([abroad('2026-06-10'), abroad('2026-06-10')], []), '2026-06-11'), null);
  assert.equal(suggestTrip(state([abroad('2026-06-10'), abroad('2026-06-11', { currency: 'NOK' })], []), '2026-06-11'), null);
  assert.equal(suggestTrip(state([abroad('2026-06-10', { category: 'subs' }), abroad('2026-06-11', { category: 'subs' })], []), '2026-06-11'), null);
  assert.equal(suggestTrip(s, '2027-02-01'), null);
});

test('no suggestion for days a trip covers, or after "not now"', () => {
  const s = state([abroad('2026-06-10'), abroad('2026-06-11')]);
  assert.equal(suggestTrip(s, '2026-06-11'), null);
  s.trips = [];
  s.settings.travelDismissed = { SEK: '2026-06-11' };
  assert.equal(suggestTrip(s, '2026-06-11'), null);
  // Weeks later it is a new journey.
  s.purchases.push(abroad('2026-07-10'), abroad('2026-07-11'));
  assert.equal(suggestTrip(s, '2026-07-11').from, '2026-07-10');
});

test('the summary adds up the trip', () => {
  const s = state([bankBuy('2026-06-10', 100, 70, { category: 'dining' }), buy('2026-06-12', 200, { category: 'travel' }), buy('2026-06-13', 30, { category: 'dining' })],
    [trip({ budget: 250 })], { '2026-06-10': { SEK: 1.5 } });
  const sum = tripSummary(s, s.trips[0], '2026-06-20');
  assert.deepEqual([sum.total, sum.count, sum.days, sum.perDay, sum.left], [300, 3, 5, 60, -50]);
  assert.deepEqual(sum.topDay, { date: '2026-06-12', total: 200 });
  assert.deepEqual(sum.categories, [{ id: 'travel', total: 200 }, { id: 'dining', total: 100 }]);
  assert.deepEqual([sum.fees.fee, sum.fees.count], [3.33, 1]);
  const empty = tripSummary(state(), trip(), '2026-06-20');
  assert.deepEqual([empty.total, empty.topDay, empty.fees, empty.categories], [0, null, null, []]);
});

test('a trip counts as just ended for three days, and only with purchases', () => {
  const s = state([buy('2026-06-12', 10)]);
  assert.equal(recentlyEnded(s, '2026-06-14').length, 0);
  assert.equal(recentlyEnded(s, '2026-06-17').length, 1);
  assert.equal(recentlyEnded(s, '2026-06-18').length, 0);
  assert.equal(recentlyEnded(state(), '2026-06-15').length, 0);
});
