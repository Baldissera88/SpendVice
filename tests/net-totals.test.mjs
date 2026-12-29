// Every figure outside totals.js that adds up money shows it after refunds.

import test from 'node:test';
import assert from 'node:assert/strict';

import { ingest } from '../www/js/ingest.js';
import { applyRefund, addRefund, net } from '../www/js/refunds.js';
import { toCsv } from '../www/js/export.js';
import { tripStats, tripSummary, suggestTrip, localCurrency } from '../www/js/travel.js';
import { saveSplit, balances, addPerson, splitRestEqually, splitOf, ME } from '../www/js/split.js';
import { weekInsight, feesPaid } from '../www/js/insights.js';
import { findSubscriptions } from '../www/js/subscriptions.js';
import { changeHome } from '../www/js/home-currency.js';
import { defaultState } from '../www/js/store.js';
import { setLocale } from '../www/js/i18n/index.js';

setLocale('en', ['en-GB']);

let n = 0;
const danish = () => {
  const s = defaultState();
  s.settings.home = 'DKK';
  s.rates = { DKK: { '2026-06-10': { SEK: 1.5, EUR: 0.134 } } };
  return s;
};
const at = (day, hour = 12) => new Date(2026, 5, day, hour).getTime();
const buy = (s, amount, merchant, day = 10, extra = {}) => {
  ingest(s, [{ id: `p${++n}`, pkg: 'com.example.bank', appLabel: 'Example Bank', amount, currency: 'DKK', merchant, postedAt: at(day), ...extra }]);
  return s.purchases.at(-1);
};
// A refund that fits no purchase: an entry of its own.
const loose = (s, amount, day = 10, extra = {}) => applyRefund(s, {
  id: `l${++n}`, kind: 'refund', pkg: 'com.example.bank', amount, currency: 'DKK', merchant: 'Nowhere Shop', postedAt: at(day, 15), ...extra,
});
const trip = { id: 't', name: 'Sample Trip', from: '2026-06-10', to: '2026-06-11', budget: 1000 };

test('the CSV file has the amount after refunds', () => {
  const s = danish();
  const p = buy(s, 100, 'Corner Deli');
  addRefund(s, p.id, 40, at(10, 13));
  const row = toCsv(s.purchases, [], 'DKK').split('\r\n')[1].split(',');
  assert.equal(row[4], '100.00', 'what was paid stays');
  assert.equal(row[7], '60.00', 'the home amount is net');
});

test('trip days and the trip summary are net', () => {
  const s = danish();
  s.trips = [trip];
  const p = buy(s, 100, 'Corner Deli');
  buy(s, 30, 'Night Market', 11);
  addRefund(s, p.id, 40, at(10, 13));
  const stats = tripStats(s, trip, '2026-06-10');
  assert.equal(stats.today, 60);
  assert.deepEqual(stats.days.map((d) => d.total), [60, 30]);
  assert.equal(tripSummary(s, trip, '2026-06-12').topDay.total, 60);
});

test('money back does not count as travel', () => {
  const s = danish();
  loose(s, 10, 9, { currency: 'SEK' });
  loose(s, 10, 10, { currency: 'SEK' });
  assert.equal(suggestTrip(s, '2026-06-10'), null);
  assert.equal(localCurrency(s, trip), null);
});

test('splits share what was paid after refunds', () => {
  const s = danish();
  s.trips = [trip];
  const alex = addPerson(s, 't', 'Alex').id;
  const p = buy(s, 100, 'Corner Deli');
  buy(s, 50, 'Night Market');
  saveSplit(s, p, { tripId: 't', payer: ME, method: 'equal', parts: { [ME]: 1, [alex]: 1 } });
  addRefund(s, p.id, 40, at(10, 13));
  const result = balances(s, trip);
  assert.equal(result.net[alex], -3000);
  assert.equal(result.mine, 80);
});

test('an unmatched refund lowers your share and is never split', () => {
  const s = danish();
  s.trips = [trip];
  addPerson(s, 't', 'Alex');
  buy(s, 50, 'Night Market');
  loose(s, 20);
  const entry = s.purchases.at(-1);
  assert.equal(splitRestEqually(s, trip), 1);
  assert.equal(splitOf(s, entry), null);
  assert.equal(balances(s, trip).mine, 5, 'half of 50, less the 20 that came back');
});

test('the weekly insight is net', () => {
  const s = danish();
  const big = buy(s, 500, 'Sample Store', 9);
  buy(s, 80, 'Corner Deli', 10);
  buy(s, 70, 'Corner Deli', 11);
  addRefund(s, big.id, null, at(9, 13));
  loose(s, 5, 13);
  const week = weekInsight(s, '2026-06-16', 1);
  assert.equal(week.total, 145);
  assert.equal(week.biggest.merchant, 'Corner Deli');
  assert.equal(net(week.biggest), 80);
  assert.equal(week.shop.total, 150);
  // Three of the six days have no purchase: the refund on the 13th is not one.
  assert.equal(week.freeDays, 3);
  assert.equal(feesPaid(s.purchases, s).count, 0);
});

test('a fully refunded charge is not part of a subscription', () => {
  const s = danish();
  const dates = [3, 4, 5, 6].map((m) => new Date(2026, m - 1, 5, 12).getTime());
  for (const postedAt of dates) buy(s, 79, 'Example Stream', 10, { postedAt });
  assert.equal(findSubscriptions(s, '2026-06-10').length, 1);
  assert.equal(findSubscriptions(s, '2026-06-10')[0].charges.length, 4);
  addRefund(s, s.purchases[3].id, null, at(6));
  assert.equal(findSubscriptions(s, '2026-06-10')[0].charges.length, 3);
});

test('a new home currency recalculates what was refunded', () => {
  const s = danish();
  s.rates.EUR = { '2026-06-10': { DKK: 7.5 } };
  const p = buy(s, 150, 'Corner Deli');
  addRefund(s, p.id, 75, at(10, 13));
  assert.equal(p.refunded, 75);
  changeHome(s, 'EUR', '2026-06-10');
  assert.deepEqual([p.home, p.refunded, net(p)], [20, 10, 10]);
});
