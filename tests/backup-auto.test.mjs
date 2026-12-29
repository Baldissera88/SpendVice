// Automatic backup: what is in a file, how strictly it is read, encryption, when it is
// written and which files are removed.

import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultState, migrate } from '../www/js/store.js';
import {
  buildBackup, backupText, readBackup, openBackup, isEncrypted, summarize, keepPhoneSettings, createKey,
  encryptText, decryptText, BackupError, MAX_BYTES, MIN_ITERATIONS,
} from '../www/js/backup.js';
import { applyRefund, addRefund, removeRefund } from '../www/js/refunds.js';
import { undoImport } from '../www/js/import.js';
import {
  runBackup, backupName, nameDate, newestBackups, surplus, isOverdue, fingerprint,
} from '../www/js/backup-auto.js';
import { DICTS, setLocale } from '../www/js/i18n/index.js';

setLocale('en', []);

const AT = '2026-06-10T10:00:00.000Z';
const day = (n, hour = 12) => new Date(2026, 5, n, hour, 0);

const purchase = (id, extra = {}) => ({
  ...migrate({ v: 3, purchases: [{ id, at: AT, amount: 45, currency: 'DKK', home: 45, merchant: 'Corner Deli' }] }).purchases[0],
  ...extra,
});

function sample() {
  const s = defaultState();
  s.settings.home = 'DKK';
  s.purchases = [purchase('a'), purchase('b', { at: '2026-06-12T10:00:00.000Z', note: 'with Alex' })];
  s.trips = [{
    id: 't', name: 'Sample Trip', from: '2026-06-10', to: '2026-06-11', budget: 500, dailyBudget: null, currency: 'SEK',
    settlements: [{ id: 's', from: 'me', to: 'p', amount: 100, currency: 'DKK', at: AT }],
  }];
  s.people = [{ id: 'p', name: 'Alex Eksempel', tripId: 't' }];
  s.splits = { a: { tripId: 't', payer: 'me', method: 'equal', parts: { me: 1, p: 1 }, items: ['n1'] } };
  s.merchantCategory = { 'corner deli': 'dining' };
  s.subscriptions = { ignored: ['x'], known: { y: { cadence: 'monthly', purchaseId: 'a', currency: 'DKK', amount: 45 } }, applied: ['a'] };
  s.rates = { DKK: { '2026-06-10': { SEK: 1.5 } }, _latest: { DKK: { '2026-06-10': { answered: '2026-06-09', at: 5 } } } };
  s.settings.monthBudget = 1000;
  s.settings.travelDismissed = { SEK: '2026-06-01' };
  return s;
}

const wrap = (state, extra = {}) => JSON.stringify({ app: 'spendvice', v: 3, exportedAt: AT, state, ...extra });
const code = (wanted) => (error) => error instanceof BackupError && error.code === wanted;

test('a backup round trip keeps the data and leaves the folder and the Play purchase out', async () => {
  const s = sample();
  s.settings.consent = { at: AT, version: 1 };
  s.settings.pausedApps = ['com.example.bank'];
  s.backup = { folder: 'SpendVice', auto: true, last: AT, keep: 7, encrypted: true };
  s.billing = { product: 'spendvice_pro', checkedAt: AT };
  const file = buildBackup(s);
  assert.deepEqual(Object.keys(file.state).filter((k) => ['backup', 'billing'].includes(k)), []);
  const { state, skipped } = readBackup(await backupText(s));
  assert.equal(skipped, 0);
  for (const key of ['purchases', 'trips', 'people', 'splits', 'merchantCategory', 'subscriptions', 'rates']) {
    assert.deepEqual(state[key], s[key], key);
  }
  assert.equal(state.settings.monthBudget, 1000);
  assert.deepEqual(state.settings.travelDismissed, { SEK: '2026-06-01' });
  assert.deepEqual(summarize({ state }), {
    exportedAt: undefined, skipped: 0, purchases: 2, from: '2026-06-10', to: '2026-06-12', trips: 1, rules: 0, ruleApps: [], ignoreRules: 0, people: 1, home: 'DKK',
  });
});

test('what refunds, taught formats and imports store survives a backup', () => {
  const s = sample();
  applyRefund(s, { id: 'r1', postedAt: Date.parse(AT) + 1000, amount: 10, currency: 'DKK', merchant: 'Corner Deli', pkg: 'com.example.bank' });
  applyRefund(s, { id: 'r2', postedAt: Date.parse(AT) + 2000, amount: 500, currency: 'DKK', merchant: 'Nowhere Shop', pkg: 'com.example.bank' });
  addRefund(s, 'b', 5, Date.parse(AT) + 3000);
  s.rules = [{
    id: 'abc', pkg: 'com.example.bank', kind: 'purchase', title: '', text: 'You paid {amount} at {shop}', currency: 'DKK', app: 'Eksempel Bank',
    example: {
      title: 'Eksempel Bank', text: 'You paid 45 kr at Corner Deli', kind: 'purchase', amount: { src: 'text', from: 2 },
      shop: { src: 'text', from: 5, to: 6 }, words: { title: [0], text: [1, 2] }, currency: '',
    },
  }];
  s.imports = {
    mappings: { 'h-1': { date: 0, amount: 2, order: 'dmy' } },
    files: [{
      id: 'file-1', name: 'statement.csv', at: AT, counts: { new: 0, matched: 1 }, ids: [], refundRows: [],
      matched: [{ id: 'a', row: 'stmt-1', added: true, after: 45, before: { home: 44, rate: 1, rateDate: null, homeSource: 'rate', pending: false, verified: false } }],
    }],
  };
  s.purchases[0].mergedFrom = ['stmt-1'];
  s.purchases[0].verified = true;
  const { state } = readBackup(JSON.stringify(buildBackup(s)));
  for (const key of ['purchases', 'rules', 'imports']) assert.deepEqual(state[key], s[key], key);
  // Both still work on the restored data.
  const refunded = state.purchases.find((p) => p.id === 'b');
  assert.ok(removeRefund(state, 'b', refunded.refunds[0].id));
  assert.ok(undoImport(state, 'file-1'));
  assert.equal(state.purchases.find((p) => p.id === 'a').home, 44);
});

test('a hostile backup cannot set Pro, consent, native settings or unknown fields', () => {
  const s = sample();
  s.settings = {
    ...s.settings, pro: true, proSource: 'play', consent: { version: 1 }, pausedApps: ['evil.app'],
    onerror: 'alert(1)', theme: '"><script>', language: 'xx', feePct: 1e9, monthBudget: 'lots', home: 'D<K',
  };
  s.backup = { folder: 'content://evil', auto: true, last: AT, keep: 100000, encrypted: true, lastId: 'primary:x' };
  s.billing = { product: 'spendvice_pro', checkedAt: AT, token: 'x' };
  s.watched = ['evil.app'];
  s.script = '<img src=x onerror=alert(1)>';
  s.purchases[0] = {
    ...s.purchases[0], category: 'a" onclick="x', onclick: 'x()', merchant: 'M'.repeat(5000), note: { toString: 'x' },
    source: { pkg: 'p', label: 'L'.repeat(500), extra: 1 }, homeSource: 'evil',
  };
  const current = defaultState();
  current.settings.pro = false;
  current.settings.proSource = null;
  const state = keepPhoneSettings(readBackup(wrap(s)).state, current);
  assert.equal(state.settings.pro, false);
  assert.equal(state.settings.consent, null);
  assert.equal('pausedApps' in state.settings, false);
  assert.equal('onerror' in state.settings, false);
  assert.deepEqual([state.settings.theme, state.settings.language, state.settings.feePct, state.settings.monthBudget], ['auto', 'system', 0, null]);
  assert.deepEqual(state.backup, defaultState().backup);
  assert.deepEqual(state.billing, defaultState().billing);
  assert.equal('watched' in state, false);
  assert.equal('script' in state, false);
  const [p] = state.purchases;
  assert.equal('onclick' in p, false);
  assert.deepEqual([p.category, p.merchant.length, p.note, p.source, p.homeSource],
    ['other', 200, '', { pkg: 'p', label: 'L'.repeat(100) }, 'rate']);
});

test('prototype keys and damaged entries are dropped', () => {
  const s = sample();
  const text = wrap(s)
    .replace('"merchantCategory":{', '"merchantCategory":{"__proto__":"dining","constructor":"dining",')
    .replace('"splits":{', '"splits":{"__proto__":{"polluted":1},');
  const { state } = readBackup(text);
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(state.merchantCategory), ['corner deli']);
  assert.deepEqual(Object.keys(state.splits), ['a']);
  const damaged = readBackup(wrap({
    ...s, purchases: [...s.purchases, null, 7, { id: 'c', at: 'yesterday', amount: 1 }, { id: {}, at: AT, amount: 1 },
      { id: 'd', at: AT, amount: 1e300, currency: 'DKK' }, { ...s.purchases[0] }],
    trips: [{ id: 'bad' }],
  }));
  assert.equal(damaged.state.purchases.length, 2);
  assert.equal(damaged.skipped, 7);
});

test('files that are not a backup, too new or too big are refused', async () => {
  for (const [text, wanted] of [
    ['', 'invalid'], ['not json', 'invalid'], ['[]', 'foreign'], ['null', 'foreign'], ['{"app":"other","v":3,"state":{}}', 'foreign'],
    [wrap(sample(), { v: 5 }), 'newer'], [wrap({ ...sample(), v: 9 }), 'newer'],
    [wrap(null), 'foreign'], [wrap({ v: 3 }), 'invalid'], [wrap({ v: 3, purchases: 'x' }), 'invalid'],
    [wrap({ v: 3, purchases: [], trips: {} }), 'invalid'],
    [wrap({ v: 3, purchases: [{ id: 'a', at: AT, amount: 1, currency: { toString: 1 } }] }), 'invalid'],
  ]) {
    assert.throws(() => readBackup(text), code(wanted), text.slice(0, 60));
  }
  assert.throws(() => readBackup(' '.repeat(MAX_BYTES + 1)), code('TOO_LARGE'));
  // Counted in bytes, not characters.
  assert.throws(() => readBackup('æ'.repeat(MAX_BYTES / 2 + 1)), code('TOO_LARGE'));
  const huge = sample();
  huge.purchases = Array.from({ length: 22_000 }, (_, i) => purchase(`p${i}`, { note: 'n'.repeat(1000) }));
  await assert.rejects(backupText(huge), code('TOO_LARGE'));
});

test('a version 1 backup still opens', () => {
  const old = { app: 'spendvice', v: 1, state: { v: 1, purchases: [{ id: 'a', at: AT, amount: 150, currency: 'SEK', dkk: 101.4, dkkSource: 'bank' }] } };
  const { state } = readBackup(`\uFEFF${JSON.stringify(old)}`);
  assert.deepEqual([state.purchases[0].home, state.purchases[0].homeSource, state.settings.home], [101.4, 'bank', 'DKK']);
});

test('encryption: round trip, wrong passphrase and tampering', async () => {
  const s = sample();
  const key = await createKey('correct horse 1');
  assert.equal(key.iterations, 600_000);
  assert.equal(key.master.extractable, false);
  const text = await backupText(s, key);
  const file = JSON.parse(text);
  assert.ok(isEncrypted(text));
  assert.deepEqual([file.app, file.enc, file.kdf, file.iterations], ['spendvice', 1, 'PBKDF2-SHA256', 600_000]);
  assert.deepEqual([file.salt, file.fileSalt, file.iv].map((x) => Buffer.from(x, 'base64').length), [16, 16, 12]);
  assert.ok(!text.includes('Corner Deli') && !text.includes('correct horse'));
  const again = JSON.parse(await backupText(s, key));
  assert.notEqual(again.iv, file.iv);
  assert.notEqual(again.fileSalt, file.fileSalt);
  assert.notEqual(again.data, file.data);

  assert.equal((await openBackup(text, 'correct horse 1')).state.purchases.length, 2);
  assert.throws(() => readBackup(text), code('PASSPHRASE'));
  await assert.rejects(openBackup(text, ''), code('PASSPHRASE'));
  await assert.rejects(openBackup(text, 'correct horse 2'), code('WRONG'));

  const flip = (value) => `${value[0] === 'A' ? 'B' : 'A'}${value.slice(1)}`;
  for (const field of ['data', 'iv', 'salt', 'fileSalt']) {
    await assert.rejects(openBackup(JSON.stringify({ ...file, [field]: flip(file[field]) }), 'correct horse 1'), code('WRONG'), field);
  }
  for (const changed of [{ exportedAt: AT }, { iterations: 600_001 }]) {
    await assert.rejects(openBackup(JSON.stringify({ ...file, ...changed }), 'correct horse 1'), code('WRONG'));
  }
  for (const [changed, wanted] of [
    [{ iterations: 1 }, 'invalid'], [{ iterations: 1e12 }, 'invalid'], [{ kdf: 'none' }, 'invalid'], [{ iv: 'AAAA' }, 'invalid'],
    [{ data: '***' }, 'invalid'], [{ data: 5 }, 'invalid'], [{ enc: 2 }, 'newer'], [{ enc: 0 }, 'invalid'],
  ]) {
    await assert.rejects(openBackup(JSON.stringify({ ...file, ...changed }), 'correct horse 1'), code(wanted), JSON.stringify(changed));
  }
  // What was decrypted is checked like any other backup.
  const inner = await encryptText('{"app":"evil"}', key);
  await assert.rejects(openBackup(inner, 'correct horse 1'), code('foreign'));
  assert.equal(await decryptText(inner, 'correct horse 1'), '{"app":"evil"}');
  assert.ok(MIN_ITERATIONS >= 600_000);
});

test('every error has a text in English and Danish', () => {
  for (const name of ['invalid', 'foreign', 'newer', 'needPassphrase', 'wrongPassphrase', 'tooLarge', 'tooLargeWrite', 'errorKey']) {
    assert.ok(DICTS.en[`backup.${name}`] && DICTS.da[`backup.${name}`], name);
  }
});

test('backup names and which files are removed', () => {
  assert.equal(backupName(day(5)), 'SpendVice-backup-2026-06-05.json');
  assert.equal(nameDate('SpendVice-backup-2026-06-05 (2).json'), '2026-06-05');
  for (const name of ['holiday.json', 'SpendVice-backup-2026-06-05.json.bak', '../SpendVice-backup-2026-06-05.json', 'spendvice-backup-2026-06-05.json']) {
    assert.equal(nameDate(name), null, name);
  }
  const files = [1, 2, 3, 4, 5].map((n) => ({ id: `f${n}`, name: backupName(day(n)), modified: n }));
  files.push({ id: 'other', name: 'taxes.pdf', modified: 99 });
  assert.deepEqual(newestBackups(files).map((f) => f.id), ['f5', 'f4', 'f3', 'f2', 'f1']);
  const own = (keep, ids = [1, 2, 3, 4, 5]) => ({ keep, written: ids.map((n) => ({ id: `f${n}`, name: backupName(day(n)) })) });
  assert.deepEqual(surplus(files, own(3)).map((f) => f.id), ['f2', 'f1']);
  assert.deepEqual(surplus(files, own(7)), []);
  // The file just written stays, even when the clock says it is old.
  assert.deepEqual(surplus(files, own(3), 'f1').map((f) => f.id), ['f3', 'f2']);
  // Only what this install wrote: not without a record, and not a namesake under another id or id under another name.
  assert.deepEqual(surplus(files, { keep: 1 }), []);
  assert.deepEqual(surplus(files, own(1, [1, 2])).map((f) => f.id), ['f1']);
  assert.deepEqual(surplus(files, { keep: 1, written: [{ id: 'f1', name: backupName(day(9)) }, { id: 'f9', name: backupName(day(2)) }] }), []);
});

/** A folder, a key store and a ctx. */
function setup(extra = {}) {
  const files = [];
  let n = 0;
  const folder = { files, broken: null };
  const open = () => { if (folder.broken) throw Object.assign(new Error('x'), { code: folder.broken }); };
  const plugin = {
    folder: async () => ({ name: 'SpendVice', ok: !folder.broken }),
    list: async () => { open(); return { files: files.map((f) => ({ ...f })) }; },
    write: async ({ name, data, replace }) => {
      open();
      if (replace) files.splice(files.findIndex((f) => f.id === replace), 1);
      const id = `id${++n}`;
      let free = name;
      for (let i = 1; files.some((f) => f.name === free); i++) free = name.replace('.json', ` (${i}).json`);
      files.push({ id, name: free, data, modified: n });
      return { id, name: free };
    },
    remove: async ({ id }) => { open(); files.splice(files.findIndex((f) => f.id === id), 1); },
  };
  const key = { value: null };
  const keys = { get: async () => key.value };
  const state = sample();
  state.backup = { folder: 'SpendVice', auto: true, last: null, keep: 3, ...extra };
  const ctx = { state, saved: 0, save: async () => { ctx.saved++; } };
  const run = (now, more = {}) => runBackup(ctx, { now, plugin, keys, ...more });
  const change = () => ctx.state.purchases.push(purchase(`x${++n}`));
  return { ctx, folder, files, key, run, change, plugin, keys };
}

test('a backup is written after changes, at most once a day, and on demand', async () => {
  const { ctx, files, run, change } = setup();
  assert.equal(await run(day(1, 8)), 'written');
  assert.equal(ctx.saved, 1);
  assert.equal(ctx.state.backup.last, day(1, 8).toISOString());
  change();
  assert.equal(await run(day(1, 20)), 'today');
  assert.equal(await run(day(2, 8)), 'written');
  assert.equal(await run(day(3, 8)), 'unchanged');
  ctx.state.rates.DKK['2026-06-11'] = { SEK: 1.4 };
  assert.equal(await run(day(4, 8)), 'unchanged');
  assert.equal(files.length, 2);
  // On demand: today's own file is replaced, not doubled.
  change();
  assert.equal(await run(day(2, 9), { force: true }), 'written');
  assert.deepEqual(files.map((f) => f.name), ['SpendVice-backup-2026-06-01.json', 'SpendVice-backup-2026-06-02.json']);
  assert.equal(readBackup(files[1].data).state.purchases.length, 4);
});

test('nothing is written when off, without a folder or when there is nothing to save', async () => {
  assert.equal(await setup({ auto: false }).run(day(1)), 'off');
  assert.equal(await setup({ folder: null }).run(day(1), { force: true }), 'off');
  const empty = setup();
  Object.assign(empty.ctx.state, { purchases: [], trips: [] });
  assert.equal(await empty.run(day(1)), 'empty');
  assert.equal(empty.files.length, 0);
});

test('the newest N are kept, and files of another install are never overwritten', async () => {
  const { files, run, change } = setup();
  files.push({ id: 'old', name: backupName(day(1)), data: 'from before the reinstall', modified: 0 });
  files.push({ id: 'mine', name: 'notes.txt', data: 'x', modified: 0 });
  await run(day(1));
  assert.equal(files.find((f) => f.id === 'old').data, 'from before the reinstall');
  assert.ok(files.some((f) => f.name === 'SpendVice-backup-2026-06-01 (1).json'));
  for (let n = 2; n <= 6; n++) {
    change();
    await run(day(n));
  }
  // The file from before is not this install's to delete.
  assert.deepEqual(files.map((f) => f.name).sort(), ['SpendVice-backup-2026-06-01.json', 'SpendVice-backup-2026-06-04.json',
    'SpendVice-backup-2026-06-05.json', 'SpendVice-backup-2026-06-06.json', 'notes.txt']);
  assert.equal(files.find((f) => f.id === 'old').data, 'from before the reinstall');
});

test('failures are remembered, retried, and warned about after three days', async () => {
  const { ctx, folder, files, run, change } = setup();
  await run(day(1));
  folder.broken = 'NO_ACCESS';
  change();
  assert.equal(await run(day(2)), 'failed');
  assert.equal(ctx.state.backup.error, 'NO_ACCESS');
  assert.equal(await run(new Date(day(2).getTime() + 1000)), 'wait');
  assert.equal(await run(day(3)), 'failed');
  assert.equal(ctx.state.backup.failedSince, day(2).toISOString());
  assert.equal(isOverdue(ctx.state, day(4)), false);
  assert.equal(isOverdue(ctx.state, day(5)), true);
  ctx.state.backup.auto = false;
  assert.equal(isOverdue(ctx.state, day(9)), false);
  ctx.state.backup.auto = true;
  folder.broken = null;
  assert.equal(await run(day(6)), 'written');
  assert.equal(ctx.state.backup.failedSince, undefined);
  assert.equal(isOverdue(ctx.state, day(9)), false);
  assert.equal(files.length, 2);
});

test('a folder that disappears is noticed even when nothing changes', async () => {
  const { ctx, folder, run } = setup();
  await run(day(1));
  folder.broken = 'NO_ACCESS';
  assert.equal(await run(day(2)), 'failed');
  assert.equal(ctx.state.backup.failedSince, day(2).toISOString());
});

test('protected backups are never written without the key', async () => {
  const { ctx, files, key, run } = setup({ encrypted: true });
  assert.equal(await run(day(1)), 'failed');
  assert.equal(ctx.state.backup.error, 'KEY');
  assert.equal(files.length, 0);
  key.value = await createKey('correct horse 1');
  assert.equal(await run(day(2)), 'written');
  assert.ok(isEncrypted(files[0].data));
});

test('data that was deleted or replaced while writing is left alone', async () => {
  const { ctx, plugin, keys } = setup();
  const before = ctx.state;
  const write = plugin.write;
  plugin.write = async (options) => {
    const written = await write(options);
    ctx.state = defaultState();
    return written;
  };
  assert.equal(await runBackup(ctx, { now: day(1), plugin, keys }), 'replaced');
  assert.equal(ctx.saved, 0);
  assert.equal(before.backup.last, null);
  assert.deepEqual(ctx.state.backup, defaultState().backup);
});

test('the fingerprint follows the data, not the phone', async () => {
  const s = sample();
  const first = await fingerprint(s);
  s.settings.consent = { version: 1 };
  s.backup.last = AT;
  assert.equal(await fingerprint(s), first);
  s.purchases[0].note = 'changed';
  assert.notEqual(await fingerprint(s), first);
});
