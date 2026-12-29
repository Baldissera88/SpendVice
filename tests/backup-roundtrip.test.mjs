// Everything 2.1 added to the state is still there after a backup and a restore.

import test from 'node:test';
import assert from 'node:assert/strict';

const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)) };
globalThis.window = {};

const { defaultState, migrate } = await import('../www/js/store.js');
const { backupText, readBackup, keepPhoneSettings } = await import('../www/js/backup.js');
const { ingest } = await import('../www/js/ingest.js');
const { addRefund, applyRefund, net } = await import('../www/js/refunds.js');
const { generalise } = await import('../www/js/rules.js');
const { readStatement, detectMapping, parseRows, planImport, commitImport, undoImport } = await import('../www/js/import.js');
const { setLocale } = await import('../www/js/i18n/index.js');

setLocale('en', ['en-GB']);

const AT = new Date(2026, 5, 10, 12).getTime();

test('rules, imports, refunds and the new settings survive a round trip', async () => {
  const s = defaultState();
  s.settings.home = 'DKK';
  Object.assign(s.settings, { receipts: false, widgetHide: true });
  ingest(s, [{ id: 'one', pkg: 'com.example.bank', appLabel: 'Example Bank', amount: 100, currency: 'DKK', merchant: 'Corner Deli', postedAt: AT, rule: 'r1' }]);
  addRefund(s, s.purchases[0].id, 10, AT + 1000);
  applyRefund(s, { id: 'loose', postedAt: AT, amount: 7, currency: 'DKK', merchant: 'Nowhere Shop', pkg: 'com.example.bank' });
  const made = generalise({
    pkg: 'com.example.bank', title: 'Card', text: 'Spent 45 kr at Sample Bakery today', home: 'DKK', kind: 'purchase',
    amount: { src: 'text', from: 1 }, shop: { src: 'text', from: 4, to: 5 }, currency: '',
  }, 'r1');
  assert.ok(made);
  s.rules = [{ ...made.rule, app: 'Example Bank', example: { title: 'Card', text: 'Spent 45 kr at Sample Bakery today', kind: 'purchase', amount: { src: 'text', from: 1 }, shop: { src: 'text', from: 4, to: 5 }, words: { title: [0], text: [] }, currency: '' } }];
  const csv = 'Date;Text;Amount\n10-06-2026;Corner Deli;-100,00\n11-06-2026;Night Market;-55,00\n12-06-2026;Sample Store refund;20,00\n';
  const read = readStatement(csv);
  assert.equal(read.ok, true);
  const { mapping } = detectMapping(read, { home: 'DKK', today: '2026-06-20' });
  const parsed = parseRows(read, mapping, { home: 'DKK', today: '2026-06-20' });
  const plan = planImport(s, parsed, { now: AT + 9e8 });
  const record = commitImport(s, plan, { name: 'june.csv', label: 'Statement', signature: read.signature, mapping, now: AT + 9e8 });
  assert.ok(record.ids.length && record.matched.length);

  const before = migrate(structuredClone(s));
  const file = readBackup(await backupText(before));
  const restored = keepPhoneSettings(file.state, defaultState());
  for (const key of ['purchases', 'rules', 'imports', 'trips', 'merchantCategory']) assert.deepEqual(restored[key], before[key], key);
  assert.deepEqual([restored.settings.receipts, restored.settings.widgetHide], [false, true]);
  assert.equal(restored.purchases.reduce((a, p) => a + net(p), 0), before.purchases.reduce((a, p) => a + net(p), 0));
  // The import can still be taken back after the restore.
  assert.ok(undoImport(restored, record.id));
  assert.equal(restored.purchases.some((p) => p.merchant === 'Night Market'), false);
});

test('everything 2.2 added survives a round trip', async () => {
  const s = defaultState();
  s.settings.home = 'DKK';
  const csv = 'Date;Text;Amount\n10-06-2026;Cash withdrawal Central;-400,00\n11-06-2026;Night Market;-55,00\n';
  const read = readStatement(csv);
  const { mapping } = detectMapping(read, { home: 'DKK', today: '2026-06-20' });
  const plan = planImport(s, parseRows(read, mapping, { home: 'DKK', today: '2026-06-20' }), {}, AT + 9e8);
  const record = commitImport(s, plan, { name: 'cash.csv', label: 'Statement', now: AT + 9e8 });
  assert.equal(record.cashIds.length, 1);
  s.purchases[0].paidWith = 'cash';
  s.cash.entries.push({
    id: 'w', at: new Date(AT).toISOString(), amount: 500, currency: 'SEK', home: 350, tripId: null, source: 'atm', note: 'n',
    homeSource: 'bank', fee: 30, feeId: 'fee-w', place: 'Station', pkg: 'com.example.bank', mergedFrom: ['w', 'w2'],
  });
  s.goals = [{ id: 'g', kind: 'category', category: 'fees', period: 'month', limit: 100, from: '2026-06-01', note: 'x' }];
  s.reminders = { on: false, daysBefore: 7, sent: { 'shop|1': '2026-06-01' }, off: ['streamly'] };
  s.review = { seenYear: 2026 };

  const before = migrate(structuredClone(s));
  const restored = keepPhoneSettings(readBackup(await backupText(before)).state, defaultState());
  for (const key of ['purchases', 'imports', 'cash', 'goals', 'reminders', 'review']) assert.deepEqual(restored[key], before[key], key);
  assert.ok(undoImport(restored, record.id));
  assert.deepEqual(restored.cash.entries.map((e) => e.id), ['w']);
});
