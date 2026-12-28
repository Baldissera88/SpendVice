// Turns notifications and edits into purchases, and joins the notifications
// that different apps post about the same payment.

import { categorize, merchantKey } from './categories.js';
import { convert, estimateRatesFor, rateFor, toHome, round2 } from './money.js';
import { isoDate } from './dates.js';

const WINDOW_MS = 10 * 60 * 1000;
const REPEAT_MS = 2 * 60 * 1000;
// Apps can be hours apart about one payment, so an exact amount pairs them within this window.
const EQUAL_MS = 3 * 60 * 60 * 1000;
const TOLERANCE = 0.06;

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const dayOf = (p) => isoDate(p.at);
const isWallet = (source) => /wallet/i.test(`${source?.label || ''} ${source?.pkg || ''}`);
// Wallet and payment apps may report long after the bank. The same pattern as in SamePayment.java.
const isWalletApp = (source) => /wallet|pay\b/i.test(`${source?.label || ''} ${source?.pkg || ''}`);
const same = (a, b) => Math.abs(a - b) < 0.005;

/** The charged amount the notification itself stated, in the current home currency, or 0. */
function chargedIn(item, home) {
  // `dkk` is what version 1 of the listener called it, and what may still wait in its inbox.
  const value = item.home ?? (home === 'DKK' ? item.dkk : 0);
  return value > 0 && (item.homeCurrency ?? home) === home ? round2(value) : 0;
}

export function fromItem(item, state) {
  const source = { pkg: item.pkg, label: item.appLabel || item.pkg };
  const merchant = String(item.merchant || '').trim();
  const { home } = state.settings;
  const p = {
    id: uid(), at: new Date(item.postedAt).toISOString(), amount: item.amount, currency: item.currency,
    home: null, rate: null, rateDate: null, homeSource: 'rate',
    merchant, category: categorize(merchant, source, state.merchantCategory), catManual: false,
    source, pkgs: [item.pkg], note: '', mergedFrom: [item.id], pending: true,
  };
  // The bank's own text said what it charged in the home currency.
  const charged = chargedIn(item, home);
  if (charged && p.currency !== home) {
    return Object.assign(p, { home: charged, rate: p.amount / charged, rateDate: dayOf(p), homeSource: 'bank', pending: false });
  }
  return convert(p, state, dayOf(p));
}

/** The same app telling about the same payment again, as banks do when they add the exchange rate. */
function repeatOf(candidate, state) {
  const at = Date.parse(candidate.at);
  const shop = merchantKey(candidate.merchant);
  // Without a shop name there is too little to tell a repeat from a second purchase.
  if (!shop) return undefined;
  return state.purchases.find((p) => p.source && p.pkgs.some((pkg) => candidate.pkgs.includes(pkg))
    && p.currency === candidate.currency && same(p.amount, candidate.amount)
    && merchantKey(p.merchant) === shop && Math.abs(Date.parse(p.at) - at) <= REPEAT_MS);
}

/** 'equal' for the same amount, 'bank' when a home-currency amount matches a foreign one, else null. */
function match(a, b, state) {
  if (a.currency === b.currency && same(a.amount, b.amount)) return 'equal';
  const { home, feePct } = state.settings;
  const [own, foreign] = a.currency === home ? [a, b] : [b, a];
  if (own.currency !== home || foreign.currency === home) return null;
  // A third notification about an already matched payment.
  if (foreign.homeSource === 'bank') return same(foreign.home, own.amount) ? 'equal' : null;
  if (foreign.homeSource === 'manual') return null;
  const hit = rateFor(estimateRatesFor(state), dayOf(foreign), foreign.currency);
  if (!hit) return null;
  const estimate = toHome(foreign.amount, foreign.currency, home, { [foreign.currency]: hit.rate }, feePct);
  return Math.abs(own.amount - estimate) <= estimate * TOLERANCE ? 'bank' : null;
}

/** Folds `other` into `p`. */
function merge(p, other, kind, state) {
  if (kind === 'bank') {
    const [own, foreign] = p.currency === state.settings.home ? [p, other] : [other, p];
    const charged = round2(own.amount);
    const { amount, currency } = foreign;
    Object.assign(p, {
      amount, currency, home: charged, rate: amount / charged, rateDate: dayOf(p), homeSource: 'bank', pending: false,
    });
  }
  // A foreign purchase estimated from the rate takes the charged amount the other app knew.
  if (kind === 'equal' && other.homeSource === 'bank' && p.homeSource === 'rate') {
    const { home, rate, rateDate } = other;
    Object.assign(p, { home, rate, rateDate, homeSource: 'bank', pending: false });
  }
  // The bank has the name from the card terminal. A wallet's own guess at the shop can be wrong.
  if (other.merchant && (!p.merchant || (!isWallet(other.source) && isWallet(p.nameFrom ?? p.source)))) {
    p.merchant = other.merchant;
    p.nameFrom = other.source;
  }
  // The earliest notification is closest to the payment.
  if (Date.parse(other.at) < Date.parse(p.at)) p.at = other.at;
  if (!p.catManual) p.category = other.catManual ? other.category : categorize(p.merchant, p.source, state.merchantCategory);
  p.catManual ||= other.catManual;
  p.note ||= other.note;
  p.pkgs = [...new Set([...p.pkgs, ...other.pkgs])];
  p.mergedFrom = [...new Set([...p.mergedFrom, ...other.mergedFrom])];
}

/**
 * The closest purchase from another app that is the same payment: within ten minutes, or within
 * three hours for an exact amount when a wallet and one other app report it.
 */
function findTwin(candidate, state) {
  const at = Date.parse(candidate.at);
  let best = null;
  for (const p of state.purchases) {
    if (p === candidate || !p.source || p.pkgs.some((pkg) => candidate.pkgs.includes(pkg))) continue;
    const gap = Math.abs(Date.parse(p.at) - at);
    if (gap > EQUAL_MS || (best && gap >= best.gap)) continue;
    // Two real payments of one amount must not become one.
    if (gap > WINDOW_MS && !(p.pkgs.length === 1 && (isWalletApp(p.source) || isWalletApp(candidate.source)))) continue;
    const kind = match(p, candidate, state);
    if (kind && (kind === 'equal' || gap <= WINDOW_MS)) best = { p, kind, gap };
  }
  return best;
}

export function ingest(state, items) {
  let added = 0;
  let merged = 0;
  const seen = new Set(state.purchases.flatMap((p) => p.mergedFrom));
  for (const item of [...items].sort((a, b) => a.postedAt - b.postedAt)) {
    if (!item?.id || seen.has(item.id) || !(item.amount > 0) || !item.currency) continue;
    seen.add(item.id);
    const fresh = fromItem(item, state);
    const repeat = repeatOf(fresh, state);
    if (repeat) {
      repeat.mergedFrom.push(item.id);
      merged++;
      continue;
    }
    const twin = findTwin(fresh, state);
    if (twin) {
      merge(twin.p, fresh, twin.kind, state);
      merged++;
    } else {
      state.purchases.push(fresh);
      added++;
    }
  }
  return { added, merged };
}

/**
 * Takes what waits in the listener's inbox into `state`. The listener keeps it until `save`
 * has succeeded; if it does not, the same items come again and are recognised by their id.
 * Returns how many items came, and the error if they could not be saved.
 */
export async function collect(state, plugin, save) {
  const { items } = await plugin.drain();
  if (!items.length) return { count: 0 };
  ingest(state, items);
  try {
    await save();
  } catch (error) {
    return { count: items.length, error };
  }
  try {
    await plugin.ack({ ids: items.map((item) => item.id) });
  } catch (error) {
    // Saved already: they are delivered again and skipped.
    console.error(error);
  }
  return { count: items.length };
}

/**
 * Converts the purchases that were waiting for a rate. Those that now turn out to
 * match a home-currency notification are joined with it. Returns how many changed.
 */
export function retryPending(state) {
  let changed = 0;
  for (const p of state.purchases.filter((x) => x.pending)) {
    convert(p, state, dayOf(p));
    if (p.pending) continue;
    changed++;
    if (!p.source) continue;
    const twin = findTwin(p, state);
    if (twin && twin.kind === 'bank') {
      merge(p, twin.p, 'bank', state);
      state.purchases = state.purchases.filter((x) => x !== twin.p);
    }
  }
  return changed;
}

/** Recalculates estimates after the currency fee changed. */
export function applyFee(state) {
  for (const p of state.purchases) {
    if (p.homeSource === 'rate') convert(p, state, dayOf(p));
  }
}

/**
 * Recalculates the estimates whose day has got another rate since, as happens when a day
 * was first asked for before its rates were published. Returns how many changed.
 */
export function applyRates(state) {
  const cache = estimateRatesFor(state);
  let changed = 0;
  for (const p of state.purchases) {
    if (p.homeSource !== 'rate' || p.pending || p.currency === state.settings.home) continue;
    // The day it was converted for, which stays the same when the phone changes time zone.
    const date = p.rateDate || dayOf(p);
    const rate = cache[date]?.[p.currency];
    if (!(rate > 0) || rate === p.rate) continue;
    convert(p, state, date);
    changed++;
  }
  return changed;
}

/**
 * Saves the edit sheet. `id` is null for a new manual purchase. `home` is only
 * given when the user changed the home-currency field: a number, or null to recalculate.
 */
export function saveEdit(state, id, { at, merchant, category, amount, currency, note, home }) {
  let p = state.purchases.find((x) => x.id === id);
  const isNew = !p;
  if (isNew) {
    p = {
      id: uid(), at, amount, currency, home: null, rate: null, rateDate: null, homeSource: 'rate', merchant: '',
      category: 'other', catManual: false, source: null, pkgs: [], note: '', mergedFrom: [], pending: true,
    };
    state.purchases.push(p);
  }
  const moneyChanged = isNew || p.amount !== amount || p.currency !== currency || dayOf(p) !== isoDate(at);
  const currencyChanged = p.currency !== currency;
  const before = p.category;
  Object.assign(p, { at, amount, currency, note: note.trim(), merchant: merchant.trim() });

  if (category) {
    p.category = category;
    const key = merchantKey(p.merchant);
    if (isNew || category !== before) {
      p.catManual = true;
      if (key) {
        state.merchantCategory[key] = category;
        for (const other of state.purchases) {
          if (!other.catManual && merchantKey(other.merchant) === key) other.category = category;
        }
      }
    }
  } else {
    p.category = categorize(p.merchant, p.source, state.merchantCategory);
  }

  if (Number.isFinite(home)) {
    Object.assign(p, { home: round2(home), rate: null, homeSource: 'manual', pending: false });
  } else if (home === null || currencyChanged || (moneyChanged && p.homeSource !== 'bank' && p.homeSource !== 'manual')) {
    p.homeSource = 'rate';
    convert(p, state, dayOf(p));
  }
  return p;
}
