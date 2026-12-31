// Boot, router, rendering and the sync with the notification listener.

// First: it takes a web sign-in's answer out of the address before anything reads it.
import './native/sync.js';
import { h, toast } from './ui.js';
import { loadState, saveState, defaultState } from './store.js';
import { Spend } from './native.js';
import { ensureRates } from './rates.js';
import { collect, retryPending, applyRates } from './ingest.js';
import { budgetForNative } from './totals.js';
import { isoDate, forgetDates } from './dates.js';
import { t, setLocale, locale, fmtMoney, useWebTexts, onLanguage } from './i18n/index.js';
import { isWeb, webRoute, holdTab, takeTab, registerWorker } from './platform.js';
import { installKeys } from './keys.js';
import { applySubscriptions } from './subscriptions.js';
import { hasUnseenWeek } from './insights.js';
import { bump, remember } from './perf.js';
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
import './lock.js';
import './back.js';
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
import './sync/index.js';
import { openQuickAdd, parseLink } from './quickadd.js';

export const APP_VERSION = '2.5.0';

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
  // What follows a '?' belongs to a link that opens a new purchase (quickadd.js).
  const [path, ...query] = location.hash.slice(1).split('?');
  const [name, ...rest] = path.split('/');
  let param = rest.join('/');
  try {
    param = decodeURIComponent(param);
  } catch {
    param = '';
  }
  return { name: Object.hasOwn(VIEWS, name) ? name : 'home', param, query: query.join('?') };
}

const ctx = {
  state: defaultState(),
  version: APP_VERSION,
  status: { access: false, alerts: false },
  watched: [],
  filter: { month: '', trip: '', category: '' },
  categoryMonth: '',
  setupStep: 1,
  /** True while the state may be about to be replaced or deleted (views/backup.js, views/settings.js). */
  replacing: false,
  route: () => parseHash().name,
  param: () => parseHash().param,
  /** The home currency code. */
  home: () => ctx.state.settings.home,
  /** An amount in the home currency, or in `currency`, formatted for the locale. */
  money: (amount, currency = ctx.state.settings.home) => fmtMoney(amount, currency),
  // Saving counts the data version up (store.js).
  save: (options) => saveState(ctx.state, options).catch(() => toast(t('error.save'))),
  render: (unasked) => render(unasked),
  /** The control of Settings to go to, set by a link on Home. */
  jump: '',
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
    // Before anything is worked out from what was just changed (perf.js).
    bump();
    settle(ctx.state);
    // The write is under way when save returns; the screen does not wait for it to reach the disk.
    const saved = ctx.save({ counted: true });
    await ctx.render();
    await saved;
    await ctx.sync();
  },
  /** Collects new purchases, fetches missing rates and updates the listener's budget. One run at a time. */
  sync() {
    queue = queue.then(sync).catch((error) => console.error(error));
    return queue;
  },
};

/**
 * Cash prices and subscription categories after a change, with the data version already counted up.
 * It is counted up again only when one of them changed something: otherwise the subscriptions just
 * found are still right, and the screen does not look for them a second time.
 */
function settle(state) {
  if (priceCash(state)) bump();
  if (applySubscriptions(state)) bump();
}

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

let zone = '';

/** Days are remembered by the time they were worked out from, which holds for one time zone. */
function checkTimeZone() {
  const now = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const changed = !!zone && now !== zone;
  if (changed) {
    forgetDates();
    bump();
  }
  zone = now;
  return changed;
}

async function sync() {
  // In another time zone "today" is another day: the page is drawn again.
  const moved = checkTimeZone();
  let dirty = await refreshStatus() || moved;
  // Saved before waiting for the network. ctx.save would hide a failure. While the state is being
  // replaced nothing is acknowledged: it would go into the old one, and comes again into the new.
  const held = ctx.state;
  const replaced = new Error('replaced');
  // While a question about replacing or deleting the data is open nothing is even taken from the inbox.
  const { count, error } = ctx.replacing ? { count: 0 } : await collect(held, Spend, () => {
    if (ctx.replacing || ctx.state !== held) return Promise.reject(replaced);
    bump();
    if (applySubscriptions(ctx.state)) bump();
    return saveState(ctx.state, { counted: true });
  });
  if (error && error !== replaced) {
    console.error(error);
    toast(t('error.save'));
  }
  if (count) dirty = true;
  // Corrections from the widget wait too: they are acknowledged as they are taken.
  if (!ctx.replacing && await runHooks(onSync, ctx)) {
    bump();
    if (applySubscriptions(ctx.state)) bump();
    await ctx.save({ counted: true });
    dirty = true;
  }
  const { state } = ctx;
  // Pending purchases need a rate; the bank's amounts are compared with the reference rate.
  const waiting = state.purchases.filter((p) => p.pending || p.homeSource === 'bank').map((p) => isoDate(p.at));
  const fetched = await ensureRates(state.rates, ctx.home(), [isoDate(), ...waiting, ...cashRateDates(state)]);
  const converted = retryPending(ctx.state) + applyRates(ctx.state) + convertCash(ctx.state) + priceCash(ctx.state);
  // Also covers an imported backup and a new day.
  if (fetched || converted) bump();
  const marked = applySubscriptions(ctx.state);
  if (fetched || converted || marked) await ctx.save();
  await pushBudget();
  // Fetched rates alone change what is shown too: the currency fee on Insights.
  if (dirty || fetched || converted || marked) await render(true);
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
    const dot = link.hash === '#insights' && hasUnseenWeek(ctx.state, isoDate());
    link.toggleAttribute('data-dot', dot);
    // The dot says it in colour only.
    if (dot) link.setAttribute('aria-label', `${t('nav.insights')}, ${t('ux.newInsight')}`);
    else link.removeAttribute('aria-label');
  }
}

// ---------- Focus ----------

/** The elements in the page that answer to a key of focusKey. */
const matching = ({ selector, text }) => [...main.querySelectorAll(selector)].filter((n) => text === null || n.textContent === text);

/** How to find a control again in a newly drawn page, or null if it is not in the page. */
function focusKey(node) {
  if (!node || !main.contains(node) || node === main) return null;
  const tag = node.localName;
  const attr = (name) => `${tag}[${name}="${CSS.escape(node.getAttribute(name))}"]`;
  let selector = tag;
  if (node.id) selector = `#${CSS.escape(node.id)}`;
  else if (node.dataset.key) selector = attr('data-key');
  else if (node.getAttribute('name')) {
    selector = attr('name');
    if (node.type === 'radio' || node.type === 'checkbox') selector += `[value="${CSS.escape(node.value)}"]`;
  } else if (node.getAttribute('aria-label')) selector = attr('aria-label');
  // Without any of those it is known by what it says.
  const key = { selector, text: selector === tag ? node.textContent : null };
  return { ...key, index: matching(key).indexOf(node) };
}

function focusHeading() {
  const title = main.querySelector('h1');
  if (!title) return;
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
}

/** Text half typed in the focused field, which a redraw nobody asked for must not lose. */
const typedIn = (node) => (node?.matches?.('input[type=text], input[type=search], textarea')
  ? { value: node.value, from: node.selectionStart, to: node.selectionEnd } : null);

// Fields that are typed into and saved by a button, or not at all.
const TEXTS = ['text', 'search', 'number', 'date', 'datetime-local', 'month', 'time', 'email', 'tel', 'url']
  .map((type) => `input[type=${type}]`).concat('input:not([type])', 'textarea').join(', ');
/** What each field of the page held when it was drawn. */
const drawn = new WeakMap();

/** How a field is found in the next drawing of the page, or null. */
function fieldKey(node) {
  const attr = node.id ? 'id' : ['data-key', 'name'].find((a) => node.getAttribute(a));
  if (!attr) return null;
  const selector = `${node.localName}[${attr}="${CSS.escape(node.getAttribute(attr))}"]`;
  return { selector, index: [...main.querySelectorAll(selector)].indexOf(node) };
}

/** The fields somebody has written in and not saved. */
const unsaved = () => [...main.querySelectorAll(TEXTS)]
  .filter((node) => drawn.has(node) && node.value !== drawn.get(node))
  .map((node) => ({ key: fieldKey(node), was: drawn.get(node), value: node.value }))
  .filter(({ key }) => key);

/** Puts the writing back, unless what is stored under the field has changed meanwhile. */
function keepWriting(fields) {
  for (const { key, was, value } of fields) {
    const node = main.querySelectorAll(key.selector)[key.index];
    if (!node || drawn.get(node) !== was || node.value === value) continue;
    node.value = value;
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function restoreFocus(key, typed) {
  const node = matching(key)[key.index];
  if (node && node.localName !== 'h1') node.focus({ preventScroll: true });
  if (!node || document.activeElement !== node) {
    focusHeading();
    return;
  }
  if (!typed) return;
  if (node.value !== typed.value) {
    node.value = typed.value;
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }
  node.setSelectionRange(typed.from, typed.to);
}

/** A link on Home can ask for one control of Settings: it is scrolled to and focused. */
function jump(page) {
  if (!ctx.jump || page !== 'settings/') return;
  const node = main.querySelector(`[data-key="${ctx.jump}"]`);
  ctx.jump = '';
  if (!node) return;
  (node.closest('.card') ?? node).scrollIntoView();
  node.focus({ preventScroll: true });
}

let renderCount = 0;
let shownRoute = null;

/** `unasked`: the redraw comes from a sync, not from something the user did. */
async function render(unasked = false) {
  const turn = ++renderCount;
  // A phone's page asked for on a computer (an old link, a bookmark).
  const elsewhere = isWeb() && webRoute(location.hash);
  if (elsewhere) history.replaceState(null, '', `#${elsewhere}`);
  // People who installed before the consent step existed are asked once too.
  const first = !ctx.state.settings.watchedSetupDone || needsConsent(ctx.state, ctx.watched);
  const route = first ? 'setup' : ctx.route();
  // A link to a new purchase that arrives during the first run is followed when that is done.
  if (first && ctx.route() === 'add') ctx.waiting = location.hash;
  else if (!first && ctx.waiting) {
    const link = ctx.waiting;
    ctx.waiting = '';
    setTimeout(() => { location.hash = link; });
  }
  // Each step of the first run is a page of its own.
  const page = first ? `${route}/${ctx.param()}/${ctx.setupStep}` : `${route}/${ctx.param()}`;

  let view;
  try {
    view = await (first ? setup(ctx) : VIEWS[route](ctx));
  } catch (error) {
    console.error(error);
    view = h('section', { class: 'card' }, h('h2', {}, t('error.viewTitle')), h('p', {}, t('error.viewText')));
  }
  if (turn !== renderCount) return;

  // Read here, not before the view was made: the user may have moved on meanwhile.
  const scroll = window.scrollY;
  const held = focusKey(document.activeElement);
  const typed = unasked && held ? typedIn(document.activeElement) : null;
  const writing = unasked && page === shownRoute ? unsaved() : [];

  document.body.dataset.route = route;
  main.replaceChildren(view);
  for (const node of main.querySelectorAll(TEXTS)) drawn.set(node, node.value);
  keepWriting(writing);
  renderShell(TAB_OF[route] ?? route);
  // A sheet or the lock cover has the focus, and keeps it.
  const covered = !!document.querySelector('dialog[open]');
  if (page === shownRoute) {
    window.scrollTo(0, scroll);
    if (held && !covered) restoreFocus(held, typed);
  } else {
    window.scrollTo(0, 0);
    // Not when the app has only just been opened.
    if (shownRoute !== null && !covered) focusHeading();
    shownRoute = page;
  }
  if (!covered) jump(page);
}

/**
 * '#purchases/<id>' opens the edit sheet of that purchase, once. The id is the purchase's own
 * or that of a notification it came from (item.id in the listener's inbox).
 * '#add' and '#add/cash' open a new purchase, once; the address becomes '#home'.
 */
async function openLinked() {
  const id = ctx.param();
  if (document.body.dataset.route === 'add' && ctx.route() === 'add') {
    const { query } = parseHash();
    // Before anything is saved: a reload must not add it again.
    history.replaceState(null, '', '#home');
    shownRoute = 'home/';
    document.body.dataset.route = 'home';
    openQuickAdd(ctx, { cash: id === 'cash', link: query ? parseLink(query, ctx.home()) : null });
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

/** Resolves once what has been drawn is on the screen; a hidden page draws nothing and is not waited for. */
const painted = () => new Promise((resolve) => {
  requestAnimationFrame(() => setTimeout(resolve));
  setTimeout(resolve, 100);
});

/** What only the web edition has to set up before its first screen. False: this tab stays aside. */
async function startWeb() {
  useWebTexts(true);
  // css/desktop.css only counts here, not on a tablet running the app.
  document.documentElement.dataset.web = '';
  document.querySelector('link[rel=icon]').href = 'icons/icon-192.png';
  // The rail comes first for the Tab key too.
  document.querySelector('header.top').after(document.querySelector('.tabs'));
  if (await holdTab()) return true;
  // A link to a new purchase that lands in a set-aside tab brings the app here.
  window.addEventListener('hashchange', () => { if (location.hash.startsWith('#add')) takeTab(); });
  await setLocale();
  document.body.dataset.route = 'setup';
  main.replaceChildren(h('section', { class: 'card' },
    h('h1', {}, t('web.otherTab.title')),
    h('p', {}, t('web.otherTab.text')),
    h('button', { type: 'button', class: 'btn primary big', onclick: takeTab }, t('web.otherTab.button'))));
  return false;
}

async function boot() {
  if (isWeb() && !(await startWeb())) return;
  // The same things are asked for again and again while the data stands still.
  remember();
  try {
    // Only the language that is going to be shown is loaded.
    ctx.state = await loadState(setLocale);
    await setLocale(ctx.state.settings.language);
    await refreshStatus();
    // Before anything else: the listener reads amounts in the home currency.
    await Spend.setHome({ currency: ctx.home() });
  } catch (error) {
    console.error(error);
    await setLocale();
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
  window.addEventListener('languagechange', async () => {
    await setLocale(ctx.state.settings.language);
    render();
    ctx.sync();
  });
  await render();
  // For a change of language that nobody here waited for: texts, and those the phone keeps.
  onLanguage(() => {
    render(true);
    ctx.sync();
  });
  // Not awaited: a slow hook must not hold back the first sync.
  for (const hook of onBoot) runHooks([hook], ctx);
  // The first screen is shown before the history is gone through.
  await painted();
  // Data from before subscriptions existed gets the category at once, without waiting for rates.
  if (applySubscriptions(ctx.state)) {
    await ctx.save();
    await render();
  }
  ctx.sync();
  openLinked();
  if (isWeb()) {
    installKeys(ctx);
    registerWorker(() => toast(t('web.updated')));
  }
}

boot();
