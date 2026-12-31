// Receipt notifications and the home-screen widget: what the phone is told, the categories chosen
// on a receipt, and the way from a tapped receipt to its purchase.

import { Widget } from './native/widget.js';
import { onBoot, onSync, onChanged } from './hooks.js';
import { CATEGORIES, categoryName, merchantKey } from './categories.js';
import { sum, onDay, inMonth, inTrip, activeTrips } from './totals.js';
import { tripStats, addDays } from './travel.js';
import { can } from './pro.js';
import { saveState } from './store.js';
import { hasUnsavedInput } from './ui.js';
import { isoDate, monthOf } from './dates.js';
import { t, locale, fmtMoney } from './i18n/index.js';

const BUTTONS = 3;
const USUAL = ['groceries', 'dining', 'transport'];
// The phone is told about trips this far ahead, for when the app stays closed.
const AHEAD_DAYS = 31;
// A choice for a purchase that cannot be found is given up after this long.
const KEEP_MS = 24 * 60 * 60 * 1000;
const PURCHASE_ID = /^[A-Za-z0-9._:-]{1,100}$/;

/** The categories used most, for the buttons on a receipt. */
export function topCategories(state, count = BUTTONS) {
  const uses = new Map();
  for (const p of state.purchases) {
    if (p.category !== 'other' && p.kind !== 'refund') uses.set(p.category, (uses.get(p.category) || 0) + 1);
  }
  const most = [...uses].sort((a, b) => b[1] - a[1] || CATEGORIES.indexOf(a[0]) - CATEGORIES.indexOf(b[0])).map(([id]) => id);
  return [...new Set([...most, ...USUAL])].slice(0, count);
}

/** Everything the phone needs for receipts and the widget while the web app is not running. */
export function widgetData(state, now = new Date()) {
  const { home } = state.settings;
  const day = isoDate(now);
  const month = monthOf(now);
  const pro = can(state, 'widget');
  const data = {
    receipts: state.settings.receipts !== false,
    locale: locale(),
    home,
    channel: t('receipt.channel'),
    // The phone puts the amount and the shop in itself.
    text: t('receipt.text'),
    textNoShop: t('receipt.textNoShop'),
    categories: topCategories(state).map((id) => ({ id, label: categoryName(id) })),
    pro,
    hide: state.settings.widgetHide === true,
    day,
    month,
    today: 0,
    monthTotal: 0,
    trips: [],
    labels: {
      today: t('widget.today'), month: t('widget.month'), left: t('widget.left'), over: t('widget.over'),
      hidden: t('widget.hidden'),
    },
  };
  // Without Pro the widget shows no numbers, so none are handed over.
  if (!pro) return data;
  data.today = sum(onDay(state.purchases, day)).total;
  data.monthTotal = sum(inMonth(state.purchases, month)).total;
  data.todayText = fmtMoney(data.today, home);
  data.monthText = fmtMoney(data.monthTotal, home);
  const soon = addDays(day, AHEAD_DAYS);
  data.trips = state.trips.filter((x) => x.to >= day && x.from <= soon).map((x) => ({
    name: x.name, from: x.from, to: x.to, budget: x.budget || 0, daily: x.dailyBudget || 0,
    total: sum(inTrip(state.purchases, x)).total,
  }));
  const trip = activeTrips(state, day)[0];
  const left = trip ? tripStats(state, trip, day).todayLeft : null;
  if (left !== null) data.leftText = fmtMoney(Math.abs(left), home);
  return data;
}

/**
 * Applies the categories chosen on receipts, as if they were chosen in the app: the shop is
 * remembered. Returns whether the state changed and the keys that are done with.
 */
export function applyCorrections(state, items, now = Date.now()) {
  let changed = false;
  const keys = [];
  for (const item of items) {
    const p = state.purchases.find((x) => x.id === item.id || x.mergedFrom.includes(item.id));
    if (!p) {
      // Its notification may not have been taken in yet.
      if (!(now - item.at < KEEP_MS)) keys.push(item.key);
      continue;
    }
    keys.push(item.key);
    if (!CATEGORIES.includes(item.category)) continue;
    const shop = merchantKey(p.merchant);
    if (p.category === item.category && p.catManual && (!shop || state.merchantCategory[shop] === item.category)) continue;
    Object.assign(p, { category: item.category, catManual: true });
    if (shop) {
      state.merchantCategory[shop] = item.category;
      for (const other of state.purchases) {
        if (!other.catManual && merchantKey(other.merchant) === shop) other.category = item.category;
      }
    }
    changed = true;
  }
  return { changed, keys };
}

onSync.push(async (ctx) => {
  const { items } = await Widget.corrections();
  if (!items.length) return false;
  const { changed, keys } = applyCorrections(ctx.state, items);
  // Saved before they are removed from the phone, so that a failed save loses nothing.
  if (changed) await saveState(ctx.state);
  if (keys.length) await Widget.ackCorrections({ keys });
  return changed;
});

// The phone only redraws when something differs from what it shows.
onChanged.push(async (ctx) => {
  await Widget.push({ data: widgetData(ctx.state) });
});

/** Goes to the purchase of a tapped receipt, if there is one waiting. */
async function follow() {
  const { id } = await Widget.takeLink();
  if (id && PURCHASE_ID.test(id) && !hasUnsavedInput()) location.hash = `purchases/${encodeURIComponent(id)}`;
}

onBoot.push(async (ctx) => {
  const open = () => follow().catch((error) => console.error(error));
  Widget.addListener('link', open);
  Widget.addListener('correction', () => ctx.sync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') open();
  });
  await follow();
});
