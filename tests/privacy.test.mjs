import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Just enough of a browser for the modules under test: localStorage and one IndexedDB store.
const local = new Map();
globalThis.localStorage = {
  getItem: (k) => local.get(k) ?? null,
  setItem: (k, v) => local.set(k, String(v)),
};
globalThis.window = {};
const kv = new Map();
const later = (fn) => setTimeout(fn);
globalThis.indexedDB = {
  open() {
    const db = {
      transaction() {
        const tx = {
          objectStore: () => ({
            get: (k) => ({ result: structuredClone(kv.get(k)) }),
            put: (v, k) => { kv.set(k, structuredClone(v)); return {}; },
            clear: () => { kv.clear(); return {}; },
          }),
        };
        later(() => tx.oncomplete());
        return tx;
      },
    };
    const request = { result: db };
    later(() => request.onsuccess());
    return request;
  },
};

const { Spend } = await import('../www/js/native.js');
const { defaultState, saveState, loadState, migrate } = await import('../www/js/store.js');
const { clearExports, shareFile } = await import('../www/js/export.js');
const { wipe } = await import('../www/js/views/settings.js');
const { hasConsent, needsConsent, giveConsent, withdrawConsent, CONSENT_VERSION, POLICY } = await import('../www/js/views/setup.js');
const { DICTS } = await import('../www/js/i18n/index.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function usedContext() {
  const state = defaultState();
  state.purchases = [{ id: 'a', at: '2026-12-01T10:00:00Z', amount: 5, currency: 'DKK', home: 5, merchant: 'Corner Deli' }];
  state.trips = [{ id: 't', name: 'Sample Trip', from: '2026-12-01', to: '2026-12-02' }];
  state.people = [{ id: 'p', name: 'Alex Eksempel' }];
  return {
    state, watched: ['com.example.wallet'], chosen: new Set(['com.example.wallet']), setupStep: 3,
    categoryMonth: '2026-12', appsOpen: true, logOpen: true, filter: { month: '2026-12', trip: 't', category: 'other' },
    home: () => state.settings.home,
    save() { return saveState(this.state); },
    sync: async () => {},
  };
}

async function fillPhone() {
  window.__spendFake.setAccess(true);
  await Spend.setWatched({ packages: ['com.example.wallet'] });
  await Spend.setHome({ currency: 'SEK' });
  await Spend.setBudget({ budget: { periods: [{ key: 'trip', label: 'Sample Trip' }] } });
  window.__spendFake.notify({ pkg: 'com.example.wallet', title: 'Corner Deli', amount: 5, currency: 'DKK' });
}

test('delete all data empties the phone, the cache, the database and the memory', async () => {
  const ctx = usedContext();
  await giveConsent(ctx);
  await fillPhone();
  assert.ok(kv.size && window.__spendFake.data().raw.length && window.__spendFake.data().inbox.length);
  let cache = false;
  let syncOff = false;
  // Sync has its own storage, which this stand-in browser does not have (tests/sync-engine.test.mjs).
  await wipe(ctx, { clearFiles: async () => { cache = true; }, stopSync: async () => { syncOff = true; } });
  assert.ok(syncOff, 'sync is turned off before the data goes');
  const phone = window.__spendFake.data();
  assert.deepEqual([phone.watched, phone.inbox, phone.raw, phone.budget, phone.home], [[], [], [], null, null]);
  assert.equal(phone.access, true, 'Android owns the access switch');
  assert.ok(cache);
  assert.equal(kv.size, 0);
  assert.deepEqual(await loadState(), defaultState());
  assert.deepEqual(ctx.state, defaultState());
  assert.equal(hasConsent(ctx.state), false);
  assert.deepEqual([ctx.watched, ctx.chosen, ctx.setupStep, ctx.categoryMonth, ctx.appsOpen, ctx.logOpen, ctx.filter],
    [[], null, 1, '', false, false, { month: '', trip: '', category: '' }]);
});

test('a running sync is finished before the data is removed, and a failing phone keeps the data', async () => {
  const ctx = usedContext();
  await ctx.save();
  const order = [];
  ctx.sync = async () => { order.push('sync'); };
  const before = ctx.state;
  const plugin = {
    setWatched: async () => { order.push('stop'); },
    clearAll: async () => { order.push('native'); throw new Error('no'); },
  };
  await assert.rejects(wipe(ctx, { plugin, stopSync: async () => { order.push('sync off'); } }));
  assert.deepEqual(order, ['stop', 'sync', 'sync off', 'native']);
  assert.equal(ctx.state, before);
  assert.equal(kv.size, 1);
  kv.clear();
});

test('exported files are removed from the app cache, and only the latest export stays', async () => {
  let files = ['spendvice-all.csv', 'spendvice-backup-2026-12-01.json', 'other.bin'];
  window.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      Filesystem: {
        readdir: async ({ directory }) => {
          assert.equal(directory, 'CACHE');
          return { files: [...files.map((name) => ({ name, type: 'file' })), { name: 'spendvice-folder', type: 'directory' }] };
        },
        deleteFile: async ({ path }) => { files = files.filter((f) => f !== path); },
        writeFile: async ({ path }) => { files.push(path); return { uri: `file:///cache/${path}` }; },
      },
      Share: { share: async () => {} },
    },
  };
  await shareFile('spendvice-new.csv', 'x', 'text/csv');
  assert.deepEqual(files, ['other.bin', 'spendvice-new.csv']);
  await clearExports();
  assert.deepEqual(files, ['other.bin']);
  delete window.Capacitor;
});

test('consent is recorded with time and version, survives migration and can be withdrawn', async () => {
  const ctx = usedContext();
  ctx.state.settings.watchedSetupDone = true;
  assert.equal(needsConsent(ctx.state, ctx.watched), true, 'set up before consent existed');
  assert.equal(needsConsent(ctx.state, []), false);
  await giveConsent(ctx);
  const { consent } = migrate(await loadState()).settings;
  assert.equal(consent.version, CONSENT_VERSION);
  assert.ok(!Number.isNaN(Date.parse(consent.at)));
  assert.equal(needsConsent(ctx.state, ctx.watched), false);
  await Spend.setWatched({ packages: ['com.example.wallet'] });
  await withdrawConsent(ctx);
  assert.equal(hasConsent(ctx.state), false);
  assert.deepEqual([ctx.watched, window.__spendFake.data().watched, ctx.state.purchases.length], [[], [], 1]);
  assert.equal((await loadState()).settings.consent, null);
});

test('every method of the stand-in phone exists in the native plugin', () => {
  const java = read('android/app/src/main/java/dk/baldissera/spendvice/SpendPlugin.java');
  const native = new Set([...java.matchAll(/@PluginMethod\s+public void (\w+)/g)].map((m) => m[1]));
  assert.deepEqual(Object.keys(Spend).filter((name) => name !== 'addListener' && !native.has(name)), []);
});

test('the published policy says the same as the one in the app', () => {
  const plain = (text) => text.replace(/<[^>]+>/g, ' ').replace(/[*`]/g, '').replace(/&amp;/g, '&').replace(/\s+/g, '');
  const keys = ['privacy.title', 'privacy.updated', 'privacy.intro',
    ...POLICY.flatMap(([s, n]) => [`privacy.${s}.title`, ...Array.from({ length: n }, (_, i) => `privacy.${s}.p${i + 1}`)])];
  for (const [path, lang] of [['docs/PRIVACY.md', 'en'], ['docs/privacy.html', 'en'], ['docs/da/privacy.html', 'da']]) {
    const page = plain(read(path));
    assert.deepEqual(keys.filter((key) => !page.includes(plain(DICTS[lang][key]))), [], path);
  }
});
