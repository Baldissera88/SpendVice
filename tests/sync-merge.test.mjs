// The merge of sync: its algebra, forgetting old deletions, and one payment on two phones.

import test from 'node:test';
import assert from 'node:assert/strict';

import { random } from './fixtures/big-state.mjs';
import { merge, prune, unify, replica, TOMBSTONE_MS } from '../www/js/sync/merge.js';
import { replicaText, parseReplica } from '../www/js/sync/codec.js';
import { createClock, stampOf, timeOfStamp } from '../www/js/sync/clock.js';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const same = (r) => replicaText({ records: r.records, pruned: r.pruned });

/** Few keys and few stamps, so that the same key and even the same stamp meet often. */
function made(rnd) {
  const records = new Map();
  for (let i = rnd.int(0, 30); i > 0; i--) {
    const u = stampOf(NOW + rnd.int(0, 5), rnd.int(0, 1), `dev${rnd.int(1, 3)}`);
    const o = rnd.chance(0.8) ? [`dev${rnd.int(1, 3)}`] : undefined;
    records.set(`purchases/p${rnd.int(1, 20)}`, {
      u, ...(rnd.chance(0.3) ? { d: true } : { v: { amount: rnd.int(1, 3), note: rnd.pick(['a', 'b']) } }), ...(o ? { o } : {}),
    });
  }
  return replica(records);
}

test('merge is commutative, associative and idempotent', () => {
  const rnd = random(11);
  for (let n = 0; n < 500; n++) {
    const [a, b, c] = [made(rnd), made(rnd), made(rnd)];
    const before = same(a);
    assert.equal(same(merge(a, b)), same(merge(b, a)), `commutative, ${n}`);
    assert.equal(same(merge(merge(a, b), c)), same(merge(a, merge(b, c))), `associative, ${n}`);
    assert.equal(same(merge(a, a)), same(a), `idempotent, ${n}`);
    assert.equal(same(merge(merge(a, b), b)), same(merge(a, b)));
    assert.equal(same(a), before, 'the arguments are not changed');
  }
});

test('3 to 5 devices converge to the same bytes in any order', () => {
  const rnd = random(12);
  for (let n = 0; n < 200; n++) {
    const all = Array.from({ length: rnd.int(3, 5) }, () => made(rnd));
    const want = same(all.reduce(merge));
    for (let k = 0; k < 5; k++) {
      const order = [...all].sort(() => rnd() - 0.5);
      assert.equal(same(order.reduce(merge)), want);
      // In pairs first, as devices that only meet two at a time.
      while (order.length > 1) order.push(merge(order.shift(), order.shift()));
      assert.equal(same(order[0]), want);
    }
  }
});

test('the newer stamp wins, and deleting wins over an older edit', () => {
  const one = (rec) => replica(new Map([['purchases/a', rec]]));
  const edit = { u: stampOf(NOW + 2, 0, 'b'), v: { amount: 2 } };
  const gone = { u: stampOf(NOW + 1, 0, 'a'), d: true };
  assert.equal(merge(one(gone), one(edit)).records.get('purchases/a').v.amount, 2);
  const later = { u: stampOf(NOW + 3, 0, 'a'), d: true };
  assert.equal(merge(one(edit), one(later)).records.get('purchases/a').d, true);
});

test('a replica survives being written out and read', () => {
  const rnd = random(13);
  const a = made(rnd);
  const read = parseReplica(replicaText({ records: a.records, device: 'x', name: 'n', at: 5, pruned: 7 }));
  assert.equal(read.at, 5);
  assert.equal(same(replica(read.records)), same(a));
});

test('deletions are forgotten after 180 days, with what hung on them', () => {
  const old = stampOf(NOW - TOMBSTONE_MS - 1000, 0, 'a');
  const fresh = stampOf(NOW - TOMBSTONE_MS + 1000, 0, 'a');
  const r = replica(new Map([
    ['purchases/a', { u: old, d: true }], ['refunds/a\u001fr1', { u: old, v: { id: 'r1' } }], ['purchases/b', { u: fresh, d: true }],
  ]));
  prune(r, NOW);
  assert.deepEqual([...r.records.keys()], ['purchases/b']);
  assert.equal(r.pruned, timeOfStamp(old));
});

test('a replica from before a forgotten deletion does not bring it back', () => {
  const t = NOW - 300 * 86_400_000;
  const rec = (ms) => ({ u: stampOf(ms, 0, 'b'), v: { amount: 1 } });
  // It was up to date at t + 10: what it had then and the other no longer knows was deleted since.
  const away = replica(new Map([['purchases/dead', rec(t)], ['purchases/made-later', rec(t + 20)]]), 0, t + 10);
  const here = replica(new Map([['purchases/kept', rec(t)]]), t + 1000, NOW);
  for (const merged of [merge(away, here), merge(here, away)]) {
    assert.deepEqual([...merged.records.keys()].sort(), ['purchases/kept', 'purchases/made-later']);
  }
});

test('the clock never goes backwards', () => {
  let wall = NOW;
  const clock = createClock({ device: 'a', now: () => wall });
  const first = clock.tick();
  wall -= 86_400_000;
  const second = clock.tick();
  assert.ok(second > first);
  clock.observe(stampOf(NOW - 5000, 7, 'b'));
  assert.ok(clock.tick() > stampOf(NOW - 5000, 7, 'b'));
  // Another device's clock a year ahead takes this one a day along, not a year.
  clock.observe(stampOf(NOW + 365 * 86_400_000, 0, 'b'));
  assert.ok(clock.tick() < stampOf(wall + 86_400_000 + 1, 0, 'a'));
  const again = createClock({ device: 'a', now: () => wall, last: clock.state() });
  assert.ok(again.tick() > second);
});

const bank = (id, origin, over = {}) => [`purchases/${id}`, {
  u: stampOf(NOW, 0, origin),
  o: [origin],
  v: {
    id, at: new Date(NOW).toISOString(), amount: 45, currency: 'DKK', home: 45, rate: 1, homeSource: 'same', merchant: 'Lyng Bageri',
    category: 'dining', catManual: false, source: { pkg: 'com.example.bank', label: 'Bank' }, pkgs: ['com.example.bank'], note: '',
    mergedFrom: [`n-${id}`], ...over,
  },
}];
const env = { settings: { home: 'DKK', feePct: 0 }, rates: {}, merchantCategory: {} };
const live = (r) => [...r.records].filter(([, x]) => !x.d).map(([k]) => k);

// Purchases made before notifications were fingerprinted, at a first join.
const joining = { ...env, legacy: true };

test('two phones, two real payments of one amount each: two purchases are left, not one or four', () => {
  const later = new Date(NOW + 60_000).toISOString();
  const r = replica(new Map([
    bank('a1', 'a'), bank('a2', 'a', { at: later }), bank('b1', 'b'), bank('b2', 'b', { at: later }),
  ]));
  assert.equal(unify(r, env), 0, 'only when joining');
  assert.equal(unify(r, joining), 2);
  assert.deepEqual(live(r).sort(), ['purchases/a1', 'purchases/a2']);
  assert.equal(unify(r, joining), 0);
});

test('two payments of one phone are never joined', () => {
  const r = replica(new Map([bank('a1', 'a'), bank('a2', 'a')]));
  assert.equal(unify(r, env), 0);
});

test('the survivor is the same whichever way the three phones met', () => {
  const parts = [bank('c3', 'c', { category: 'groceries', catManual: true }), bank('a1', 'a'), bank('b2', 'b')];
  const orders = [[0, 1, 2], [2, 1, 0], [1, 2, 0], [0, 2, 1]];
  for (const order of orders) {
    let r = replica(new Map([parts[order[0]]]));
    for (const i of order.slice(1)) {
      r = merge(r, replica(new Map([parts[i]])));
      unify(r, joining);
    }
    assert.deepEqual(live(r), ['purchases/a1'], `order ${order}`);
    const { v } = r.records.get('purchases/a1');
    assert.equal(v.category, 'groceries');
    assert.deepEqual(v.mergedFrom, ['n-a1', 'n-b2', 'n-c3']);
  }
});

test('refunds, splits and the wallet fee follow the purchase that is left', () => {
  const refund = (parent, origin) => [`refunds/${parent}\u001fr-${origin}`, {
    u: stampOf(NOW, 1, origin), o: [origin], v: { id: `r-${origin}`, at: new Date(NOW + 1000).toISOString(), amount: 45, currency: 'DKK', home: 45, source: 'notification', of: 45 },
  }];
  const r = replica(new Map([
    bank('a1', 'a'), bank('b1', 'b'), refund('a1', 'a'), refund('b1', 'b'),
    ['splits/b1', { u: stampOf(NOW, 2, 'b'), o: ['b'], v: { tripId: 't', payer: 'me', method: 'equal', parts: { me: 1 }, items: ['n-b1'] } }],
  ]));
  unify(r, joining);
  // The money came back once.
  assert.deepEqual(live(r).filter((k) => k.startsWith('refunds/a1')).length, 1);
  assert.ok(r.records.get('splits/a1'));
});
