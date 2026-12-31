// Turns notifications and edits into purchases, and joins the notifications
// that different apps post about the same payment.

import { categorize, merchantKey } from './categories.js';
import { convert, estimateRatesFor, rateFor, toHome, round2 } from './money.js';
import { isoDate, clampTime, timeOf } from './dates.js';
import { applyRefund, mergeRefunds, settle } from './refunds.js';
import { applyCash, priceCash, isFeeNotice } from './cash.js';
import { similarity } from './import.js';
import { addPrints, isWalletApp as walletNamed } from './prints.js';

const WINDOW_MS = 10 * 60 * 1000;
const REPEAT_MS = 2 * 60 * 1000;
// Apps can be hours apart about one payment, so an exact amount pairs them within this window.
const EQUAL_MS = 3 * 60 * 60 * 1000;
const TOLERANCE = 0.06;

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const dayOf = (p) => isoDate(p.at);
const isWallet = (source) => /wallet/i.test(`${source?.label || ''} ${source?.pkg || ''}`);
// Wallet and payment apps may report long after the bank. The same pattern as in SamePayment.java.
const isWalletApp = (source) => walletNamed(source?.label, source?.pkg);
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
    // The taught format that read it.
    ...(item.rule ? { rule: String(item.rule) } : {}),
  };
  addPrints(p, item);
  // The bank's own text said what it charged in the home currency.
  const charged = chargedIn(item, home);
  if (charged && p.currency !== home) {
    return Object.assign(p, { home: charged, rate: p.amount / charged, rateDate: dayOf(p), homeSource: 'bank', pending: false });
  }
  return convert(p, state, dayOf(p));
}

/** The same app telling about the same payment again, as banks do when they add the exchange rate. */
export function repeatOf(candidate, state) {
  const at = Date.parse(candidate.at);
  const shop = merchantKey(candidate.merchant);
  // Without a shop name there is too little to tell a repeat from a second purchase.
  if (!shop) return undefined;
  // The amount first: it rules out nearly every purchase at once.
  return state.purchases.find((p) => same(p.amount, candidate.amount) && p.currency === candidate.currency
    && p.kind !== 'refund' && p.source && p.pkgs.some((pkg) => candidate.pkgs.includes(pkg))
    && merchantKey(p.merchant) === shop && Math.abs(timeOf(p.at) - at) <= REPEAT_MS);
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
export function foldPayment(p, other, kind, state) {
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
  if (other.nf) addPrints(p, other);
  mergeRefunds(p, other);
}

/**
 * The closest purchase from another app that is the same payment: within ten minutes, or within
 * three hours for an exact amount when a wallet and one other app report it.
 */
export function findTwin(candidate, state) {
  const at = Date.parse(candidate.at);
  let best = null;
  for (const p of state.purchases) {
    const gap = Math.abs(timeOf(p.at) - at);
    // Far off in time first: it rules out nearly every purchase at once.
    if (gap > EQUAL_MS || (best && gap >= best.gap)) continue;
    if (p === candidate || p.kind === 'refund' || !p.source || p.pkgs.some((pkg) => candidate.pkgs.includes(pkg))) continue;
    // Two real payments of one amount must not become one.
    if (gap > WINDOW_MS && !(p.pkgs.length === 1 && (isWalletApp(p.source) || isWalletApp(candidate.source)))) continue;
    const kind = match(p, candidate, state);
    if (kind && (kind === 'equal' || gap <= WINDOW_MS)) best = { p, kind, gap };
  }
  return best;
}

/** The fee of a withdrawal that `fresh`, a notice of its own, tells about again, or null. */
function feeRecorded(state, fresh) {
  if (!isFeeNotice(fresh)) return null;
  const at = Date.parse(fresh.at);
  const fees = new Set(state.cash.entries.map((e) => e.feeId).filter(Boolean));
  return state.purchases.find((p) => fees.has(p.id) && p.id.startsWith('fee-') && p.currency === fresh.currency
    && same(p.amount, fresh.amount) && Math.abs(Date.parse(p.at) - at) <= WINDOW_MS
    // One notice each.
    && p.mergedFrom.length === 1) ?? null;
}

export function ingest(state, items) {
  let added = 0;
  let merged = 0;
  const seen = new Set(state.purchases.flatMap((p) => p.mergedFrom));
  for (const item of [...items].sort((a, b) => a.postedAt - b.postedAt)) {
    if (!item?.id || seen.has(item.id) || !(item.amount > 0) || !item.currency) continue;
    seen.add(item.id);
    // Money back is never a purchase.
    if (item.kind === 'refund') {
      applyRefund(state, item);
      continue;
    }
    // A cash withdrawal moves money to the wallet and is never a purchase.
    if (item.kind === 'cash') {
      applyCash(state, item);
      continue;
    }
    const fresh = fromItem(item, state);
    const repeat = repeatOf(fresh, state);
    if (repeat) {
      // The same words as before: another phone's copy of this notice came here first, through
      // sync, and a wallet's notice that only this phone got is still on its own.
      const heard = fresh.nf && repeat.nf?.some((x) => x.split('.')[0] === fresh.nf[0].split('.')[0]);
      repeat.mergedFrom.push(item.id);
      addPrints(repeat, item);
      merged++;
      const twin = heard && repeat.pkgs.length === 1 ? findTwin(repeat, state) : null;
      if (twin && twin.p.pkgs.length === 1 && isWalletApp(twin.p.source)) {
        // The smaller id stays, as when two phones' records are made one (sync/merge.js).
        const [keep, gone] = repeat.id < twin.p.id ? [repeat, twin.p] : [twin.p, repeat];
        foldPayment(keep, gone, twin.kind, state);
        state.purchases = state.purchases.filter((x) => x !== gone);
      }
      continue;
    }
    // The bank's own notice about a fee that came with the withdrawal is that fee.
    const fee = feeRecorded(state, fresh);
    if (fee) {
      fee.mergedFrom.push(item.id);
      addPrints(fee, item);
      merged++;
      continue;
    }
    const twin = findTwin(fresh, state);
    if (twin) {
      foldPayment(twin.p, fresh, twin.kind, state);
      merged++;
    } else {
      state.purchases.push(fresh);
      added++;
    }
  }
  priceCash(state);
  return { added, merged };
}

/**
 * For notifications that are read again after a format was taught: the same payment may be in
 * the app already, typed in by hand or taken from a bank statement. Returns {rest, claimed}:
 * the items that are new, and [{item, purchase}] for those that are not. A purchase stands for
 * one notification only. Nothing is changed.
 */
export function alreadyRecorded(state, items) {
  const { home } = state.settings;
  const seen = new Set(state.purchases.flatMap((p) => p.mergedFrom));
  const taken = new Set(state.purchases.filter((p) => p.mergedFrom.some((id) => String(id).startsWith('rule-'))));
  // Cash leaves no bank notification.
  const open = state.purchases.filter((p) => p.kind !== 'refund' && p.paidWith !== 'cash' && (!p.source || p.source.pkg === 'statement'));
  const rest = [];
  const claimed = [];
  for (const item of [...items].sort((a, b) => a.postedAt - b.postedAt)) {
    if (seen.has(item.id)) continue;
    const day = isoDate(new Date(item.postedAt));
    const next = isoDate(new Date(new Date(item.postedAt).setDate(new Date(item.postedAt).getDate() + 1)));
    const charged = chargedIn(item, home);
    const money = (p) => (p.currency === item.currency && same(p.amount, item.amount))
      || (charged > 0 && p.currency === home && same(p.amount, charged));
    // A bank often books the day after: then the shop has to be alike as well.
    const onDay = (p) => dayOf(p) === day || (p.source && dayOf(p) === next
      && (!p.merchant || !item.merchant || similarity(p.merchant, item.merchant) >= 0.5));
    const fits = open.filter((p) => !taken.has(p) && money(p) && onDay(p));
    const purchase = fits.find((p) => dayOf(p) === day) ?? fits[0];
    if (purchase) {
      taken.add(purchase);
      claimed.push({ item, purchase });
    } else rest.push(item);
  }
  return { rest, claimed };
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
    settle(p);
    if (!p.source || p.kind === 'refund') continue;
    const twin = findTwin(p, state);
    if (twin && twin.kind === 'bank') {
      foldPayment(p, twin.p, 'bank', state);
      state.purchases = state.purchases.filter((x) => x !== twin.p);
    }
  }
  return changed;
}

/** Recalculates estimates after the currency fee changed. */
export function applyFee(state) {
  for (const p of state.purchases) {
    if (p.homeSource === 'rate') convert(p, state, dayOf(p));
    settle(p);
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
    settle(p);
    changed++;
  }
  return changed;
}

/**
 * Saves the edit sheet. `id` is null for a new manual purchase. `home` is only
 * given when the user changed the home-currency field: a number, or null to recalculate.
 * `paidWith` is 'cash', '' for not cash, or left out to keep it.
 */
export function saveEdit(state, id, { at, merchant, category, amount, currency, note, home, paidWith }) {
  at = clampTime(at) ?? new Date().toISOString();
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
  // What was counted no longer says what this amount is.
  if (p.counted !== undefined && moneyChanged) delete p.counted;
  // An unmatched refund is money back, whatever sign the sheet showed.
  if (p.kind === 'refund') {
    amount = -Math.abs(amount);
    if (Number.isFinite(home)) home = -Math.abs(home);
  }
  if (paidWith === 'cash') p.paidWith = 'cash';
  else if (paidWith !== undefined) delete p.paidWith;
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
  settle(p);
  priceCash(state);
  return p;
}
