// Buying Pro with Google Play Billing: what the app is allowed to believe about a purchase,
// and the flow connect -> product -> price -> purchase -> acknowledge -> entitlement.
//
// Nothing here is read from the stored state or a backup to decide that something was bought.
// Every failure ends with everything unlocked and nothing charged.

import { Billing } from './native/billing.js';
import { isNative } from './native/fake.js';
import { onBoot, onChanged } from './hooks.js';

/** The switch. While false everything is unlocked and nothing can be bought. See store/billing-setup.md. */
export const BILLING_ENFORCED = false;
/**
 * What happens to people who used the app before Pro was sold. The switch above does nothing
 * until this is 'keep' (they keep Pro on that installation) or 'pay' (they buy it like others).
 */
export const EARLY_USERS = 'undecided';

export const PRODUCT_ID = 'spendvice_pro';
export const SUBSCRIPTION_ID = 'spendvice_pro_yearly';
export const SUBSCRIPTION_ENABLED = false;

/** How long a purchase Play confirmed on this phone counts while Play cannot be asked. */
export const GRACE_MS = 14 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 15000;
const REFRESH_MS = 60000;
// A little slack for a clock that was corrected backwards.
const SKEW_MS = 10 * 60 * 1000;

export const isEnforced = ({ enforced, earlyUsers }) => enforced === true && (earlyUsers === 'keep' || earlyUsers === 'pay');

export const withinGrace = (confirmedAt, now) => Number.isFinite(confirmedAt) && confirmedAt > 0
  && confirmedAt <= now + SKEW_MS && now - confirmedAt <= GRACE_MS;

export const newSession = () => ({
  // 'idle' | 'connecting' | 'ready' | 'unavailable'
  phase: 'idle',
  // { id, price } once Play has reported the product.
  product: null,
  // null until Play has answered which purchases there are.
  owned: null,
  confirmedAt: 0,
  // null | 'buying' | 'pending' | 'done' | 'cancelled' | 'error' | 'revoked' | 'restored' | 'nothing'
  flow: null,
});

/**
 * 'early': everything is unlocked. 'owned': bought. 'free': Play sells Pro here and says it
 * was not bought. Only an answer from Play can lock anything.
 */
export function entitlement(session, { enforced, now }) {
  if (!enforced) return 'early';
  if (session.owned === true) return 'owned';
  if (session.owned === false) return session.product ? 'free' : 'early';
  return withinGrace(session.confirmedAt, now) ? 'owned' : 'early';
}

const safeCall = async (run, timeout) => {
  let timer;
  try {
    const late = new Promise((resolve) => { timer = setTimeout(resolve, timeout, null); });
    return (await Promise.race([run(), late])) ?? {};
  } catch (error) {
    // Not console.error: a phone without Play is an ordinary situation.
    console.info('billing unavailable', error?.message ?? error);
    return {};
  } finally {
    clearTimeout(timer);
  }
};

export function createBilling({ plugin, config, now = Date.now, timeout = TIMEOUT_MS, subscription = SUBSCRIPTION_ENABLED }) {
  let session = newSession();
  let loading = null;
  let listening = false;
  let busy = false;
  let queriedAt = 0;
  let triedAt = -Infinity;
  const listeners = [];
  const subscriptionId = subscription ? SUBSCRIPTION_ID : null;
  const ids = [PRODUCT_ID, ...(subscriptionId ? [subscriptionId] : [])];

  const settings = () => {
    try {
      return config();
    } catch {
      return { enforced: false };
    }
  };
  const enforced = () => isEnforced(settings());
  const status = () => entitlement(session, { enforced: enforced(), now: now() });

  const set = (patch) => {
    session = { ...session, ...patch };
    for (const listener of listeners) listener(session);
  };
  const call = (name, options) => safeCall(() => plugin[name](options), timeout);

  const mine = (purchases) => (Array.isArray(purchases) ? purchases : [])
    .filter((p) => Array.isArray(p?.products) && p.products.some((id) => ids.includes(id)));

  /** Play says this was bought. Unacknowledged purchases are refunded by Play after three days. */
  async function own(purchase) {
    set({ owned: true, confirmedAt: now(), flow: ['buying', 'pending'].includes(session.flow) ? 'done' : session.flow });
    // A failure is retried by the next query.
    if (!purchase.acknowledged) await call('acknowledge', { token: purchase.token });
  }

  async function query() {
    const reply = await call('purchases', { id: PRODUCT_ID, subscriptionId });
    if (reply.ok !== true) return false;
    queriedAt = now();
    const found = mine(reply.purchases);
    const bought = found.find((p) => p.state === 'purchased');
    if (bought) {
      await own(bought);
      return true;
    }
    const pending = found.some((p) => p.state === 'pending');
    const revoked = session.owned === true || session.confirmedAt > 0;
    let { flow } = session;
    if (pending) flow = 'pending';
    else if (revoked) flow = 'revoked';
    else if (flow === 'pending' || flow === 'buying') flow = null;
    set({ owned: false, confirmedAt: 0, flow });
    return true;
  }

  async function onUpdate(event) {
    if (event?.code === 'ok') {
      const found = mine(event.purchases);
      const bought = found.find((p) => p.state === 'purchased');
      if (bought) await own(bought);
      else if (found.some((p) => p.state === 'pending')) set({ flow: 'pending' });
    } else if (event?.code === 'cancelled') set({ flow: 'cancelled' });
    else if (event?.code === 'owned') await query();
    else set({ flow: 'error' });
  }

  async function connect() {
    // Set before anything is announced: a redraw that asks again must see it.
    triedAt = now();
    set({ phase: 'connecting' });
    const cached = await call('cached');
    if (session.owned === null) set({ confirmedAt: Number(cached.confirmedAt) || 0 });
    if ((await call('connect')).available !== true) {
      set({ phase: 'unavailable' });
      return;
    }
    if (!listening) {
      listening = true;
      await safeCall(async () => { await plugin.addListener('purchasesUpdated', (event) => { onUpdate(event); }); }, timeout);
    }
    const reply = await call('product', { id: subscriptionId ?? PRODUCT_ID, subscription: !!subscriptionId });
    const product = reply.found === true && typeof reply.price === 'string' && reply.price
      ? { id: subscriptionId ?? PRODUCT_ID, price: reply.price } : null;
    set({ product });
    const answered = await query();
    set({ phase: product || answered ? 'ready' : 'unavailable' });
  }

  /** Connects and asks Play for the price and the purchases. Calls in between share one run. */
  function load() {
    loading ??= connect().finally(() => { loading = null; });
    return loading;
  }

  return {
    session: () => session,
    subscribe: (listener) => { listeners.push(listener); },
    enforced,
    earlyUsers: () => settings().earlyUsers,
    status,
    load,

    /** Asks again, for a refund or a slow payment that has happened meanwhile. */
    async refresh({ force = false } = {}) {
      if (!force && now() - Math.max(queriedAt, triedAt) < REFRESH_MS) return;
      // Without a price nothing can be sold yet, so with the switch on the product is asked for again.
      if (session.phase === 'ready' && (session.product || !enforced())) await query();
      else await load();
    },

    async buy() {
      // Never without the switch, even if a button were reached some other way.
      if (!enforced() || busy || !session.product || session.owned !== false || session.flow === 'pending') return;
      busy = true;
      set({ flow: 'buying' });
      const reply = await call('buy', { id: session.product.id });
      busy = false;
      if (reply.code === 'owned') {
        await query();
        if (session.owned) set({ flow: 'restored' });
      } else if (reply.code === 'cancelled') set({ flow: 'cancelled' });
      else if (reply.code !== 'ok') set({ flow: 'error' });
    },

    async restore() {
      if (busy) return;
      busy = true;
      set({ flow: null });
      let answered = false;
      const before = queriedAt;
      if (session.phase === 'ready') answered = await query();
      else {
        await load();
        answered = queriedAt !== before || session.owned !== null;
      }
      busy = false;
      if (!answered) set({ flow: 'error' });
      else if (session.owned) set({ flow: 'restored' });
      else if (session.flow === null) set({ flow: 'nothing' });
    },
  };
}

const defaults = { enforced: BILLING_ENFORCED, earlyUsers: EARLY_USERS };
export const billing = createBilling({
  plugin: Billing,
  // The browser stand-in can simulate the switch; the phone only knows the constants.
  config: () => (isNative ? defaults : { ...defaults, ...Billing.testConfig() }),
});

/** Someone who had the app before Pro was sold, on an installation that remembers it. */
const keptEarly = (state) => typeof state.billing?.earlySince === 'string';

/** 'early', 'kept', 'owned' or 'free' for this state and what Play has said. */
export function proSource(state, service = billing) {
  const status = service.status();
  return status === 'free' && service.earlyUsers() === 'keep' && keptEarly(state) ? 'kept' : status;
}

export function isPro(state, service = billing) {
  // Without the switch this is what 2.0 did.
  if (!service.enforced()) return state.settings.pro === true;
  return proSource(state, service) !== 'free';
}

// ---------- In the app ----------

let app = null;
let unlocked = null;

/** Redraws when Play has said something new, and recomputes what depends on Pro. */
function attach(ctx) {
  if (app) return;
  app = ctx;
  unlocked = isPro(ctx.state);
  billing.subscribe(() => {
    const now = isPro(app.state);
    if (now !== unlocked) {
      unlocked = now;
      // Never awaited: this may run inside a sync.
      app.changed();
    } else if (app.route() === 'pro') app.render();
  });
}

/** Called by the Pro page. Play is not contacted before this unless the switch is on. */
export function openStore(ctx) {
  attach(ctx);
  const { phase } = billing.session();
  if (phase === 'idle') billing.load();
  // Tried again later, but not on every redraw of the page.
  else if (phase === 'unavailable') billing.refresh();
}

onBoot.push(async (ctx) => {
  attach(ctx);
  if (billing.enforced()) {
    await billing.load();
    return;
  }
  // Noted while everything is free, in case early users are later allowed to keep Pro.
  // A restored backup never brings this along (see keepPhoneSettings).
  if (!ctx.state.billing.earlySince) {
    ctx.state.billing.earlySince = new Date().toISOString();
    await ctx.save();
  }
});

onChanged.push(async () => {
  // Not awaited: the sync queue must not wait for Play.
  if (billing.enforced()) billing.refresh();
});
