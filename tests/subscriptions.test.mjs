import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeMerchant, nextDate, findSubscriptions, subscriptionTotals, ignoredShops, ignoreShop, restoreShop,
  confirmSubscription, applySubscriptions,
} from '../www/js/subscriptions.js';
import { defaultState, migrate } from '../www/js/store.js';

let serial = 0;
const buy = (date, merchant, amount, extra = {}) => ({
  id: `p${++serial}`, at: new Date(`${date}T12:00:00`).toISOString(), amount, currency: 'DKK', home: amount,
  homeSource: 'same', merchant, category: 'other', catManual: false, source: null, pkgs: [], note: '', mergedFrom: [],
  pending: false, rate: 1, rateDate: date, ...extra,
});
const state = (...purchases) => {
  const s = defaultState();
  s.settings.home = 'DKK';
  s.purchases = purchases.flat();
  return s;
};
const series = (merchant, amount, dates, extra) => dates.map((d) => buy(d, merchant, amount, extra));
const find = (s, today = '2026-06-20') => findSubscriptions(s, today);

test('shop names lose reference numbers, legal forms and punctuation', () => {
  assert.equal(normalizeMerchant('  STREAMLY.COM *8841223 '), 'streamly com');
  assert.equal(normalizeMerchant('Streamly Com'), 'streamly com');
  assert.equal(normalizeMerchant('Cloudbox A/S P1A2B3C4'), 'cloudbox');
  assert.equal(normalizeMerchant('365discount'), '365discount');
  assert.equal(normalizeMerchant('123456'), '123456');
});

test('two monthly charges make a subscription with next date and yearly cost', () => {
  const [s] = find(state(series('Streamly Abonnement', 99, ['2026-05-03', '2026-06-03'])));
  assert.deepEqual([s.name, s.cadence, s.amount, s.home, s.yearly, s.lastDate, s.next, s.cancelled, s.overdue, s.increase],
    ['Streamly Abonnement', 'monthly', 99, 99, 1188, '2026-06-03', '2026-07-03', false, 0, null]);
  assert.equal(find(state(series('Streamly Abonnement', 99, ['2026-06-03']))).length, 0);
});

test('a shop nothing is known about needs three charges, a known kind of subscription two', () => {
  // Two visits a month apart at about the same price.
  const twice = series('Frisor Eksempel', 300, ['2026-05-02', '2026-06-02']);
  assert.deepEqual(find(state(twice)), []);
  assert.equal(find(state(buy('2026-04-02', 'Frisor Eksempel', 300), twice))[0].cadence, 'monthly');
  assert.equal(find(state(series('Avis Abonnement', 99, ['2026-05-03', '2026-06-03']))).length, 1);
  for (const dates of [['2026-03-01', '2026-06-01'], ['2025-06-10', '2026-06-10']]) {
    assert.deepEqual(find(state(series('Water Works', 600, dates))), []);
  }
});

test('weekly needs three charges; quarterly and yearly two', () => {
  assert.equal(find(state(series('Box Club', 50, ['2026-06-05', '2026-06-12']))).length, 0);
  assert.equal(find(state(series('Box Club', 50, ['2026-05-29', '2026-06-05', '2026-06-12'])))[0].cadence, 'weekly');
  assert.equal(find(state(series('Water Works Abonnement', 600, ['2026-03-01', '2026-06-01'])))[0].yearly, 2400);
  const [yearly] = find(state(series('Domain House Abonnement', 120, ['2025-06-10', '2026-06-10'])));
  assert.deepEqual([yearly.cadence, yearly.next, yearly.yearly], ['yearly', '2027-06-10', 120]);
});

test('month ends and year boundaries', () => {
  assert.equal(nextDate(['2025-12-31', '2026-01-31'], 'monthly'), '2026-02-28');
  // The usual day comes back after a short month.
  assert.equal(nextDate(['2025-12-31', '2026-01-31', '2026-02-28'], 'monthly'), '2026-03-31');
  assert.equal(nextDate(['2027-12-31', '2028-01-31'], 'monthly'), '2028-02-29');
  assert.equal(nextDate(['2025-12-15'], 'monthly'), '2026-01-15');
  assert.equal(nextDate(['2025-11-30'], 'quarterly'), '2026-02-28');
  assert.equal(nextDate(['2028-02-29'], 'yearly'), '2029-02-28');
  assert.equal(nextDate(['2026-12-29'], 'weekly'), '2027-01-05');
  const [s] = find(state(series('Streamly Abonnement', 99, ['2025-11-30', '2025-12-31', '2026-01-31', '2026-02-28'])), '2026-03-01');
  assert.deepEqual([s.cadence, s.next, s.charges.length], ['monthly', '2026-03-31', 4]);
});

test('one missed notification does not break a series', () => {
  const [s] = find(state(series('Streamly Abonnement', 99, ['2026-02-03', '2026-03-03', '2026-04-03', '2026-06-03'])));
  assert.equal(s.charges.length, 4);
});

test('a price rise is flagged, also a big one that arrives on schedule', () => {
  const small = find(state(series('Streamly Abonnement', 99, ['2026-04-03', '2026-05-03']), buy('2026-06-03', 'Streamly Abonnement', 109)))[0];
  assert.deepEqual([small.increase.from, small.increase.to], [99, 109]);
  const big = find(state(series('Streamly Abonnement', 99, ['2026-04-03', '2026-05-03']), buy('2026-06-03', 'Streamly Abonnement', 129)));
  assert.equal(big.length, 1);
  assert.deepEqual([big[0].amount, big[0].yearly, big[0].charges.length], [129, 1548, 3]);
  // Below 2 % and price cuts are not flagged.
  assert.equal(find(state(series('Streamly Abonnement', 100, ['2026-05-03']), buy('2026-06-03', 'Streamly Abonnement', 101)))[0].increase, null);
  assert.equal(find(state(series('Streamly Abonnement', 100, ['2026-05-03']), buy('2026-06-03', 'Streamly Abonnement', 95)))[0].increase, null);
});

test('probably cancelled after one and a half intervals, and left out of the total', () => {
  const s = state(series('Streamly Abonnement', 99, ['2026-03-01', '2026-04-01']), series('Cloudbox Abonnement', 20, ['2026-05-10', '2026-06-10']));
  assert.equal(find(s, '2026-05-16').find((x) => x.name === 'Streamly Abonnement').cancelled, false);
  assert.equal(find(s, '2026-05-16').find((x) => x.name === 'Streamly Abonnement').overdue, 15);
  const later = find(s, '2026-06-20');
  assert.deepEqual(later.map((x) => [x.name, x.cancelled]), [['Cloudbox Abonnement', false], ['Streamly Abonnement', true]]);
  assert.deepEqual(subscriptionTotals(later), { count: 1, yearly: 240, monthly: 20, missing: 0 });
});

test('two plans at one shop are two subscriptions', () => {
  const s = state(series('Cloudbox Abonnement', 25, ['2026-05-01', '2026-06-01']), series('Cloudbox Abonnement', 99, ['2026-05-15', '2026-06-15']));
  assert.deepEqual(find(s).map((x) => x.amount).sort((a, b) => a - b), [25, 99]);
});

test('foreign currency is compared as charged; a moving rate is no price rise', () => {
  const euro = (date, home) => buy(date, 'Cloudbox Abonnement', 10, { currency: 'EUR', home, homeSource: 'rate' });
  const [s] = find(state(euro('2026-05-01', 70), euro('2026-06-01', 76)));
  assert.deepEqual([s.currency, s.amount, s.home, s.yearly, s.increase], ['EUR', 10, 76, 912, null]);
  // The newest charge waits for a rate: the one before it gives the cost.
  const [waiting] = find(state(euro('2026-05-01', 70), euro('2026-06-01', null)));
  assert.equal(waiting.yearly, 840);
  const unknown = find(state(euro('2026-05-01', null), euro('2026-06-01', null)));
  assert.deepEqual(subscriptionTotals(unknown), { count: 1, yearly: 0, monthly: 0, missing: 1 });
});

test('habits and one-off repeats are not subscriptions', () => {
  // The same coffee on many days.
  const coffee = series('Corner Coffee', 35, ['2026-05-18', '2026-05-19', '2026-05-22', '2026-05-25', '2026-05-27',
    '2026-06-01', '2026-06-03', '2026-06-08', '2026-06-12', '2026-06-15']);
  assert.deepEqual(find(state(coffee)), []);
  // Three lunches a week apart at the same price.
  assert.deepEqual(find(state(series('Trattoria Eksempel', 385, ['2026-05-22', '2026-05-29', '2026-06-04']))), []);
  // Weekly shopping with changing amounts.
  const shopping = ['2026-05-23', '2026-05-30', '2026-06-06', '2026-06-13'].map((d, i) => buy(d, 'Netto Eksempel', 300 + i * 17));
  assert.deepEqual(find(state(shopping)), []);
  // The same dinner twice, a month apart.
  assert.deepEqual(find(state(series('Pizzeria Eksempel', 189, ['2026-05-02', '2026-06-02']))), []);
  // Two visits to an unknown shop with rather different amounts.
  assert.deepEqual(find(state(buy('2026-05-02', 'Frisor Eksempel', 300), buy('2026-06-02', 'Frisor Eksempel', 340))), []);
  // Two charges at no regular interval.
  assert.deepEqual(find(state(series('Streamly Abonnement', 99, ['2026-06-01', '2026-06-12']))), []);
  // A monthly transfer to a person.
  assert.deepEqual(find(state(series('Alex Eksempel', 500, ['2026-05-01', '2026-06-01'], {
    source: { pkg: 'dk.example.mobilepay', label: 'MobilePay' },
  }))), []);
  // Nameless purchases and future dates are left out.
  assert.deepEqual(find(state(series('', 99, ['2026-05-01', '2026-06-01']))), []);
  assert.deepEqual(find(state(series('Streamly Abonnement', 99, ['2026-07-01', '2026-08-01']))), []);
});

test('an extra purchase between two charges does not hide the series', () => {
  const s = state(series('Streamly Abonnement', 99, ['2026-03-03', '2026-04-03', '2026-05-03', '2026-06-03']), buy('2026-06-10', 'Streamly Abonnement', 99));
  assert.deepEqual(find(s).map((x) => x.lastDate), ['2026-06-03']);
});

test('ignored shops are not counted until restored', () => {
  const s = state(series('Streamly Abonnement', 99, ['2026-05-03', '2026-06-03']));
  ignoreShop(s, 'streamly abonnement');
  assert.deepEqual(find(s), []);
  assert.deepEqual(ignoredShops(s), [{ key: 'streamly abonnement', name: 'Streamly Abonnement' }]);
  restoreShop(s, 'streamly abonnement');
  assert.equal(find(s).length, 1);
});

test('one purchase can be confirmed, and stays after a reload', () => {
  const s = state(buy('2026-06-01', 'Gym Eksempel', 249, { category: 'fun', catManual: true }));
  const [p] = s.purchases;
  assert.equal(confirmSubscription(s, p.id, 'often'), false);
  assert.equal(confirmSubscription(s, p.id, 'monthly'), true);
  applySubscriptions(s, '2026-06-20');
  assert.equal(p.category, 'subs');
  const again = migrate(structuredClone(s));
  const [found] = find(again);
  assert.deepEqual([found.confirmed, found.next, found.yearly], [true, '2026-07-01', 2988]);
  // The next charge joins it.
  again.purchases.push(buy('2026-07-01', 'Gym Eksempel', 259));
  assert.equal(find(again, '2026-07-02')[0].charges.length, 2);
  ignoreShop(again, found.key);
  assert.deepEqual(again.subscriptions.known, {});
});

test('the category is applied, and taken back when the shop is ignored', () => {
  const s = state(series('Cloudbox', 25, ['2026-04-01', '2026-05-01', '2026-06-01']));
  assert.equal(applySubscriptions(s, '2026-06-20'), true);
  assert.deepEqual(s.purchases.map((p) => p.category), ['subs', 'subs', 'subs']);
  assert.equal(applySubscriptions(s, '2026-06-20'), false);
  ignoreShop(s, 'cloudbox');
  assert.equal(applySubscriptions(s, '2026-06-20'), true);
  assert.deepEqual(s.purchases.map((p) => p.category), ['other', 'other', 'other']);
  assert.deepEqual(s.subscriptions.applied, []);
});

test('the user\'s own categories win', () => {
  const s = state(series('Cloudbox', 25, ['2026-04-01', '2026-05-01', '2026-06-01']));
  s.merchantCategory = { cloudbox: 'fun' };
  s.purchases.forEach((p) => { p.category = 'fun'; });
  applySubscriptions(s, '2026-06-20');
  assert.deepEqual(s.purchases.map((p) => p.category), ['fun', 'fun', 'fun']);
  const manual = state(series('Cloudbox', 25, ['2026-04-01', '2026-05-01', '2026-06-01'], { category: 'other', catManual: true }));
  applySubscriptions(manual, '2026-06-20');
  assert.equal(manual.purchases[0].category, 'other');
});

test('the free tier changes nothing', () => {
  const s = state(series('Cloudbox', 25, ['2026-04-01', '2026-05-01', '2026-06-01']));
  s.settings.pro = false;
  assert.equal(applySubscriptions(s, '2026-06-20'), false);
  assert.equal(s.purchases[0].category, 'other');
});

test('ATM fees and counted cash are never taken for a subscription', () => {
  const dates = ['2026-03-03', '2026-04-03', '2026-05-03', '2026-06-03'];
  assert.deepEqual(find(state(series('ATM fee', 30, dates, { category: 'fees', catManual: true }))), []);
  const counted = dates.map((d, i) => buy(d, 'Untracked cash (estimate)', 50, { id: `untracked-${i}`, paidWith: 'cash' }));
  assert.deepEqual(find(state(counted)), []);
});
