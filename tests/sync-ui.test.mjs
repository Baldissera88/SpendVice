// The pure parts of the Sync screens, and what the words and the policy must say.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)), removeItem: (k) => local.delete(k) };
globalThis.window = {};

const { strongEnough, normalized, suggestPassphrase, ago, homeProblem, problemText } = await import('../www/js/views/sync.js');
const { WORDS } = await import('../www/js/views/words.js');
const { DICTS, LANGUAGES, setLocale } = await import('../www/js/i18n/index.js');

test('a sync passphrase has at least 12 characters and is not a trivial one', () => {
  for (const good of ['abcdefgh1jkl', 'red fox ran home', '  red   fox ran by me ', '一二三四五六七八九十甲乙']) assert.ok(strongEnough(good), good);
  for (const bad of ['', 'abcdefghijk', 'en to tre', 'a a a a', 'aaaaaaaaaaaa', 'abababababab', '123456789012',
    '1234 5678 9012', 'password1234', 'Pass Word 1234', '           a ', '😀😀😀😀😀😀']) assert.ok(!strongEnough(bad), bad);
  assert.equal(normalized('  e\u0301t og to  '), '\u00e9t og to');
});

test('a suggested passphrase is five words from the list and passes the rule', () => {
  assert.ok(WORDS.length >= 300 && new Set(WORDS).size === WORDS.length);
  assert.ok(WORDS.every((w) => /^[a-z]{3,}$/.test(w)));
  for (let i = 0; i < 200; i++) {
    const words = suggestPassphrase();
    assert.equal(words.split(' ').filter((w) => WORDS.includes(w)).length, 5, words);
    assert.ok(strongEnough(words), words);
  }
});

test('the last sync is told in words, in the language of the app', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  setLocale('en');
  assert.equal(ago(now - 5000, now), 'just now');
  assert.equal(ago(now + 5000, now), 'just now', 'a clock that is ahead');
  assert.equal(ago(now - 3 * 60_000, now), '3 minutes ago');
  assert.equal(ago(now - 2 * 3_600_000, now), '2 hours ago');
  assert.equal(ago(now - 26 * 3_600_000, now), 'yesterday');
  setLocale('da');
  assert.equal(ago(now - 3 * 60_000, now), 'for 3 minutter siden');
  setLocale('en');
});

test('Home speaks up only when something has to be done', () => {
  const on = { on: true, signedIn: true, hasKey: true, error: null, failures: 0 };
  assert.equal(homeProblem(null), null);
  assert.equal(homeProblem({ ...on, on: false, error: 'signed-out' }), null);
  assert.equal(homeProblem(on), null);
  assert.equal(homeProblem({ ...on, error: 'signed-out' }), 'signedOut');
  assert.equal(homeProblem({ ...on, error: 'wrong-passphrase' }), 'passphrase');
  assert.equal(homeProblem({ ...on, error: 'offline', failures: 2 }), null);
  assert.equal(homeProblem({ ...on, error: 'offline', failures: 3 }), 'failing');
  assert.equal(homeProblem({ ...on, choice: { reason: 'restored' } }), 'choice');
});

test('every error code of sync has its own sentence', () => {
  setLocale('en');
  // Every code that is thrown anywhere, read from the code itself.
  const sources = ['sync/index', 'sync/codec', 'sync/drive', 'sync/memory', 'native/sync']
    .map((name) => readFileSync(new URL(`../www/js/${name}.js`, import.meta.url), 'utf8')).join('\n');
  const codes = ['signed-out', 'offline', 'quota', 'wrong-passphrase', 'no-remote', 'remote-exists', 'failed', 'damaged', 'newer', 'needs-choice'];
  const thrown = [...sources.matchAll(/new SyncError\('([a-z-]+)'/g)].map((m) => m[1]);
  assert.deepEqual(thrown.filter((c) => !codes.includes(c)), []);
  for (const lang of LANGUAGES) {
    setLocale(lang);
    assert.equal(new Set(codes.map(problemText)).size, codes.length, lang);
  }
  setLocale('en');
  assert.equal(problemText('something-new'), problemText('failed'));
  // A run can fail after the others' news was taken in: the sentence claims nothing about that.
  assert.equal(problemText('failed'), 'Sync did not work. Try again in a while.');
});

test('every language has the same sync texts with the same placeholders', () => {
  const keys = (lang) => Object.keys(DICTS[lang]).filter((k) => k.startsWith('sync.') || k.startsWith('privacy.sync.')).sort();
  const holes = (lang, key) => (DICTS[lang][key].match(/\{\w+\}/g) ?? []).sort().join();
  for (const lang of LANGUAGES) {
    assert.deepEqual(keys(lang), keys('en'), lang);
    for (const key of keys('en')) assert.equal(holes(lang, key), holes('en', key), `${lang} ${key}`);
  }
});

test('the promises name sync as the way copies leave by themselves', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  setLocale('en');
  for (const key of ['ux.promise', 'pro.promise', 'consent.where', 'settings.dataText', 'split.peopleEmpty']) {
    assert.match(DICTS.en[key], /sync/, key);
    assert.match(DICTS.en[key], /Google Drive/, key);
  }
  assert.match(DICTS.en['consent.sent'], /Unless you sign in for sync/);
  const exact = 'SpendVice has no server; when you turn sync on, encrypted copies are stored in your own Google Drive and only your passphrase can open them.';
  assert.ok(DICTS.en['privacy.sync.p1'].endsWith(exact));
  for (const path of ['docs/PRIVACY.md', 'docs/privacy.html', 'README.md', 'CHANGELOG.md']) assert.ok(read(path).includes(exact), path);
});
