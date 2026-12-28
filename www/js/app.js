// Boot, router, rendering and the sync with the notification listener.

import { h, toast } from './ui.js';
import { loadState, saveState, defaultState } from './store.js';
import { Spend } from './native.js';
import { ensureRates } from './rates.js';
import { ingest, retryPending } from './ingest.js';
import { budgetForNative } from './totals.js';
import { isoDate } from './dates.js';
import { setup } from './views/setup.js';
import { home } from './views/home.js';
import { purchases } from './views/purchases.js';
import { trips } from './views/trips.js';
import { categories } from './views/categories.js';
import { settings } from './views/settings.js';

export const APP_VERSION = '1.1.1';

const VIEWS = { home, purchases, trips, categories, settings };
const main = document.getElementById('main');

let queue = Promise.resolve();

const ctx = {
  state: defaultState(),
  version: APP_VERSION,
  status: { access: false, alerts: false },
  watched: [],
  filter: { month: '', trip: '', category: '' },
  categoryMonth: '',
  setupStep: 1,
  route: () => (VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'home'),
  save: () => saveState(ctx.state).catch(() => toast('Kunne ikke gemme. Er der plads på telefonen?')),
  render: () => render(),
  go(route) {
    if (location.hash === `#${route}`) render();
    else location.hash = route;
  },
  applyTheme() {
    const { theme } = ctx.state.settings;
    if (theme === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  },
  /** Call after every change to purchases, trips or budgets. */
  async changed() {
    await ctx.save();
    await ctx.render();
    await ctx.sync();
  },
  /** Collects new purchases, fetches missing rates and updates the listener's budget. One run at a time. */
  sync() {
    queue = queue.then(sync).catch((error) => console.error(error));
    return queue;
  },
};

async function pushBudget() {
  await Spend.setBudget({ budget: budgetForNative(ctx.state) });
}

async function refreshStatus() {
  const status = await Spend.status();
  const { packages } = await Spend.getWatched();
  const changed = status.access !== ctx.status.access || status.alerts !== ctx.status.alerts
    || packages.length !== ctx.watched.length;
  ctx.status = status;
  ctx.watched = packages;
  return changed;
}

async function sync() {
  let dirty = await refreshStatus();
  const { items } = await Spend.drain();
  if (items.length) {
    // The native inbox is empty now, so save before waiting for the network.
    ingest(ctx.state, items);
    await ctx.save();
    dirty = true;
  }
  const waiting = ctx.state.purchases.filter((p) => p.pending).map((p) => isoDate(p.at));
  const fetched = await ensureRates(ctx.state.rates, [isoDate(), ...waiting]);
  const converted = retryPending(ctx.state);
  if (fetched || converted) await ctx.save();
  await pushBudget();
  if (dirty || converted) await render();
}

let renderCount = 0;
let shownRoute = null;

async function render() {
  const turn = ++renderCount;
  const first = !ctx.state.settings.watchedSetupDone;
  const route = first ? 'setup' : ctx.route();
  const scroll = window.scrollY;
  const focus = document.activeElement?.getAttribute?.('aria-label');

  let view;
  try {
    view = await (first ? setup(ctx) : VIEWS[route](ctx));
  } catch (error) {
    console.error(error);
    view = h('section', { class: 'card' }, h('h2', {}, 'Noget gik galt'), h('p', {}, 'Luk appen og åbn den igen. Dine data er gemt.'));
  }
  if (turn !== renderCount) return;

  document.body.dataset.route = route;
  main.replaceChildren(view);
  for (const link of document.querySelectorAll('.tabs a')) {
    if (link.hash === `#${route}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (route === shownRoute) {
    window.scrollTo(0, scroll);
    if (focus) main.querySelector(`[aria-label="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  } else {
    window.scrollTo(0, 0);
    shownRoute = route;
  }
}

async function boot() {
  try {
    ctx.state = await loadState();
    await refreshStatus();
  } catch (error) {
    console.error(error);
    main.replaceChildren(h('p', { class: 'empty' }, 'Appen kunne ikke åbne sit lager. Genstart appen.'));
    return;
  }
  ctx.applyTheme();
  // Ask the system not to evict the purchase log under storage pressure.
  navigator.storage?.persist?.().catch(() => {});
  window.addEventListener('hashchange', () => {
    // The Android back button must not leave a dialog hanging over another screen.
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    render();
  });
  Spend.addListener('purchase', () => ctx.sync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') ctx.sync();
  });
  window.addEventListener('online', () => ctx.sync());
  await render();
  ctx.sync();
}

boot();
