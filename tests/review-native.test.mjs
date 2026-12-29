import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const local = new Map();
globalThis.localStorage = {
  getItem: (k) => local.get(k) ?? null,
  setItem: (k, v) => local.set(k, String(v)),
};
globalThis.window = {};

const { Spend } = await import('../www/js/native.js');
const { ingest, collect } = await import('../www/js/ingest.js');
const { budgetForNative } = await import('../www/js/totals.js');
const { defaultState } = await import('../www/js/store.js');
const { setLocale } = await import('../www/js/i18n/index.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const AT = new Date(2026, 5, 10, 12, 0).getTime();
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

setLocale('system', ['en-GB']);

const state = () => {
  const s = defaultState();
  s.settings.home = 'DKK';
  return s;
};
const APPS = {
  wallet: 'Google Wallet', bank: 'Eksempel Bank', other: 'Prøve Sparekasse', mp: 'MobilePay',
};
let n = 0;
const item = (pkg, amount, extra = {}) => ({
  id: `r${++n}`, pkg, appLabel: APPS[pkg], amount, currency: 'DKK', merchant: '', postedAt: AT, ...extra,
});
const fresh = () => {
  local.clear();
  window.__spendFake.notify({ pkg: 'com.example.wallet', title: 'Corner Deli', amount: 45, currency: 'DKK' });
};
const waiting = () => window.__spendFake.data().inbox;

test('the inbox keeps a purchase until it has been saved', async () => {
  fresh();
  const s = state();
  const failed = await collect(s, Spend, async () => { throw new Error('quota'); });
  assert.deepEqual([failed.count, failed.error.message, waiting().length], [1, 'quota', 1]);
  // The same state again, and one as the app finds it after a restart.
  for (const next of [s, state()]) {
    assert.equal(waiting().length, 1);
    if (next !== s) {
      let atSave;
      await collect(next, Spend, async () => { atSave = waiting().length; });
      assert.equal(atSave, 1, 'still there while it is being saved');
    }
    assert.equal(next.purchases.length, 1);
  }
  assert.equal(waiting().length, 0);
});

test('items that a state already has are not added again, and are acknowledged', async () => {
  fresh();
  const s = state();
  ingest(s, (await Spend.drain()).items);
  await collect(s, Spend, async () => {});
  assert.deepEqual([s.purchases.length, waiting().length], [1, 0]);
});

test('only the acknowledged items leave the inbox', async () => {
  fresh();
  const { items } = await Spend.drain();
  window.__spendFake.notify({ pkg: 'com.example.bank', amount: 9, currency: 'DKK' });
  await Spend.ack({ ids: items.map((i) => i.id) });
  assert.deepEqual(waiting().map((i) => i.amount), [9]);
});

test('a delivered item without an ack is dropped after 30 days, an undelivered one is not', async () => {
  fresh();
  const real = Date.now;
  try {
    Date.now = () => real() + 40 * DAY;
    assert.equal((await Spend.drain()).items.length, 1, 'old, but never delivered');
    Date.now = () => real() + 69 * DAY;
    assert.equal((await Spend.drain()).items.length, 1);
    Date.now = () => real() + 71 * DAY;
    assert.equal((await Spend.drain()).items.length, 0);
  } finally {
    Date.now = real;
  }
});

const count = (items) => {
  const s = state();
  ingest(s, items);
  return s.purchases.length;
};
const later = (pkg, minutes) => item(pkg, 45, { postedAt: AT + minutes * MINUTE });

test('beyond ten minutes only a wallet is paired with another app', () => {
  assert.equal(count([item('bank', 45), later('other', 10)]), 1);
  assert.equal(count([item('bank', 45), later('other', 11)]), 2);
  assert.equal(count([item('bank', 45), later('other', 150)]), 2);
  assert.equal(count([item('bank', 45), later('wallet', 45)]), 1);
  assert.equal(count([item('wallet', 45), later('bank', 45)]), 1);
  assert.equal(count([item('mp', 45), later('bank', 45)]), 1);
  // A purchase two apps have reported already does not take a late third.
  assert.equal(count([item('wallet', 45), later('bank', 1), later('other', 45)]), 2);
});

test('once the bank has said what it charged, only that amount matches', () => {
  const bank = () => item('bank', 150, { currency: 'SEK', home: 101.4 });
  assert.equal(count([bank(), item('wallet', 101.4, { postedAt: AT + MINUTE })]), 1);
  assert.equal(count([bank(), item('wallet', 102, { postedAt: AT + MINUTE })]), 2);
});

test('the listener is told about next month and the trips that start soon', () => {
  const s = state();
  s.settings.monthBudget = 500;
  const trip = (id, from, to) => ({ id, name: `Trip ${id}`, from, to, budget: 100 });
  s.trips = [
    trip('over', '2026-12-01', '2026-12-20'), trip('now', '2026-12-28', '2027-01-03'),
    trip('soon', '2027-01-30', '2027-02-04'), trip('far', '2027-01-31', '2027-02-04'),
  ];
  s.purchases = [{ id: 'a', at: '2027-01-02T12:00:00', home: 30 }];
  const { periods } = budgetForNative(s, new Date(2026, 11, 30, 12));
  assert.deepEqual(periods.map((p) => [p.key, p.spent]),
    [['m:2026-12', 0], ['m:2027-01', 30], ['t:now', 30], ['t:soon', 0]]);
  assert.equal(periods[1].from, new Date(2027, 0, 1).getTime());
  assert.equal(periods[1].to, new Date(2027, 0, 31, 23, 59, 59, 999).getTime());
  assert.match(periods[1].warn100, /January/);
});

test('every translatable Android string exists in every language', () => {
  const res = 'android/app/src/main/res';
  const list = (dir) => readdirSync(new URL(`../${res}/${dir}`, import.meta.url));
  const names = (path, translatable) => [...read(`${res}/${path}`).matchAll(/<string name="(\w+)"([^>]*)>/g)]
    .filter(([, , rest]) => !translatable || !rest.includes('translatable="false"')).map((m) => m[1]).sort();
  // values-night is the dark theme, not a language.
  const languages = readdirSync(new URL(`../${res}`, import.meta.url)).filter((d) => /^values-/.test(d) && d !== 'values-night');
  assert.equal(languages.length, 7);
  // Every file in values/ that has something to translate: lint's MissingTranslation looks at all of them.
  const files = list('values').filter((file) => names(`values/${file}`, true).length);
  assert.deepEqual(files.sort(), ['quick_strings.xml', 'reminder_strings.xml', 'strings.xml', 'widget_strings.xml']);
  assert.deepEqual(names('values/strings.xml', true), ['budget_channel', 'listener_label']);
  for (const dir of languages) {
    for (const file of files) assert.deepEqual(names(`${dir}/${file}`, false), names(`values/${file}`, true), `${dir}/${file}`);
  }
});

test('the workflow publishes a release only for a build signed with the real key', () => {
  const yml = read('.github/workflows/build.yml');
  const step = (name) => yml.split(/\n(?=      - )/).find((block) => block.includes(name));
  assert.match(step('Build APK and app bundle'), /id: build[\s\S]*if \[ -n "\$KEYSTORE_BASE64" \]; then[\s\S]*signed=true[\s\S]*else[\s\S]*::warning::/);
  assert.equal(yml.match(/signed=true/g).length, 1);
  assert.match(step('gh release create'), /if: steps\.build\.outputs\.signed == 'true'/);
  assert.match(step('gh release create'), /SpendVice\.apk SpendVice\.aab SHA256SUMS\.txt/);
  assert.doesNotMatch(step('actions/upload-artifact'), /\n\s+if:/);
  assert.match(yml, /sha256sum SpendVice\.apk SpendVice\.aab > SHA256SUMS\.txt/);
});

test('the listener stores a purchase before it counts it as seen', () => {
  const java = read('android/app/src/main/java/dk/baldissera/spendvice/Inbox.java');
  const add = java.slice(java.indexOf('private static List<String> addPurchase'));
  assert.ok(add.indexOf('write(context, INBOX') < add.indexOf('putString(RECENT'));
  assert.ok(java.indexOf(': addPurchase(context, item') < java.indexOf('log.add(entry)'));
  assert.match(java, /for \(String name : new String\[\] \{INBOX, RAW, RECORDED,/);
  const clearRaw = java.slice(java.indexOf('static synchronized void clearRaw'), java.indexOf('private static List<JSONObject> read'));
  assert.doesNotMatch(clearRaw, /RECORDED/);
});

test('every class in the manifest exists, and nothing is exported without need', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  const dir = readdirSync(new URL('../android/app/src/main/java/dk/baldissera/spendvice/', import.meta.url));
  const declared = [...manifest.matchAll(/<(activity|service|receiver)\b([^>]*)>/g)].map(([, kind, attrs]) => ({
    kind, name: /android:name="\.(\w+)"/.exec(attrs)?.[1], exported: /android:exported="true"/.test(attrs),
  }));
  for (const { name } of declared) assert.ok(dir.includes(`${name}.java`), name);
  assert.deepEqual(declared.filter((c) => c.exported).map((c) => c.name).sort(),
    ['AddTileService', 'MainActivity', 'PurchaseListener', 'SpendWidgetProvider', 'SpendWidgetWideProvider']);
  const permissions = [...manifest.matchAll(/<uses-permission android:name="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(permissions).size, permissions.length);
  assert.ok(permissions.includes('android.permission.RECEIVE_BOOT_COMPLETED'));
});

test('a tap on the tile is not followed again after Android restores the app', () => {
  const java = (name) => read(`android/app/src/main/java/dk/baldissera/spendvice/${name}.java`);
  const activity = java('MainActivity');
  assert.match(activity, /savedInstanceState != null[^\n]*putExtra\(QuickPlugin\.EXTRA_HANDLED, true\)/);
  assert.ok(activity.indexOf('EXTRA_HANDLED') < activity.indexOf('super.onCreate'));
  assert.match(java('QuickPlugin'), /FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY[\s\S]*getBooleanExtra\(EXTRA_HANDLED[\s\S]*putExtra\(EXTRA_HANDLED/);
  assert.doesNotMatch(java('QuickPlugin'), /SavedStateRegistry/);
});

test('the stand-in phone keeps the listener order: a taught format comes before the withdrawal reader', async () => {
  const { Rules } = await import('../www/js/native/rules.js');
  local.clear();
  await Rules.setRules({ rules: [{ id: 'r1' }] });
  const claims = { purchase: { ruleId: 'r1', purchase: { amount: 5, currency: 'DKK', merchant: 'Corner Deli' } }, skip: { ruleId: 'r1', purchase: null } };
  Rules.emulate((rules, pkg, title) => claims[title] ?? null);
  for (const title of ['purchase', 'skip', 'other']) {
    window.__spendFake.notify({ pkg: 'com.example.bank', title, kind: 'cash', amount: 500, currency: 'DKK' });
  }
  assert.deepEqual(waiting().map((i) => [i.title, i.kind]), [['purchase', undefined], ['other', 'cash']]);
});
