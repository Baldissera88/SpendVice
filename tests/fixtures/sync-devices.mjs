// Simulated devices for the sync tests: each has its own state, shadow store and sign-in, and they
// share one in-memory transport storage. `clock` is the shared time; a device may be off it.

import { createSync } from '../../www/js/sync/index.js';
import { memoryStore } from '../../www/js/sync/shadow.js';
import { memoryStorage, memoryTransport } from '../../www/js/sync/memory.js';
import { replaceState } from '../../www/js/replace.js';
import { defaultState } from '../../www/js/store.js';
import { retryPending, applyRates, ingest, saveEdit } from '../../www/js/ingest.js';
import { convertCash, priceCash } from '../../www/js/cash.js';
import { applySubscriptions } from '../../www/js/subscriptions.js';
import { bump } from '../../www/js/perf.js';
import { setLocale } from '../../www/js/i18n/index.js';

setLocale('en', ['en-GB']);

export const PASS = 'correct horse battery staple';
export const BANK = { pkg: 'com.example.bank', appLabel: 'Eksempel Bank' };

const account = () => ({
  current: async () => ({ email: 'kim@example.test' }),
  token: async () => 'test-token',
});

export function world(start = Date.parse('2026-12-29T12:00:00Z')) {
  const clock = { time: start };
  const storage = memoryStorage();
  const devices = [];

  async function device(state = defaultState(), { skew = 0 } = {}) {
    const d = { skew, store: memoryStore(), transport: memoryTransport(storage) };
    d.now = () => clock.time + d.skew;
    d.open = () => createSync({
      store: d.store, transport: d.transport, account: account(), now: d.now, auto: false, busyUI: () => false,
      replace: (ctx, build, prepare) => replaceState(ctx, build, async () => bump(), prepare),
    });
    d.ctx = {
      state,
      replacing: false,
      save: async () => bump(),
      render: async () => {},
      applyTheme() {},
      /** What app.js does on a sync run, without the listener and the network. */
      async sync() {
        const s = d.ctx.state;
        retryPending(s);
        applyRates(s);
        convertCash(s);
        priceCash(s);
        applySubscriptions(s, '2026-12-29');
        bump();
        await d.sync.changed(d.ctx);
      },
    };
    d.sync = d.open();
    await d.sync.boot(d.ctx);
    /** After a change to d.ctx.state: what ctx.changed() does. */
    d.changed = async () => {
      clock.time += 1000;
      await d.ctx.sync();
    };
    d.run = async () => {
      clock.time += 1000;
      return d.sync.now(d.ctx);
    };
    d.create = async (passphrase = PASS) => {
      await d.sync.start({ passphrase, create: true });
      return d.run();
    };
    /** `adopt` answers the question a device with purchases of its own is asked. */
    d.join = async (passphrase = PASS, adopt = 'combine') => {
      await d.sync.start({ passphrase, create: false, adopt });
      return d.run();
    };
    devices.push(d);
    return d;
  }

  /** Every device syncs, twice over, so that the last ones' news reaches the first. */
  async function settle(list = devices) {
    for (let round = 0; round < 3; round++) for (const d of list) await d.run();
  }

  return { clock, storage, devices, device, settle };
}

/** A state of a phone in use. */
export function phone() {
  const state = defaultState();
  Object.assign(state.settings, { home: 'DKK', watchedSetupDone: true });
  return state;
}

export const add = (state, merchant, amount, at = '2026-12-20T10:00:00.000Z', extra = {}) => saveEdit(state, null, {
  at, merchant, amount, currency: 'DKK', category: '', note: '', ...extra,
});

export const edit = (state, id, change) => {
  const p = state.purchases.find((x) => x.id === id);
  return saveEdit(state, id, {
    at: p.at, merchant: p.merchant, category: p.category, amount: p.amount, currency: p.currency, note: p.note,
    home: undefined, ...change,
  });
};

export const remove = (state, id) => {
  state.purchases = state.purchases.filter((p) => p.id !== id);
};

let serial = 0;
export const notice = (over = {}) => {
  const item = {
    id: `n-${++serial}`, ...BANK, amount: 42.5, currency: 'DKK', merchant: 'Lyng Bageri',
    postedAt: Date.parse('2026-12-29T09:15:10Z'), ...over,
  };
  // What the listener passes on, and what the fingerprint is made of.
  return { title: item.appLabel, text: `${item.amount.toFixed(2)} ${item.currency} ${item.merchant}`, ...item };
};

export const told = (state, item) => ingest(state, [item]);
