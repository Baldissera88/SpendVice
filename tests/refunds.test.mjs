import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyRefund, net, refundedAmount, remaining, addRefund, removeRefund, unmatchedRefunds, candidatesFor, attachRefund,
  refundTotals, WINDOW_DAYS,
} from '../www/js/refunds.js';
import { ingest, retryPending, saveEdit } from '../www/js/ingest.js';
import { sum, byCategory, byDay, monthStatus, tripStatus, tripPerDay, budgetForNative, budgetStatus } from '../www/js/totals.js';
import { defaultState, migrate } from '../www/js/store.js';
import { setLocale } from '../www/js/i18n/index.js';

setLocale('system', ['da-DK']);

const AT = new Date(2026, 5, 10, 12, 0).getTime();
const DAY = 86400000;
let n = 0;

const danish = () => {
  const state = defaultState();
  state.settings.home = 'DKK';
  state.rates = { DKK: { '2026-06-10': { SEK: 1.5, EUR: 0.134 } } };
  return state;
};
const buy = (state, amount, merchant = 'Sample Store', extra = {}) => {
  const { pkg = 'com.example.bank', currency = 'DKK', postedAt = AT, ...rest } = extra;
  ingest(state, [{ id: `p${++n}`, pkg, appLabel: pkg, amount, currency, merchant, postedAt, ...rest }]);
  return state.purchases.at(-1);
};
const back = (amount, extra = {}) => ({
  id: `f${++n}`, kind: 'refund', pkg: 'com.example.bank', amount, currency: 'DKK', merchant: 'Sample Store',
  postedAt: AT + DAY, ...extra,
});

test('a part and then the rest is a full refund', () => {
  const s = danish();
  const p = buy(s, 100);
  assert.equal(applyRefund(s, back(40)).purchase, p);
  assert.deepEqual([p.refunded, net(p), remaining(p)], [40, 60, 60]);
  assert.equal(applyRefund(s, back(60, { postedAt: AT + 2 * DAY })).purchase, p);
  assert.deepEqual([p.refunded, net(p), remaining(p), p.refunds.length], [100, 0, 0, 2]);
  assert.equal(s.purchases.length, 1);
  assert.deepEqual(refundTotals(s.purchases), { refunded: 100, unmatched: 0, count: 2 });
});

test('a refund larger than what is left stays unmatched; by hand it is capped', () => {
  const s = danish();
  const p = buy(s, 100);
  applyRefund(s, back(70));
  assert.equal(applyRefund(s, back(31)).purchase, null);
  assert.equal(net(p), 30);
  assert.equal(unmatchedRefunds(s).length, 1);
  assert.equal(addRefund(s, p.id, 500).amount, 30);
  assert.equal(net(p), 0);
  assert.equal(addRefund(s, p.id, 1), null);
  assert.equal(sum(s.purchases).total, -31);
});

test('the same refund counts once, matched or not', () => {
  const s = danish();
  const p = buy(s, 100);
  const one = back(40);
  applyRefund(s, one);
  assert.equal(applyRefund(s, { ...one }).purchase, p);
  const two = back(12, { merchant: 'Sample Cinema' });
  applyRefund(s, two);
  applyRefund(s, two);
  assert.deepEqual([p.refunds.length, unmatchedRefunds(s).length], [1, 1]);
  // Delivered again through the inbox after a failed save, and after a reload.
  const again = migrate(structuredClone(s));
  ingest(again, [one, two]);
  assert.deepEqual([again.purchases.length, again.purchases[0].refunds.length], [2, 1]);
});

test('two reports of the same money count once, two statement lines twice', () => {
  const s = danish();
  const p = buy(s, 300);
  applyRefund(s, back(50));
  applyRefund(s, back(50, { pkg: 'com.example.wallet', postedAt: AT + DAY + 60000 }));
  applyRefund(s, back(50, { pkg: undefined, postedAt: AT + 2 * DAY }));
  assert.deepEqual([p.refunds.length, net(p)], [1, 250]);
  applyRefund(s, back(50, { pkg: undefined, postedAt: AT + 2 * DAY }));
  applyRefund(s, back(50, { pkg: undefined, postedAt: AT + 2 * DAY }));
  assert.deepEqual([p.refunds.length, net(p)], [3, 150]);
});

test('the bank’s word for a refund typed by hand is not counted again', () => {
  const s = danish();
  const p = buy(s, 100);
  addRefund(s, p.id, null, AT + DAY);
  assert.equal(applyRefund(s, back(100, { postedAt: AT + 4 * DAY })).purchase, p);
  assert.deepEqual([p.refunds.length, unmatchedRefunds(s).length, sum(s.purchases).total], [1, 0, 0]);
});

test('only the same shop, within 90 days, and not a purchase made later', () => {
  const s = danish();
  buy(s, 100);
  assert.equal(applyRefund(s, back(10, { merchant: 'Corner Deli' })).purchase, null);
  assert.equal(applyRefund(s, back(11, { merchant: '' })).purchase, null);
  assert.equal(applyRefund(s, back(12, { postedAt: AT + (WINDOW_DAYS + 1) * DAY })).purchase, null);
  assert.equal(applyRefund(s, back(13, { postedAt: AT - 5 * DAY })).purchase, null);
  assert.ok(applyRefund(s, back(14, { postedAt: AT + WINDOW_DAYS * DAY })).purchase);
  assert.ok(applyRefund(s, back(15, { merchant: 'SAMPLE STORE 0042' })).purchase);
  assert.equal(unmatchedRefunds(s).length, 4);
});

test('the most recent purchase first, but the one paid exactly that before it', () => {
  const s = danish();
  const exact = buy(s, 80);
  const newer = buy(s, 200, 'Sample Store', { postedAt: AT + DAY });
  assert.equal(applyRefund(s, back(80, { postedAt: AT + 2 * DAY })).purchase, exact);
  assert.equal(applyRefund(s, back(20, { postedAt: AT + 2 * DAY })).purchase, newer);
});

test('currencies: the shop’s own, the home amount, or nothing', () => {
  const s = danish();
  const sek = buy(s, 150, 'Sample Kiosk', { currency: 'SEK', home: 103 });
  assert.equal(applyRefund(s, back(75, { currency: 'SEK', merchant: 'Sample Kiosk' })).purchase, sek);
  assert.deepEqual([net(sek), sek.refunded], [51.5, 51.5]);
  // The rest, told in kroner as the bank paid it.
  assert.equal(applyRefund(s, back(51.5, { merchant: 'Sample Kiosk' })).purchase, sek);
  assert.equal(net(sek), 0);

  const eur = buy(s, 10, 'Sample Cinema', { currency: 'EUR', home: 75 });
  assert.equal(applyRefund(s, back(10, { currency: 'USD', merchant: 'Sample Cinema' })).purchase, null);
  assert.equal(applyRefund(s, back(11, { currency: 'USD', home: 75, merchant: 'Sample Cinema' })).purchase, eur);
  assert.equal(net(eur), 0);

  // An estimate and the bank's figure may differ a little.
  const estimate = buy(s, 100, 'Sample Hotel', { currency: 'EUR' });
  applyRefund(s, back(estimate.home + 3, { merchant: 'Sample Hotel' }));
  assert.equal(net(estimate), 0);
});

test('a purchase waiting for a rate takes its refund and nets once converted', () => {
  const s = danish();
  s.rates = {};
  const p = buy(s, 100, 'Sample Cafe', { currency: 'SEK' });
  applyRefund(s, back(25, { currency: 'SEK', merchant: 'Sample Cafe' }));
  assert.deepEqual([p.pending, sum([p]).total, sum([p]).pending], [true, 0, 1]);
  s.rates = { DKK: { '2026-06-10': { SEK: 2 } } };
  retryPending(s);
  assert.deepEqual([p.home, net(p), p.refunded], [50, 37.5, 12.5]);
});

test('unusable input changes nothing', () => {
  const s = danish();
  buy(s, 100);
  const before = structuredClone(s);
  for (const bad of [null, {}, back(0), back(-5), back(NaN), back(Infinity), back(5, { id: '' }), back(5, { currency: 'kr' }),
    back(5, { postedAt: 'x' })]) {
    assert.deepEqual(applyRefund(s, bad), { purchase: null });
  }
  assert.deepEqual(s, before);
});

test('two apps about one purchase keep its refunds when they are joined', () => {
  const s = danish();
  s.rates = {};
  const bank = buy(s, 200, 'Sample Store');
  buy(s, 300, 'Sample Store', { currency: 'SEK', pkg: 'com.example.wallet', postedAt: AT + 60000 });
  const wallet = s.purchases.at(-1);
  assert.notEqual(wallet, bank);
  applyRefund(s, back(150, { currency: 'SEK' }));
  assert.equal(refundedAmount(wallet), 150);
  s.rates = { DKK: { '2026-06-10': { SEK: 1.5 } } };
  retryPending(s);
  assert.equal(s.purchases.length, 1);
  assert.deepEqual([s.purchases[0].currency, net(s.purchases[0])], ['SEK', 100]);
});

test('a deleted purchase takes its refunds along and a later report is kept unmatched', () => {
  const s = danish();
  const p = buy(s, 100);
  applyRefund(s, back(40));
  s.purchases = s.purchases.filter((x) => x !== p);
  assert.equal(sum(s.purchases).total, 0);
  assert.equal(applyRefund(s, back(60, { postedAt: AT + 3 * DAY })).purchase, null);
  assert.equal(sum(s.purchases).total, -60);
});

test('removing: by hand it goes, from the bank it is only unlinked', () => {
  const s = danish();
  const p = buy(s, 100);
  addRefund(s, p.id, 10);
  const told = back(20);
  applyRefund(s, told);
  assert.equal(removeRefund(s, p.id, p.refunds[0].id), true);
  assert.equal(net(p), 80);
  assert.equal(removeRefund(s, p.id, told.id), true);
  assert.deepEqual([net(p), p.refunds, p.refunded, unmatchedRefunds(s).length], [100, undefined, undefined, 1]);
  applyRefund(s, told);
  assert.equal(net(p), 100);
  assert.equal(removeRefund(s, p.id, 'none'), false);
});

test('an unmatched refund can be linked later, in part or whole', () => {
  const s = danish();
  const loose = back(100, { merchant: 'Sample Outlet' });
  applyRefund(s, loose);
  const [entry] = unmatchedRefunds(s);
  assert.deepEqual([entry.amount, entry.home, entry.kind, sum(s.purchases).total, sum(s.purchases).count], [-100, -100, 'refund', -100, 0]);
  const small = buy(s, 30, 'Other Shop', { postedAt: AT - DAY });
  const big = buy(s, 90, 'Sample Outlet Ltd', { postedAt: AT - 2 * DAY });
  assert.deepEqual(candidatesFor(s, entry.id), [big, small]);
  assert.equal(attachRefund(s, entry.id, small.id), true);
  assert.deepEqual([net(small), unmatchedRefunds(s)[0].amount], [0, -70]);
  assert.equal(attachRefund(s, entry.id, big.id), true);
  assert.deepEqual([net(big), unmatchedRefunds(s).length, sum(s.purchases).total], [20, 0, 20]);
  applyRefund(s, loose);
  assert.equal(unmatchedRefunds(s).length, 0);
  assert.equal(attachRefund(s, 'none', big.id), false);
});

test('totals, categories, days, budgets and trips are net of refunds', () => {
  const s = danish();
  s.settings.monthBudget = 1000;
  s.settings.alerts = true;
  s.trips = [{ id: 't', name: 'Sample Trip', from: '2026-06-10', to: '2026-06-11', budget: 500, dailyBudget: null, currency: null }];
  const a = buy(s, 400, 'Sample Store');
  buy(s, 100, 'Corner Deli');
  applyRefund(s, back(400));
  assert.equal(sum(s.purchases).total, 100);
  assert.equal(sum(s.purchases).count, 2);
  assert.equal(monthStatus(s, '2026-06').spent, 100);
  assert.equal(tripStatus(s, s.trips[0]).spent, 100);
  assert.equal(tripPerDay(s, s.trips[0], '2026-06-11'), 50);
  assert.equal(byDay(s.purchases)[0].total, 100);
  assert.deepEqual(byCategory(s.purchases).map((c) => c.total), [100]);
  assert.ok(!byCategory(s.purchases).some((c) => c.id === a.category && c.total === 400));
  const { periods } = budgetForNative(s, new Date(2026, 5, 10, 18, 0));
  assert.deepEqual(periods.filter((x) => x.key === 'm:2026-06' || x.key === 't:t').map((x) => x.spent), [100, 100]);
  assert.deepEqual(budgetStatus(-20, 100), { spent: 0, limit: 100, pct: 0, level: 'ok' });
});

test('editing keeps refunds in step and an unmatched refund stays money back', () => {
  const s = danish();
  const p = buy(s, 100);
  applyRefund(s, back(50));
  const edit = { at: p.at, merchant: p.merchant, category: p.category, amount: 40, currency: 'DKK', note: '' };
  saveEdit(s, p.id, edit);
  assert.deepEqual([net(p), p.refunded, remaining(p)], [0, 40, 0]);
  applyRefund(s, back(9, { merchant: 'Corner Deli' }));
  const [entry] = unmatchedRefunds(s);
  saveEdit(s, entry.id, { ...edit, merchant: 'Sample Deli', amount: 9, note: 'x' });
  assert.deepEqual([entry.amount, entry.home], [-9, -9]);
});

test('what a reload keeps still adds up', () => {
  const s = danish();
  const p = buy(s, 100, 'Sample Store', { currency: 'SEK', home: 70 });
  applyRefund(s, back(40, { currency: 'SEK' }));
  applyRefund(s, back(5, { merchant: 'Corner Deli' }));
  const loaded = migrate(structuredClone(s));
  assert.deepEqual(loaded, migrate(structuredClone(loaded)));
  assert.equal(net(loaded.purchases[0]), net(p));
  assert.equal(net(loaded.purchases[1]), -5);
  assert.equal(net({ home: 100, refunded: 30, amount: 100 }), 70);
  assert.equal(remaining({ home: 100, refunded: 30, amount: 100 }), 70);
});

test('a card refund never attaches itself to a cash purchase; by hand it can', () => {
  const s = danish();
  const p = buy(s, 100);
  p.paidWith = 'cash';
  assert.equal(applyRefund(s, back(100)).purchase, null);
  assert.deepEqual([p.refunds, unmatchedRefunds(s).length], [undefined, 1]);
  const [entry] = unmatchedRefunds(s);
  assert.deepEqual(candidatesFor(s, entry.id).map((x) => x.id), [p.id]);
  assert.equal(attachRefund(s, entry.id, p.id), true);
  assert.equal(remaining(p), 0);
});

test('money handed back over the counter is not confirmed by a card refund', () => {
  const s = danish();
  const p = buy(s, 100);
  p.paidWith = 'cash';
  addRefund(s, p.id, 100, AT + DAY);
  applyRefund(s, back(100));
  assert.deepEqual([p.refunds.map((r) => r.source), unmatchedRefunds(s).length], [['manual'], 1]);
});
