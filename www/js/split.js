// Splitting costs with companions. All sums are integers in minor units (øre, cents).
//
// state.people               [{id, name, tripId}]
// state.splits[purchaseId]   {tripId, payer, method: 'equal'|'shares'|'exact', parts: {memberId: integer}, items}
//                            For 'exact' the parts are minor units of the purchase's own currency,
//                            so they survive a change of home currency.
// trip.settlements           [{id, from, to, amount, currency, at}], amount in minor units of `currency`
//
// The owner of the phone is the member 'me'. Purchases without a split are simply theirs.

import { memo } from './perf.js';
import { latestRates, ratesFor, round2 } from './money.js';
import { inTrip } from './totals.js';
import { net as netOf } from './refunds.js';

export const ME = 'me';
export const METHODS = ['equal', 'shares', 'exact'];
/** The longest name of a companion. */
export const NAME_MAX = 30;
// Above this many open balances the search for the fewest transfers gets too slow.
const EXACT_LIMIT = 16;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function digits(currency) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  } catch {
    return 2;
  }
}
export const toMinor = (amount, currency) => Math.round((amount + Math.sign(amount) * 1e-9) * 10 ** digits(currency));
export const fromMinor = (minor, currency) => minor / 10 ** digits(currency);

/**
 * Splits the integer `total` in proportion to the integer `weights`. The parts add up
 * to `total`; left-over units go to the largest remainders, ties to the earliest.
 */
export function distribute(total, weights) {
  const whole = weights.reduce((a, w) => a + BigInt(w), 0n);
  if (whole <= 0n) return weights.map(() => 0);
  const parts = weights.map((w, i) => {
    const product = BigInt(total) * BigInt(w);
    return { i, value: Number(product / whole), rest: product % whole };
  });
  let left = total - parts.reduce((a, p) => a + p.value, 0);
  for (const p of [...parts].sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1))) {
    if (left <= 0) break;
    if (p.rest === 0n) continue;
    p.value++;
    left--;
  }
  return parts.map((p) => p.value);
}

export const peopleOf = (state, tripId) => state.people.filter((p) => p.tripId === tripId);
/** Member ids of a trip, the owner first. */
export const memberIds = (state, tripId) => [ME, ...peopleOf(state, tripId).map((p) => p.id)];

/** Returns the new person, or null for an empty or taken name. */
export function addPerson(state, tripId, name) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, NAME_MAX);
  const same = (a) => a.toLocaleLowerCase() === clean.toLocaleLowerCase();
  if (!clean || peopleOf(state, tripId).some((p) => same(p.name))) return null;
  const person = { id: newId(), name: clean, tripId };
  state.people.push(person);
  return person;
}

/** Names used on other trips, for quick adding. */
export function knownNames(state, tripId) {
  const taken = new Set(peopleOf(state, tripId).map((p) => p.name.toLocaleLowerCase()));
  const names = new Map();
  for (const p of state.people) if (!taken.has(p.name.toLocaleLowerCase())) names.set(p.name.toLocaleLowerCase(), p.name);
  return [...names.values()];
}

const tripOf = (state, tripId) => state.trips.find((t) => t.id === tripId);

/** False when the person is part of a split or a settlement. */
export function removePerson(state, id) {
  const person = state.people.find((p) => p.id === id);
  if (!person) return false;
  const inSplit = tripSplits(state, tripOf(state, person.tripId) ?? { id: person.tripId })
    .some(({ split }) => split.payer === id || split.parts[id] > 0);
  const settled = (tripOf(state, person.tripId)?.settlements ?? []).some((s) => s.from === id || s.to === id);
  if (inSplit || settled) return false;
  state.people = state.people.filter((p) => p.id !== id);
  return true;
}

/** Forgets the companions and splits of a deleted trip. */
export function removeTripData(state, tripId) {
  state.people = state.people.filter((p) => p.tripId !== tripId);
  for (const [key, split] of Object.entries(state.splits)) if (split?.tripId === tripId) delete state.splits[key];
}

/**
 * The purchase a split belongs to. When two notifications were joined and the split
 * purchase disappeared, the one that took over its notifications. Null when gone.
 */
function purchaseFor(state, key, split, byId) {
  const hit = byId.get(key);
  if (hit) return hit;
  return state.purchases.find((p) => !state.splits[p.id] && p.mergedFrom?.some((item) => split.items?.includes(item))) ?? null;
}

/** [{key, split, purchase}] of a trip; splits whose purchase no longer exists are left out. */
export function tripSplits(state, trip) {
  const byId = memo(state, 'purchases-by-id', () => new Map(state.purchases.map((p) => [p.id, p])));
  const seen = new Set();
  const out = [];
  for (const [key, split] of Object.entries(state.splits)) {
    if (split?.tripId !== trip.id) continue;
    const purchase = purchaseFor(state, key, split, byId);
    if (!purchase || seen.has(purchase.id)) continue;
    seen.add(purchase.id);
    out.push({ key, split, purchase });
  }
  return out;
}

export const splitOf = (state, purchase) => {
  if (state.splits[purchase.id]) return { key: purchase.id, split: state.splits[purchase.id] };
  const hit = Object.entries(state.splits).find(([key, split]) => !state.purchases.some((p) => p.id === key)
    && split?.items?.some((item) => purchase.mergedFrom?.includes(item)));
  return hit ? { key: hit[0], split: hit[1] } : null;
};

/** The trip a purchase is split on: the one of its split, or else the trips of its date. */
export function tripsForPurchase(state, purchase) {
  const existing = splitOf(state, purchase);
  const split = existing && tripOf(state, existing.split.tripId);
  if (split) return [split];
  return state.trips.filter((trip) => inTrip([purchase], trip).length);
}

/**
 * Checks a split against its purchase. Returns {ok: true} or {ok: false, error}:
 * 'nobody' (no one takes part) or 'sum' (exact amounts, `diff` minor units still to assign).
 */
export function validateSplit(split, purchase) {
  const parts = Object.values(split.parts);
  if (parts.some((v) => !Number.isInteger(v) || v < 0)) return { ok: false, error: 'nobody' };
  const total = parts.reduce((a, v) => a + v, 0);
  if (split.method === 'exact') {
    const diff = toMinor(purchase.amount, purchase.currency) - total;
    if (diff !== 0) return { ok: false, error: 'sum', diff };
  }
  return total > 0 ? { ok: true } : { ok: false, error: 'nobody' };
}

/** Saves a valid split; returns the result of the check. */
export function saveSplit(state, purchase, { tripId, payer, method, parts }) {
  const clean = Object.fromEntries(Object.entries(parts).filter(([, v]) => v > 0));
  const split = { tripId, payer, method, parts: clean, items: [...(purchase.mergedFrom ?? [])] };
  const check = validateSplit(split, purchase);
  if (check.ok) {
    removeSplit(state, purchase);
    state.splits[purchase.id] = split;
  }
  return check;
}

export function removeSplit(state, purchase) {
  const existing = splitOf(state, purchase);
  if (existing) delete state.splits[existing.key];
}

/** Gives every purchase of the trip that is not split yet to everyone equally, paid by the owner. */
export function splitRestEqually(state, trip) {
  const parts = Object.fromEntries(memberIds(state, trip.id).map((id) => [id, 1]));
  let count = 0;
  for (const p of inTrip(state.purchases, trip)) {
    // Money back that belongs to no purchase is not a cost to share.
    if (p.kind === 'refund' || splitOf(state, p)) continue;
    if (saveSplit(state, p, { tripId: trip.id, payer: ME, method: 'equal', parts }).ok) count++;
  }
  return count;
}

/**
 * {memberId: minor units of the home currency}, adding up to the purchase's home
 * amount. Null while the purchase has no home amount.
 */
export function shareMinors(split, purchase, home, members) {
  if (!Number.isFinite(purchase.home)) return null;
  const ids = members.filter((id) => split.parts[id] > 0);
  if (!ids.length) return null;
  // Exact amounts that no longer add up (the purchase was edited) keep their proportions.
  const values = distribute(toMinor(netOf(purchase), home), ids.map((id) => split.parts[id]));
  return Object.fromEntries(ids.map((id, i) => [id, values[i]]));
}

/**
 * The home amounts shown while a split is being typed. Exact parts that do not add up to the
 * purchase yet are each worth their own share of it; once they do, this is what gets saved.
 */
export function liveShares(split, purchase, home, members) {
  if (split.method !== 'exact' || !Number.isFinite(purchase.home) || validateSplit(split, purchase).ok) {
    return shareMinors(split, purchase, home, members);
  }
  const whole = toMinor(purchase.amount, purchase.currency);
  const total = toMinor(netOf(purchase), home);
  return Object.fromEntries(members.filter((id) => split.parts[id] > 0)
    .map((id) => [id, Math.round((total * split.parts[id]) / whole)]));
}

/** True when exact amounts no longer match the purchase. */
export const isStale = (split, purchase) => split.method === 'exact' && !validateSplit(split, purchase).ok;

/** A settlement in minor units of the current home currency, or null without a rate to convert it. */
export function settlementMinor(state, settlement) {
  const { home } = state.settings;
  if (settlement.currency === home) return settlement.amount;
  const rate = latestRates(ratesFor(state), '9999-12-31')[settlement.currency];
  return rate > 0 ? toMinor(fromMinor(settlement.amount, settlement.currency) / rate, home) : null;
}

/**
 * `net` is what each member has paid minus what they owe (positive: is owed money).
 * It always adds up to zero. `mine` is the owner's own share of everything on the trip.
 */
export function balances(state, trip) {
  const { home } = state.settings;
  const members = memberIds(state, trip.id);
  const net = Object.fromEntries(members.map((id) => [id, 0]));
  const counted = new Set();
  let pending = 0;
  let mine = 0;
  for (const { split, purchase } of tripSplits(state, trip)) {
    counted.add(purchase.id);
    const shares = net[split.payer] === undefined ? null : shareMinors(split, purchase, home, members);
    if (!shares) {
      if (!Number.isFinite(purchase.home)) pending++;
      continue;
    }
    for (const [id, value] of Object.entries(shares)) {
      net[id] -= value;
      net[split.payer] += value;
    }
    mine += shares[ME] ?? 0;
  }
  for (const p of inTrip(state.purchases, trip)) {
    if (!counted.has(p.id) && Number.isFinite(p.home)) mine += toMinor(netOf(p), home);
  }
  let unconverted = 0;
  for (const s of trip.settlements ?? []) {
    const amount = settlementMinor(state, s);
    if (amount === null || net[s.from] === undefined || net[s.to] === undefined) {
      unconverted++;
      continue;
    }
    net[s.from] += amount;
    net[s.to] -= amount;
  }
  return { net, pending, unconverted, mine: round2(fromMinor(mine, home)) };
}

/** Pays off one group whose balances add up to zero, in at most one transfer less than its size. */
function settleGroup(group) {
  const owing = group.filter(([, v]) => v < 0).map(([id, v]) => [id, -v]);
  const owed = group.filter(([, v]) => v > 0).map(([id, v]) => [id, v]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < owing.length && j < owed.length) {
    const amount = Math.min(owing[i][1], owed[j][1]);
    out.push({ from: owing[i][0], to: owed[j][0], amount });
    owing[i][1] -= amount;
    owed[j][1] -= amount;
    if (!owing[i][1]) i++;
    if (!owed[j][1]) j++;
  }
  return out;
}

/** The largest number of separate zero-sum groups among the open balances. */
function zeroGroups(open) {
  const n = open.length;
  const size = 1 << n;
  const total = new Array(size).fill(0);
  const count = new Array(size).fill(0);
  const from = new Array(size).fill(0);
  for (let mask = 1; mask < size; mask++) {
    const low = 31 - Math.clz32(mask & -mask);
    total[mask] = total[mask & (mask - 1)] + open[low][1];
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i) && (from[mask] === 0 || count[mask ^ (1 << i)] > count[from[mask]])) from[mask] = mask ^ (1 << i);
    }
    count[mask] = count[from[mask]] + (total[mask] === 0 ? 1 : 0);
  }
  // Walking back from everyone, each zero-sum set on the way closes a group.
  const groups = [];
  let end = size - 1;
  for (let mask = from[size - 1]; ; mask = from[mask]) {
    if (total[mask] === 0) {
      groups.push(open.filter((_, i) => (end ^ mask) & (1 << i)));
      end = mask;
    }
    if (!mask) break;
  }
  return groups;
}

/** The fewest transfers [{from, to, amount}] that bring every balance to zero. */
export function transfers(net) {
  const open = Object.entries(net).filter(([, v]) => v !== 0);
  if (!open.length) return [];
  const balanced = open.reduce((a, [, v]) => a + v, 0) === 0;
  const groups = balanced && open.length <= EXACT_LIMIT ? zeroGroups(open) : [open];
  return groups.flatMap(settleGroup).sort((a, b) => b.amount - a.amount || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

/** Records that `from` paid `to`. `amount` is in minor units of the home currency. */
export function settle(state, trip, { from, to, amount }, now = new Date()) {
  if (!(Number.isInteger(amount) && amount > 0) || from === to) return null;
  const settlement = { id: newId(), from, to, amount, currency: state.settings.home, at: now.toISOString() };
  trip.settlements = [...(trip.settlements ?? []), settlement];
  return settlement;
}

export function removeSettlement(trip, id) {
  trip.settlements = (trip.settlements ?? []).filter((s) => s.id !== id);
}

/**
 * The home currency changed. Settlements are restated in the new one; without a rate
 * they keep their own currency and are converted once one is known. `factor` is not
 * needed: each settlement knows its currency. Exact amounts are in the purchase's currency.
 */
export function convertSplits(state, factor) {
  const { home } = state.settings;
  for (const trip of state.trips) {
    for (const s of trip.settlements ?? []) {
      const amount = s.currency === home ? null : settlementMinor(state, s);
      if (amount !== null) Object.assign(s, { amount, currency: home });
    }
  }
}
