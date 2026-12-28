// Splitting costs: minor units, remainders, balances, the fewest transfers and settling up.

import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultState, migrate } from '../www/js/store.js';
import { changeHome } from '../www/js/home-currency.js';
import {
  ME, digits, toMinor, fromMinor, distribute, addPerson, removePerson, peopleOf, knownNames, memberIds, saveSplit,
  removeSplit, splitOf, tripSplits, shareMinors, validateSplit, isStale, balances, transfers, settle, removeSettlement,
  splitRestEqually, removeTripData, tripsForPurchase,
} from '../www/js/split.js';

let n = 0;
const DATE = '2026-06-10';
const buy = (home, extra = {}) => ({
  id: `p${++n}`, at: new Date(`${DATE}T12:00:00`).toISOString(), amount: home, currency: 'DKK', home, homeSource: 'same',
  category: 'other', merchant: 'Corner Deli', mergedFrom: [`n${n}`], ...extra,
});

function setup(purchases = [], names = ['Alex', 'Sam']) {
  const s = defaultState();
  s.settings.home = 'DKK';
  s.trips = [{ id: 't', name: 'Sample Trip', from: DATE, to: DATE }];
  s.purchases = purchases;
  const ids = names.map((name) => addPerson(s, 't', name).id);
  return { s, trip: s.trips[0], ids };
}
const equal = (ids, payer = ME) => ({ tripId: 't', payer, method: 'equal', parts: Object.fromEntries(ids.map((id) => [id, 1])) });
const sum = (values) => values.reduce((a, v) => a + v, 0);

test('minor units follow the currency', () => {
  assert.deepEqual([digits('DKK'), digits('JPY'), digits('KWD')], [2, 0, 3]);
  assert.equal(toMinor(1.005, 'DKK'), 101);
  assert.equal(toMinor(0.1 + 0.2, 'EUR'), 30);
  assert.equal(toMinor(1500, 'JPY'), 1500);
  assert.equal(fromMinor(12345, 'DKK'), 123.45);
});

test('left-over units go to the largest remainders, then to the first', () => {
  assert.deepEqual(distribute(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(distribute(101, [1, 1, 1]), [34, 34, 33]);
  assert.deepEqual(distribute(100, [1, 2]), [33, 67]);
  assert.deepEqual(distribute(2, [1, 1, 1, 1]), [1, 1, 0, 0]);
  assert.deepEqual(distribute(0, [1, 1]), [0, 0]);
  assert.deepEqual(distribute(100, [0, 0]), [0, 0]);
  assert.deepEqual(distribute(100, [0, 3, 0]), [0, 100, 0]);
  // Large sums stay exact.
  const big = distribute(900000000001, [700000000, 300000000, 1]);
  assert.equal(sum(big), 900000000001);
  for (let total = 0; total < 200; total++) assert.equal(sum(distribute(total, [3, 7, 11, 1])), total);
});

test('companions are unique per trip and can be reused', () => {
  const { s } = setup();
  assert.equal(addPerson(s, 't', '  alex '), null);
  assert.equal(addPerson(s, 't', '   '), null);
  assert.deepEqual(knownNames(s, 'u'), ['Alex', 'Sam']);
  assert.ok(addPerson(s, 'u', 'Alex'));
  assert.deepEqual(peopleOf(s, 't').map((p) => p.name), ['Alex', 'Sam']);
  assert.equal(memberIds(s, 't')[0], ME);
});

test('three people, equal split with a remainder', () => {
  const p = buy(100);
  const { s, trip, ids: [alex, sam] } = setup([p]);
  assert.deepEqual(saveSplit(s, p, equal([ME, alex, sam])), { ok: true });
  const { net, mine } = balances(s, trip);
  assert.deepEqual(net, { [ME]: 6666, [alex]: -3333, [sam]: -3333 });
  assert.equal(mine, 33.34);
  assert.deepEqual(transfers(net), [{ from: alex, to: ME, amount: 3333 }, { from: sam, to: ME, amount: 3333 }]
    .sort((a, b) => a.from.localeCompare(b.from)));
});

test('shares and a companion who paid', () => {
  const p = buy(90);
  const { s, trip, ids: [alex, sam] } = setup([p]);
  saveSplit(s, p, { tripId: 't', payer: alex, method: 'shares', parts: { [ME]: 2, [alex]: 1, [sam]: 0 } });
  assert.deepEqual(balances(s, trip).net, { [ME]: -6000, [alex]: 6000, [sam]: 0 });
});

test('exact amounts must add up, in the currency of the purchase', () => {
  const p = buy(67.18, { amount: 100, currency: 'SEK', homeSource: 'bank' });
  const { s, trip, ids: [alex] } = setup([p], ['Alex']);
  const split = { tripId: 't', payer: ME, method: 'exact', parts: { [ME]: 4000, [alex]: 5000 } };
  assert.deepEqual(saveSplit(s, p, split), { ok: false, error: 'sum', diff: 1000 });
  assert.deepEqual(validateSplit({ ...split, parts: { [ME]: 6000, [alex]: 5000 } }, p), { ok: false, error: 'sum', diff: -1000 });
  assert.equal(splitOf(s, p), null);
  assert.deepEqual(saveSplit(s, p, { ...split, parts: { [ME]: 3000, [alex]: 7000 } }), { ok: true });
  assert.deepEqual(balances(s, trip).net, { [ME]: 4703, [alex]: -4703 });
  // The amount is edited later: the proportions stay and the split is flagged.
  p.amount = 200;
  p.home = 134.36;
  assert.ok(isStale(s.splits[p.id], p));
  assert.deepEqual(shareMinors(s.splits[p.id], p, 'DKK', memberIds(s, 't')), { [ME]: 4031, [alex]: 9405 });
});

test('nobody chosen is refused', () => {
  const p = buy(10);
  const { s } = setup([p]);
  assert.deepEqual(saveSplit(s, p, equal([])), { ok: false, error: 'nobody' });
  assert.deepEqual(saveSplit(s, p, { tripId: 't', payer: ME, method: 'shares', parts: { [ME]: 0 } }), { ok: false, error: 'nobody' });
});

test('a split without its purchase is ignored, or follows the purchase that took over', () => {
  const p = buy(100);
  const q = buy(40);
  const { s, trip, ids: [alex, sam] } = setup([p, q]);
  saveSplit(s, p, equal([ME, alex]));
  saveSplit(s, q, equal([ME, sam]));
  s.purchases = [p];
  assert.equal(tripSplits(s, trip).length, 1);
  assert.deepEqual(balances(s, trip).net, { [ME]: 5000, [alex]: -5000, [sam]: 0 });
  // Two notifications about one payment were joined, and the split one disappeared.
  const survivor = buy(40, { mergedFrom: ['other', ...q.mergedFrom] });
  s.purchases = [p, survivor];
  assert.equal(splitOf(s, survivor).key, q.id);
  assert.equal(balances(s, trip).net[sam], -2000);
  saveSplit(s, survivor, equal([ME, alex]));
  assert.equal(s.splits[q.id], undefined);
  removeSplit(s, survivor);
  assert.equal(splitOf(s, survivor), null);
});

test('purchases without a home amount wait', () => {
  const p = buy(null, { amount: 100, currency: 'THB', homeSource: 'rate' });
  const { s, trip, ids: [alex] } = setup([p], ['Alex']);
  saveSplit(s, p, equal([ME, alex]));
  const result = balances(s, trip);
  assert.deepEqual([result.pending, result.net[alex], result.mine], [1, 0, 0]);
});

test('your own share counts unsplit purchases in full', () => {
  const p = buy(100);
  const { s, trip, ids: [alex] } = setup([p, buy(25)], ['Alex']);
  saveSplit(s, p, equal([ME, alex]));
  assert.equal(balances(s, trip).mine, 75);
});

test('the fewest transfers', () => {
  // Two pairs that cancel need two transfers, not three.
  assert.equal(transfers({ a: 500, b: -500, c: 300, d: -300 }).length, 2);
  // {5,-2,-3} and {4,-4}: three transfers where a greedy match needs four.
  assert.equal(transfers({ a: 500, b: 400, c: -400, d: -300, e: -200 }).length, 3);
  assert.deepEqual(transfers({}), []);
  assert.deepEqual(transfers({ a: 0, b: 0 }), []);
  for (const net of [{ a: 1000, b: -1, c: -999 }, { a: 7, b: 5, c: -3, d: -3, e: -6 }]) {
    const left = { ...net };
    const list = transfers(net);
    for (const x of list) {
      assert.ok(x.amount > 0);
      left[x.from] += x.amount;
      left[x.to] -= x.amount;
    }
    assert.ok(Object.values(left).every((v) => v === 0));
    assert.ok(list.length < Object.keys(net).length);
  }
  // A large group still settles.
  const many = Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`m${i}`, -100]));
  assert.equal(transfers({ ...many, x: 1900 }).length, 19);
});

test('settling up, partly and fully, and undoing it', () => {
  const p = buy(100);
  const { s, trip, ids: [alex] } = setup([p], ['Alex']);
  saveSplit(s, p, equal([ME, alex]));
  assert.equal(settle(s, trip, { from: alex, to: ME, amount: 0 }), null);
  const first = settle(s, trip, { from: alex, to: ME, amount: 2000 });
  assert.equal(transfers(balances(s, trip).net)[0].amount, 3000);
  settle(s, trip, { from: alex, to: ME, amount: 3000 });
  assert.deepEqual(transfers(balances(s, trip).net), []);
  removeSettlement(trip, first.id);
  assert.equal(balances(s, trip).net[alex], -2000);
});

test('a companion in a split or payment cannot be removed', () => {
  const p = buy(100);
  const { s, trip, ids: [alex, sam] } = setup([p]);
  saveSplit(s, p, equal([ME, alex]));
  assert.equal(removePerson(s, alex), false);
  settle(s, trip, { from: sam, to: ME, amount: 100 });
  assert.equal(removePerson(s, sam), false);
  removeSettlement(trip, trip.settlements[0].id);
  assert.equal(removePerson(s, sam), true);
});

test('splitting the rest leaves existing splits alone', () => {
  const p = buy(100);
  const q = buy(30);
  const { s, trip, ids: [alex] } = setup([p, q], ['Alex']);
  saveSplit(s, p, equal([alex]));
  assert.equal(splitRestEqually(s, trip), 1);
  assert.deepEqual(s.splits[p.id].parts, { [alex]: 1 });
  assert.deepEqual(s.splits[q.id].parts, { [ME]: 1, [alex]: 1 });
  assert.deepEqual(tripsForPurchase(s, q).map((x) => x.id), ['t']);
  removeTripData(s, 't');
  assert.deepEqual([s.people, s.splits], [[], {}]);
});

test('a new home currency converts payments and keeps exact splits', () => {
  const p = buy(70, { amount: 100, currency: 'SEK', homeSource: 'bank' });
  const { s, trip, ids: [alex] } = setup([p], ['Alex']);
  s.rates = { DKK: { [DATE]: { SEK: 1.4286 } }, SEK: { [DATE]: { DKK: 0.7 } } };
  saveSplit(s, p, { tripId: 't', payer: ME, method: 'exact', parts: { [ME]: 5000, [alex]: 5000 } });
  settle(s, trip, { from: alex, to: ME, amount: 3500 });
  changeHome(s, 'SEK', DATE);
  assert.deepEqual([trip.settlements[0].amount, trip.settlements[0].currency], [5000, 'SEK']);
  assert.deepEqual(balances(s, trip).net, { [ME]: 0, [alex]: 0 });
  assert.deepEqual(s.splits[p.id].parts, { [ME]: 5000, [alex]: 5000 });
});

test('without a rate a payment keeps its currency until one is known', () => {
  const p = buy(100);
  const { s, trip, ids: [alex] } = setup([p], ['Alex']);
  saveSplit(s, p, equal([ME, alex]));
  settle(s, trip, { from: alex, to: ME, amount: 5000 });
  changeHome(s, 'EUR', DATE);
  assert.equal(trip.settlements[0].currency, 'DKK');
  assert.equal(balances(s, trip).unconverted, 1);
  s.rates.EUR = { [DATE]: { DKK: 7.46 } };
  p.home = 13.4;
  const result = balances(s, trip);
  assert.deepEqual([result.unconverted, result.net[alex]], [0, 0]);
});

test('people, splits and payments survive a backup', () => {
  const p = buy(100, { source: null });
  const { s, trip, ids: [alex] } = setup([p], ['Alex']);
  saveSplit(s, p, equal([ME, alex]));
  settle(s, trip, { from: alex, to: ME, amount: 100 });
  const again = migrate(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(balances(again, again.trips[0]).net, balances(s, trip).net);
});
