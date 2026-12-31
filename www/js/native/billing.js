// The SpendBilling plugin on the phone (Google Play Billing), and its stand-in in a plain browser.
//
// connect()                      -> { available }
// product({ id, subscription })  -> { available, found, price }
// purchases({ id, subscriptionId }) -> { available, ok, purchases: [{ products, state, acknowledged, token }] }
// buy({ id })                    -> { code: 'ok' | 'cancelled' | 'owned' | 'unavailable' | 'error' }
// acknowledge({ token })         -> { ok }
// cached()                       -> { confirmedAt }   when Play last confirmed a purchase, or 0
// event 'purchasesUpdated'       -> { code, purchases }

import { isNative, isTest, fakeStore, expose } from './fake.js';

// What belongs to Google Play survives "delete all data", so it is kept under another prefix.
const PLAY_KEY = 'spendvice-play-billing';
const PLAY = {
  service: true, product: null, owned: null, acknowledged: false, outcome: 'success', failPurchases: false,
};
const DELAY_MS = 30;

function fakePlugin() {
  const app = fakeStore('billing', { enforced: null, earlyUsers: null, confirmedAt: 0 });
  const loadPlay = () => ({ ...PLAY, ...JSON.parse(localStorage.getItem(PLAY_KEY) || '{}') });
  const setPlay = (patch) => localStorage.setItem(PLAY_KEY, JSON.stringify({ ...loadPlay(), ...patch }));
  const calls = [];
  const listeners = [];

  const list = () => {
    const { owned, acknowledged, product } = loadPlay();
    if (!owned) return [];
    return [{ products: [product?.id ?? 'spendvice_pro'], state: owned, acknowledged, token: 'fake-token' }];
  };
  const emit = (code, purchases = []) => setTimeout(() => listeners.forEach((f) => f({ code, purchases })), DELAY_MS);

  expose('billing', {
    data: () => ({ ...app.load(), play: loadPlay(), calls: [...calls] }),
    /** Changes what Google Play knows, e.g. { product: { price: '59,00 kr.' } }. */
    play: setPlay,
    /** Simulates the build-time switch. Takes effect after a reload. */
    configure: (patch) => { app.change((d) => Object.assign(d, patch)); },
    /** A slow payment has gone through. */
    completePending: () => { setPlay({ owned: 'purchased', acknowledged: false }); emit('ok', list()); },
    /** Between tests: forgets the calls made and who listens. */
    reset: () => { calls.length = 0; listeners.length = 0; },
    /** Refunded or revoked in Play. */
    revoke: () => setPlay({ owned: null, acknowledged: false }),
  });

  const log = (name) => { calls.push(name); return loadPlay(); };
  return {
    testConfig: () => {
      const { enforced, earlyUsers } = app.load();
      return { ...(enforced === null ? {} : { enforced }), ...(earlyUsers === null ? {} : { earlyUsers }) };
    },
    connect: async () => ({ available: log('connect').service }),
    product: async ({ id }) => {
      const { service, product } = log('product');
      if (!service) return { available: false };
      return product ? { available: true, found: true, id, price: product.price } : { available: true, found: false };
    },
    purchases: async () => {
      const { service, failPurchases } = log('purchases');
      if (!service || failPurchases) return { available: service, ok: false, purchases: [] };
      const purchases = list();
      app.change((d) => { d.confirmedAt = purchases.some((p) => p.state === 'purchased') ? Date.now() : 0; });
      return { available: true, ok: true, purchases };
    },
    buy: async () => {
      const { service, product, outcome, owned } = log('buy');
      if (!service || !product) return { code: 'unavailable' };
      if (owned === 'purchased') return { code: 'owned' };
      if (outcome === 'cancel') emit('cancelled');
      else if (outcome === 'error') emit('error');
      else {
        setPlay({ owned: outcome === 'pending' ? 'pending' : 'purchased', acknowledged: false });
        app.change((d) => { if (outcome !== 'pending') d.confirmedAt = Date.now(); });
        emit('ok', list());
      }
      return { code: 'ok' };
    },
    acknowledge: async () => { log('acknowledge'); setPlay({ acknowledged: true }); return { ok: true }; },
    cached: async () => { calls.push('cached'); return { confirmedAt: app.load().confirmedAt }; },
    addListener: (name, f) => { if (name === 'purchasesUpdated') listeners.push(f); },
  };
}

// A computer: nothing is sold here.
const absent = () => ({
  testConfig: () => ({}),
  connect: async () => ({ available: false }),
  product: async () => ({ available: false }),
  purchases: async () => ({ available: false, ok: false, purchases: [] }),
  buy: async () => ({ code: 'unavailable' }),
  acknowledge: async () => ({ ok: false }),
  cached: async () => ({ confirmedAt: 0 }),
  addListener: () => {},
});

export const Billing = isNative ? window.Capacitor.Plugins.SpendBilling : isTest ? fakePlugin() : absent();
