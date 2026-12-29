// The fields of state version 3, and what the hooks of 2.1 guarantee before the features fill them in.

import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultState, migrate, STATE_VERSION } from '../www/js/store.js';
import { ingest, collect } from '../www/js/ingest.js';
import { keepPhoneSettings, readBackup } from '../www/js/backup.js';
import { runHooks } from '../www/js/hooks.js';
import { FEATURES } from '../www/js/pro.js';

const AT = '2026-06-10T10:00:00.000Z';
const NEW_FIELDS = {
  rules: [], imports: { mappings: {}, files: [] },
  backup: { folder: null, auto: false, last: null, keep: 7 }, billing: { product: null, checkedAt: null },
};
const added = (s) => ({ rules: s.rules, imports: s.imports, backup: s.backup, billing: s.billing });

test('version 2 data gets the fields of versions 3 and 4 and loses nothing', () => {
  const old = defaultState();
  for (const key of [...Object.keys(NEW_FIELDS), 'cash', 'reminders', 'goals', 'review']) delete old[key];
  delete old.settings.receipts;
  old.v = 2;
  old.purchases = [{
    id: 'a', at: AT, amount: 45, currency: 'DKK', home: 45, rate: null, rateDate: null, homeSource: 'same',
    merchant: 'Corner Deli', category: 'groceries', catManual: true, source: null, pkgs: [], note: 'kept',
    mergedFrom: ['n1'], pending: false,
  }];
  old.trips = [{ id: 't', name: 'Sample Trip', from: '2026-06-10', to: '2026-06-11', budget: 500, dailyBudget: null, currency: null }];
  old.people = [{ id: 'p', name: 'Alex Eksempel' }];
  old.splits = { a: { paidBy: 'p' } };
  old.merchantCategory = { 'corner deli': 'groceries' };
  const before = structuredClone(old);
  const s = migrate(old);
  assert.equal(STATE_VERSION, 4);
  assert.equal(s.v, 4);
  assert.deepEqual(added(s), NEW_FIELDS);
  assert.equal(s.settings.receipts, true);
  const { v, settings, rules, imports, backup, billing, cash, reminders, goals, review, ...kept } = s;
  const { v: oldVersion, settings: oldSettings, ...rest } = before;
  assert.deepEqual(kept, rest);
  assert.deepEqual(settings, { ...oldSettings, receipts: true });
});

test('version 1 data gets the fields of version 3 too', () => {
  const s = migrate({ v: 1, purchases: [{ id: 'a', at: AT, amount: 150, currency: 'SEK', dkk: 101.4, dkkSource: 'bank' }] });
  assert.equal(s.v, 4);
  assert.deepEqual([s.purchases.length, s.purchases[0].home, s.purchases[0].homeSource], [1, 101.4, 'bank']);
  assert.deepEqual(added(s), NEW_FIELDS);
  assert.equal(s.settings.receipts, true);
});

test('what version 3 stores survives a reload and a backup', () => {
  const s = defaultState();
  s.settings.receipts = false;
  s.rules = [{ id: 'r', pkg: 'com.example.bank', pattern: 'You paid {amount} at {shop}' }];
  s.imports = { mappings: { sig: { date: 0 } }, files: [{
    id: 'file-1', name: 'statement.csv', at: AT, counts: { added: 1 }, ids: ['a'], matched: [], refundRows: [],
  }] };
  s.backup = { folder: 'content://example', auto: true, last: AT, keep: 3 };
  s.billing = { product: 'spendvice_pro', checkedAt: AT };
  s.purchases = [{
    ...migrate({ v: 3, purchases: [{ id: 'a', at: AT, amount: 45, home: 45 }] }).purchases[0],
    refunded: 10, refunds: [{ id: 'x', at: AT, amount: 10, currency: 'DKK', home: 10, source: 'manual' }],
    rule: 'r', verified: true,
  }, {
    ...migrate({ v: 3, purchases: [{ id: 'b', at: AT, amount: -5, home: -5 }] }).purchases[0], kind: 'refund',
  }];
  assert.deepEqual(migrate(structuredClone(s)), s);
  const file = JSON.stringify({ app: 'spendvice', v: s.v, state: s });
  assert.deepEqual(readBackup(file).state, s);
  // The folder and the Play purchase are this phone's.
  const restored = keepPhoneSettings(readBackup(file).state, defaultState());
  assert.deepEqual([restored.backup, restored.billing], [NEW_FIELDS.backup, NEW_FIELDS.billing]);
  assert.equal(restored.rules.length, 1);
});

test('a refund from the inbox is acknowledged and never becomes a purchase', async () => {
  const refund = {
    id: 'refund-1', kind: 'refund', pkg: 'com.example.bank', amount: 45, currency: 'DKK', merchant: 'Corner Deli',
    postedAt: Date.parse(AT),
  };
  const state = defaultState();
  assert.deepEqual(ingest(state, [refund]), { added: 0, merged: 0 });
  // Nothing to take it off: one entry of its own, with a negative amount.
  assert.deepEqual(state.purchases.map((p) => [p.kind, p.amount]), [['refund', -45]]);
  const acked = [];
  const plugin = { drain: async () => ({ items: [refund] }), ack: async ({ ids }) => acked.push(...ids) };
  assert.deepEqual(await collect(state, plugin, async () => {}), { count: 1 });
  assert.deepEqual([acked, state.purchases.map((p) => p.kind)], [['refund-1'], ['refund']]);
});

test('a failing hook does not stop the others', async () => {
  const log = console.error;
  console.error = () => {};
  try {
    const ran = [];
    const changed = await runHooks([() => { throw new Error('no'); }, async () => { ran.push(1); return true; }, () => ran.push(2)], {});
    assert.deepEqual([changed, ran], [true, [1, 2]]);
  } finally {
    console.error = log;
  }
});

test('import and the widget are Pro', () => {
  assert.ok(FEATURES.includes('import') && FEATURES.includes('widget'));
});
