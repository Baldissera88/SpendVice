// Turns notifications and edits into purchases, and joins the notifications
// that different apps post about the same payment.

import { categorize, merchantKey } from './categories.js';
import { convert, rateFor, toDkk, round2 } from './money.js';
import { isoDate } from './dates.js';

const WINDOW_MS = 10 * 60 * 1000;
const REPEAT_MS = 2 * 60 * 1000;
// Apps can be hours apart about one payment, so an exact amount pairs them within this window.
const EQUAL_MS = 3 * 60 * 60 * 1000;
const TOLERANCE = 0.06;

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const dayOf = (p) => isoDate(p.at);
const isWallet = (source) => /wallet/i.test(`${source?.label || ''} ${source?.pkg || ''}`);
const same = (a, b) => Math.abs(a - b) < 0.005;

export function fromItem(item, state) {
  const source = { pkg: item.pkg, label: item.appLabel || item.pkg };
  const merchant = String(item.merchant || '').trim();
  const p = {
    id: uid(), at: new Date(item.postedAt).toISOString(), amount: item.amount, currency: item.currency,
    dkk: null, rate: null, rateDate: null, dkkSource: 'rate',
    merchant, category: categorize(merchant, source, state.merchantCategory), catManual: false,
    source, pkgs: [item.pkg], note: '', mergedFrom: [item.id], pending: true,
  };
  // The bank's own text said what it charged in kroner.
  if (item.dkk > 0 && p.currency !== 'DKK') {
    const charged = round2(item.dkk);
    return Object.assign(p, { dkk: charged, rate: p.amount / charged, rateDate: dayOf(p), dkkSource: 'bank', pending: false });
  }
  return convert(p, state.rates, dayOf(p), state.settings.feePct);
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

/** 'equal' for the same amount, 'bank' when a kroner amount matches a foreign one, else null. */
function match(a, b, state) {
  if (a.currency === b.currency && same(a.amount, b.amount)) return 'equal';
  const [dkk, foreign] = a.currency === 'DKK' ? [a, b] : [b, a];
  if (dkk.currency !== 'DKK' || foreign.currency === 'DKK') return null;
  // A third notification about an already matched payment.
  if (foreign.dkkSource === 'bank') return same(foreign.dkk, dkk.amount) ? 'equal' : null;
  if (foreign.dkkSource === 'manual') return null;
  const hit = rateFor(state.rates, dayOf(foreign), foreign.currency);
  if (!hit) return null;
  const estimate = toDkk(foreign.amount, foreign.currency, { [foreign.currency]: hit.rate }, state.settings.feePct);
  return Math.abs(dkk.amount - estimate) <= estimate * TOLERANCE ? 'bank' : null;
}

/** Folds `other` into `p`. */
function merge(p, other, kind, state) {
  if (kind === 'bank') {
    const [dkk, foreign] = p.currency === 'DKK' ? [p, other] : [other, p];
    const charged = round2(dkk.amount);
    const { amount, currency } = foreign;
    Object.assign(p, {
      amount, currency, dkk: charged, rate: amount / charged, rateDate: dayOf(p), dkkSource: 'bank', pending: false,
    });
  }
  // A foreign purchase estimated from the rate takes the charged amount the other app knew.
  if (kind === 'equal' && other.dkkSource === 'bank' && p.dkkSource === 'rate') {
    const { dkk, rate, rateDate } = other;
    Object.assign(p, { dkk, rate, rateDate, dkkSource: 'bank', pending: false });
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

/** The closest purchase from another app that is the same payment: within three hours for an exact amount, ten minutes for an estimate. */
function findTwin(candidate, state) {
  const at = Date.parse(candidate.at);
  let best = null;
  for (const p of state.purchases) {
    if (p === candidate || !p.source || p.pkgs.some((pkg) => candidate.pkgs.includes(pkg))) continue;
    const gap = Math.abs(Date.parse(p.at) - at);
    if (gap > EQUAL_MS || (best && gap >= best.gap)) continue;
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
 * Converts the purchases that were waiting for a rate. Those that now turn out to
 * match a kroner notification are joined with it. Returns how many changed.
 */
export function retryPending(state) {
  let changed = 0;
  for (const p of state.purchases.filter((x) => x.pending)) {
    convert(p, state.rates, dayOf(p), state.settings.feePct);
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
    if (p.dkkSource === 'rate') convert(p, state.rates, dayOf(p), state.settings.feePct);
  }
}

/**
 * Saves the edit sheet. `id` is null for a new manual purchase. `dkk` is only
 * given when the user changed the kroner field: a number, or null to recalculate.
 */
export function saveEdit(state, id, { at, merchant, category, amount, currency, note, dkk }) {
  let p = state.purchases.find((x) => x.id === id);
  const isNew = !p;
  if (isNew) {
    p = {
      id: uid(), at, amount, currency, dkk: null, rate: null, rateDate: null, dkkSource: 'rate', merchant: '',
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

  if (Number.isFinite(dkk)) {
    Object.assign(p, { dkk: round2(dkk), rate: null, dkkSource: 'manual', pending: false });
  } else if (dkk === null || currencyChanged || (moneyChanged && p.dkkSource !== 'bank' && p.dkkSource !== 'manual')) {
    p.dkkSource = 'rate';
    convert(p, state.rates, dayOf(p), state.settings.feePct);
  }
  return p;
}
