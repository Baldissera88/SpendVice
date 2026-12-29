// Boot, router, rendering and the sync with the notification listener.

import { h, toast } from './ui.js';
import { loadState, saveState, defaultState } from './store.js';
import { Spend } from './native.js';
import { ensureRates } from './rates.js';
import { collect, retryPending, applyRates } from './ingest.js';
import { budgetForNative } from './totals.js';
import { isoDate } from './dates.js';
import { t, setLocale, locale, fmtMoney } from './i18n/index.js';
import { applySubscriptions } from './subscriptions.js';
import { hasUnseenWeek } from './insights.js';
import { setup, needsConsent } from './views/setup.js';
import { home } from './views/home.js';
import { purchases } from './views/purchases.js';
import { trips } from './views/trips.js';
import { insights } from './views/insights.js';
import { settings } from './views/settings.js';
import { subscriptions } from './views/subscriptions.js';
import { split } from './views/split.js';
import { pro } from './views/pro.js';
import { editPurchase } from './views/edit.js';
import { cashView } from './views/cash.js';
import { goalsView } from './views/goals.js';
import { yearView } from './views/year.js';
import { onBoot, onSync, onChanged, runHooks } from './hooks.js';
// The feature modules register their hooks when they are imported.
import './rules.js';
import './import.js';
import './backup-auto.js';
import './refunds.js';
import './receipts.js';
import './billing.js';
import { convertCash, cashRateDates, priceCash } from './cash.js';
import './reminders.js';
import './goals.js';
import './year.js';
import { openQuickAdd } from './quickadd.js';

export const APP_VERSION = '2.2.0';

const VIEWS = {
  home, purchases, trips, insights, settings, subscriptions, split, pro,
  cash: cashView, goals: goalsView, year: yearView,
  // '#add' is Home with the sheet of a new purchase on top (openLinked).
  add: home,
};
// The tab that stays lit on a page that is not a tab itself.
const TAB_OF = { subscriptions: 'insights', split: 'trips', cash: 'home', goals: 'insights', year: 'insights', add: 'home' };
const main = document.getElementById('main');

let queue = Promise.resolve();

/** 'split/abc' is the route 'split' with the parameter 'abc'. */
function parseHash() {
  const [name, ...rest] = location.hash.slice(1).split('/');
  let param = rest.join('/');
  try {
    param = decodeURIComponent(param);
  } catch {
    param = '';
  }
  return { name: Object.hasOwn(VIEWS, name) ? name : 'home', param };
}

const ctx = {
  state: defaultState(),
  version: APP_VERSION,
  status: { access: false, alerts: false },
  watched: [],
  filter: { month: '', trip: '', category: '' },
  categoryMonth: '',
  setupStep: 1,
  route: () => parseHash().name,
  param: () => parseHash().param,
  /** The home currency code. */
  home: () => ctx.state.settings.home,
  /** An amount in the home currency, or in `currency`, formatted for the locale. */
  money: (amount, currency = ctx.state.settings.home) => fmtMoney(amount, currency),
  save: () => saveState(ctx.state).catch(() => toast(t('error.save'))),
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
  /** Call after every change to purchases, trips, budgets or settings the listener uses. */
  async changed() {
    priceCash(ctx.state);
    applySubscriptions(ctx.state);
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
  await Spend.setHome({ currency: ctx.home() });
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
  // Saved before waiting for the network. ctx.save would hide a failure.
  const { count, error } = await collect(ctx.state, Spend, () => {
    applySubscriptions(ctx.state);
    return saveState(ctx.state);
  });
  if (error) {
    console.error(error);
    toast(t('error.save'));
  }
  if (count) dirty = true;
  if (await runHooks(onSync, ctx)) {
    applySubscriptions(ctx.state);
    await ctx.save();
    dirty = true;
  }
  const { state } = ctx;
  // Pending purchases need a rate; the bank's amounts are compared with the reference rate.
  const waiting = state.purchases.filter((p) => p.pending || p.homeSource === 'bank').map((p) => isoDate(p.at));
  const fetched = await ensureRates(state.rates, ctx.home(), [isoDate(), ...waiting, ...cashRateDates(state)]);
  const converted = retryPending(ctx.state) + applyRates(ctx.state) + convertCash(ctx.state) + priceCash(ctx.state);
  // Also covers an imported backup and a new day.
  const marked = applySubscriptions(ctx.state);
  if (fetched || converted || marked) await ctx.save();
  await pushBudget();
  if (dirty || converted || marked) await render();
  await runHooks(onChanged, ctx);
}

/** The texts that are part of index.html, and the dot on the Insights tab. */
function renderShell(tab) {
  document.documentElement.lang = locale();
  for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  for (const node of document.querySelectorAll('[data-i18n-label]')) node.setAttribute('aria-label', t(node.dataset.i18nLabel));
  for (const link of document.querySelectorAll('.tabs a')) {
    if (link.hash === `#${tab}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    link.toggleAttribute('data-dot', link.hash === '#insights' && hasUnseenWeek(ctx.state, isoDate()));
  }
}

let renderCount = 0;
let shownRoute = null;

async function render() {
  const turn = ++renderCount;
  // People who installed before the consent step existed are asked once too.
  const first = !ctx.state.settings.watchedSetupDone || needsConsent(ctx.state, ctx.watched);
  const route = first ? 'setup' : ctx.route();
  const page = first ? route : `${route}/${ctx.param()}`;
  const scroll = window.scrollY;
  const focus = document.activeElement?.getAttribute?.('aria-label');

  let view;
  try {
    view = await (first ? setup(ctx) : VIEWS[route](ctx));
  } catch (error) {
    console.error(error);
    view = h('section', { class: 'card' }, h('h2', {}, t('error.viewTitle')), h('p', {}, t('error.viewText')));
  }
  if (turn !== renderCount) return;

  document.body.dataset.route = route;
  main.replaceChildren(view);
  renderShell(TAB_OF[route] ?? route);
  if (page === shownRoute) {
    window.scrollTo(0, scroll);
    if (focus) main.querySelector(`[aria-label="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  } else {
    window.scrollTo(0, 0);
    shownRoute = page;
  }
}

/**
 * '#purchases/<id>' opens the edit sheet of that purchase, once. The id is the purchase's own
 * or that of a notification it came from (item.id in the listener's inbox).
 * '#add' and '#add/cash' open a new purchase, once; the address becomes '#home'.
 */
async function openLinked() {
  const id = ctx.param();
  if (document.body.dataset.route === 'add' && ctx.route() === 'add') {
    history.replaceState(null, '', '#home');
    shownRoute = 'home/';
    document.body.dataset.route = 'home';
    openQuickAdd(ctx, { cash: id === 'cash' });
    return;
  }
  // Nothing is linked to while the first run is showing.
  if (document.body.dataset.route !== 'purchases' || ctx.route() !== 'purchases' || !id) return;
  history.replaceState(null, '', '#purchases');
  shownRoute = 'purchases/';
  const find = () => ctx.state.purchases.find((p) => p.id === id || p.mergedFrom.includes(id));
  // After a start from a notification the purchase may still be in the listener's inbox.
  if (!find()) await ctx.sync();
  const purchase = find();
  if (purchase && ctx.route() === 'purchases') editPurchase(ctx, purchase);
}

async function boot() {
  setLocale();
  try {
    ctx.state = await loadState();
    setLocale(ctx.state.settings.language);
    // Data from before subscriptions existed gets the category at once.
    if (applySubscriptions(ctx.state)) await ctx.save();
    await refreshStatus();
    // Before anything else: the listener reads amounts in the home currency.
    await Spend.setHome({ currency: ctx.home() });
  } catch (error) {
    console.error(error);
    main.replaceChildren(h('p', { class: 'empty' }, t('error.storage')));
    return;
  }
  ctx.applyTheme();
  // Ask the system not to evict the purchase log under storage pressure.
  navigator.storage?.persist?.().catch(() => {});
  window.addEventListener('hashchange', () => {
    // The Android back button must not leave a dialog hanging over another screen.
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    render().then(openLinked);
  });
  Spend.addListener('purchase', () => ctx.sync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') ctx.sync();
  });
  window.addEventListener('online', () => ctx.sync());
  window.addEventListener('languagechange', () => {
    setLocale(ctx.state.settings.language);
    render();
    ctx.sync();
  });
  await render();
  // Not awaited: a slow hook must not hold back the first sync.
  for (const hook of onBoot) runHooks([hook], ctx);
  ctx.sync();
  openLinked();
}

boot();
