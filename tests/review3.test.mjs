// Safety of backups, shared and restored formats, re-reading the log, crafted files, speed of
// large statements, what the app says is sent, and the content security policy.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { defaultState, migrate } from '../www/js/store.js';
import * as backup from '../www/js/backup.js';
import * as auto from '../www/js/backup-auto.js';
import * as rules from '../www/js/rules.js';
import * as ingest from '../www/js/ingest.js';
import { planImport, commitImport } from '../www/js/import.js';
import { DICTS, LANGUAGES, setLocale } from '../www/js/i18n/index.js';

setLocale('en', []);

const PKG = 'com.example.bank';
const AT = '2026-06-10T10:00:00.000Z';
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const wrap = (state) => JSON.stringify({ app: 'spendvice', v: 3, exportedAt: AT, state });
const rule = (id, kind, text, extra = {}) => ({ id, pkg: PKG, kind, title: '', text, currency: '', ...extra });

test('retention never deletes a file this install did not write, also after an update without a record', async () => {
  const files = [1, 2, 3].map((n) => ({ id: `old${n}`, name: auto.backupName(new Date(2026, 4, n)), modified: n }));
  const plugin = {
    list: async () => ({ files: [...files] }),
    write: async ({ name }) => { const f = { id: `new-${name}`, name, modified: 100 }; files.push(f); return f; },
    remove: async ({ id }) => { files.splice(files.findIndex((f) => f.id === id), 1); },
  };
  const state = defaultState();
  state.purchases = migrate({ v: 3, purchases: [{ id: 'a', at: AT, amount: 1, home: 1 }] }).purchases;
  // As an earlier 2.1 build left it: no list of written files.
  state.backup = { folder: 'SpendVice', auto: true, last: null, keep: 1 };
  const ctx = { state, save: async () => {} };
  for (const n of [1, 2]) await auto.runBackup(ctx, { force: true, now: new Date(2026, 5, n), plugin, keys: {} });
  assert.deepEqual(files.map((f) => f.id), ['old1', 'old2', 'old3', 'new-SpendVice-backup-2026-06-02.json']);
  assert.deepEqual(state.backup.written.map((w) => w.id), ['new-SpendVice-backup-2026-06-02.json']);
});

test('nothing is written while the question about a folder is open', async () => {
  const release = auto.holdBackups();
  const state = defaultState();
  state.trips = [{ id: 't' }];
  state.backup = { folder: 'SpendVice', auto: true, last: null, keep: 7 };
  assert.equal(await auto.runBackup({ state, save: async () => {} }, { plugin: {}, keys: {} }), 'wait');
  release();
});

test('a shared "not a purchase" format needs words of its own', () => {
  const file = (text) => JSON.stringify({
    spendvice: 'format', version: 1, app: 'Eksempel Bank', pkg: PKG, kind: 'ignore', title: 'Eksempel Bank', text, currency: '',
  });
  for (const text of ['{any}DKK', '{any}kort', '{any}card payment', '{any}{cur} betaling', '']) {
    assert.equal(rules.importRule(file(text)), null, text);
    assert.equal(rules.importProblem(file(text)), 'broad', text);
  }
  assert.equal(rules.importRule(file('{any}pre order')).from, 'shared');
  assert.deepEqual(rules.literalsOf(rules.importRule(file('{any}pre order'))), ['Eksempel Bank', 'pre order']);
  // Taught on this phone, it is as before; the listener is told which is which.
  assert.ok(rules.validRule(rule('a', 'ignore', '{any}kort')));
  assert.equal(rules.validRule(rule('a', 'ignore', '{any}kort', { own: false })), false);
});

test('restored formats are marked, checked and named', () => {
  const own = rule('mine', 'ignore', '{any}kort', { app: 'Eksempel Bank' });
  const saved = [own, rule('b', 'ignore', '{any}DKK'), rule('c', 'ignore', '{any}Reserved', { app: 'Eksempel Kasse' }),
    rule('d', 'purchase', 'Paid {amount}', { app: 'Eksempel Bank', from: 'nonsense' })];
  const { state } = backup.readBackup(wrap({ v: 3, purchases: [], rules: saved }));
  // On a new phone every "not a purchase" format is one from a backup.
  const fresh = backup.restoredRules(state.rules, []);
  assert.deepEqual(fresh.rules.map((r) => [r.id, r.from]), [['c', 'backup'], ['d', undefined]]);
  assert.equal(fresh.dropped, 2);
  // What this phone already had as its own stays its own.
  const same = backup.restoredRules(state.rules, [own]);
  assert.deepEqual(same.rules.map((r) => [r.id, r.from]), [['mine', undefined], ['c', 'backup'], ['d', undefined]]);
  const kept = backup.keepPhoneSettings(backup.readBackup(wrap({ v: 3, purchases: [], rules: saved })).state, defaultState());
  assert.deepEqual(kept.rules.map((r) => r.id), ['c', 'd']);
  const s = backup.summarize({ state: kept });
  assert.deepEqual([s.rules, s.ignoreRules, s.ruleApps.map((a) => a.name)], [2, 1, ['Eksempel Kasse', 'Eksempel Bank']]);
});

test('a notification is not added again when the payment was typed in or imported', () => {
  const state = defaultState();
  state.settings.home = 'DKK';
  const bought = (id, at, amount, extra = {}) => ({
    id, at, amount, currency: 'DKK', home: amount, merchant: '', source: null, pkgs: [], mergedFrom: [], ...extra,
  });
  const statement = { source: { pkg: 'statement', label: 'Statement' }, mergedFrom: ['stmt-1'] };
  state.purchases = [
    bought('typed', '2026-06-10T08:00:00', 45),
    bought('booked', '2026-06-11T12:00:00', 60, { ...statement, merchant: 'Corner Deli' }),
    bought('other-day', '2026-06-08T12:00:00', 70),
    bought('from-app', '2026-06-10T12:00:00', 80, { source: { pkg: PKG, label: 'x' }, pkgs: [PKG] }),
  ];
  const item = (id, amount, merchant = '') => ({
    id, amount, currency: 'DKK', merchant, pkg: PKG, postedAt: new Date('2026-06-10T13:00:00').getTime(),
  });
  const before = structuredClone(state);
  const { rest, claimed } = ingest.alreadyRecorded(state, [
    item('rule-1', 45), item('rule-2', 45), item('rule-3', 60, 'Corner Deli'), item('rule-4', 70), item('rule-5', 80),
  ]);
  assert.deepEqual(claimed.map((c) => [c.item.id, c.purchase.id]), [['rule-1', 'typed'], ['rule-3', 'booked']]);
  // One purchase stands for one notification: the second of 45 is a purchase of its own.
  assert.deepEqual(rest.map((i) => i.id), ['rule-2', 'rule-4', 'rule-5']);
  assert.deepEqual(state, before);
});

test('a crafted record of an import is cleaned or dropped', () => {
  const good = { id: 'f', name: 'x'.repeat(500), at: AT, counts: { added: '9', matched: 2 }, ids: ['a', {}, 7] };
  const bad = [{ id: 'g', name: 'y', at: 'zzz' }, { id: {}, at: AT }, null, 'text'];
  const change = {
    id: 'a', row: 'r', added: true, after: 'x', before: { home: { toString: 'x' }, homeSource: 'evil', pending: 'no' },
  };
  const files = [{ ...good, name: { toString: 'x' } }, { ...good, id: 'h', matched: [change, {}] }, ...bad];
  const { state } = backup.readBackup(wrap({ v: 3, purchases: [], imports: { files } }));
  assert.deepEqual(state.imports.files.map((f) => [f.id, f.name.length, f.ids]), [['f', 0, ['a']], ['h', 200, ['a']]]);
  assert.deepEqual(state.imports.files[0].counts, { added: 0, matched: 2 });
  assert.deepEqual(state.imports.files[1].matched, [{
    id: 'a', row: 'r', added: true, after: null,
    before: { home: null, rate: null, rateDate: null, homeSource: 'rate', pending: true, verified: false },
  }]);
});

test('ten thousand refunds are imported in time', () => {
  const state = defaultState();
  state.settings.home = 'DKK';
  const now = Date.parse('2026-12-01T00:00:00Z');
  const name = (i) => `Butik ${[i % 26, (i / 26 | 0) % 26, i / 676 | 0].map((n) => String.fromCharCode(97 + n)).join('')}`;
  const rows = Array.from({ length: 10_000 }, (_, i) => {
    const date = `2026-0${1 + (i % 9)}-1${i % 10}`;
    return {
      id: `stmt-r${i}`, line: i, date, bought: date, amount: 10 + (i % 500) / 100, out: false, currency: 'DKK', orig: null,
      merchant: name(i % 3000), text: name(i % 3000), kind: 'refund',
    };
  });
  state.purchases = migrate({
    v: 3,
    purchases: rows.slice(0, 5000).map((r, i) => ({ id: `p${i}`, at: `${r.date}T08:00:00Z`, amount: r.amount, home: r.amount, merchant: r.merchant })),
  }).purchases;
  const start = performance.now();
  const record = commitImport(state, planImport(state, rows, {}, now), { name: 'x', label: 'x', now });
  const ms = performance.now() - start;
  assert.equal(record.counts.refunds, 10_000);
  assert.equal(state.purchases.filter((p) => p.refunds).length, 5000);
  // About 0.3 s here; reading every purchase for every refund took several seconds.
  assert.ok(ms < 1500, `${ms} ms`);
});

test('every language says where data can go', () => {
  for (const code of LANGUAGES) {
    for (const key of ['setup.private', 'consent.sent']) assert.match(DICTS[code][key], /Google Play/, `${code} ${key}`);
  }
});

test('the content security policy lets only the app\'s own files run', () => {
  const [, policy] = /Content-Security-Policy" content="([^"]+)"/.exec(read('www/index.html'));
  const of = Object.fromEntries(policy.split(';').map((d) => d.trim().split(/ +/)).map(([name, ...v]) => [name, v.join(' ')]));
  assert.deepEqual([of['default-src'], of['script-src'], of['style-src']], ["'self'", "'self'", "'self'"]);
  assert.equal(of['connect-src'], "'self' https://api.frankfurter.dev");
  // Capacitor inserts its inline bridge right after "<head>" on WebViews without document-start
  // scripts. A policy in a meta tag does not reach what comes before it.
  const html = read('www/index.html');
  assert.ok(html.indexOf('<head>') >= 0 && html.indexOf('<head>') < html.indexOf('Content-Security-Policy'));
});
