// Joining the records of two devices, forgetting old deletions, and leaving one record where two
// phones have written down the same payment.
//
// A replica is {records: Map of key → record, pruned, at}. `pruned` is the time of the newest
// deletion that has been forgotten, `at` when the replica was last brought up to date.

import { merchantKey } from '../categories.js';
import { repeatOf, findTwin, foldPayment } from '../ingest.js';
import { sameRule } from '../rules.js';
import { timeOfStamp } from './clock.js';
import { text, canon, keyOf, idOf, childKey, collectionOf, parentKeyOf } from './replica.js';

export const TOMBSTONE_MS = 180 * 86_400_000;
const WINDOW_MS = 3 * 60 * 60 * 1000;
const REPEAT_MS = 2 * 60 * 1000;
const MANUAL_MS = 14 * 86_400_000;
const STATEMENT = 'statement';

export const replica = (records = new Map(), pruned = 0, at = 0) => ({ records, pruned, at });

const union = (a, b) => (a || b ? [...new Set([...(a ?? []), ...(b ?? [])])].sort() : undefined);

/** Which of two records of one key holds: the newer stamp, then a deletion, then the greater text. */
function newer(a, b) {
  if (a.u !== b.u) return a.u > b.u ? a : b;
  if (!!a.d !== !!b.d) return a.d ? a : b;
  return !a.d && text(b.v) > text(a.v) ? b : a;
}

function join(a, b) {
  const win = newer(a, b);
  const o = union(a.o, b.o);
  if (!o || (win.o && win.o.length === o.length)) return win;
  return { ...win, o };
}

/**
 * A replica that was last up to date before the other forgot a deletion may still hold what was
 * deleted: what it had then and the other does not know is not taken from it.
 */
export function current(mine, other) {
  if (!mine.at || mine.at >= other.pruned) return mine.records;
  return new Map([...mine.records].filter(([key, rec]) => other.records.has(key) || timeOfStamp(rec.u) > mine.at));
}

/** Deterministic, commutative, associative and idempotent. Neither argument is changed. */
export function merge(a, b) {
  const out = new Map(current(a, b));
  for (const [key, rec] of current(b, a)) {
    const have = out.get(key);
    out.set(key, have ? join(have, rec) : rec);
  }
  return replica(out, Math.max(a.pruned, b.pruned), Math.max(a.at, b.at));
}

/** Forgets deletions older than 180 days, with what hung on the deleted record. */
export function prune(target, now) {
  const dropped = new Set();
  for (const [key, rec] of target.records) {
    if (!rec.d || now - timeOfStamp(rec.u) <= TOMBSTONE_MS) continue;
    target.records.delete(key);
    dropped.add(key);
    target.pruned = Math.max(target.pruned, timeOfStamp(rec.u));
  }
  if (!dropped.size) return dropped;
  for (const key of target.records.keys()) {
    const parent = parentKeyOf(key);
    if (parent && dropped.has(parent)) {
      target.records.delete(key);
      dropped.add(key);
    }
  }
  return dropped;
}

// ---------- The same payment on two phones ----------

/** The stamp of a record made from two: above both, and the same on every device that makes it. */
const after = (a, b) => `${a > b ? a : b}+`;
const apart = (a, b) => !!a.o?.length && !!b.o?.length && !a.o.some((d) => b.o.includes(d));
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** How two purchases are the same payment, by ingest.js's rules for one phone, or null. */
function alike(a, b, env) {
  const x = a.v;
  const y = b.v;
  const gap = Math.abs(a.at - b.at);
  if (x.kind === 'refund' || y.kind === 'refund') {
    return x.kind === y.kind && gap <= REPEAT_MS && x.currency === y.currency && x.amount === y.amount
      && merchantKey(x.merchant) === merchantKey(y.merchant) ? 'repeat' : null;
  }
  if (!x.source || !y.source || x.source.pkg === STATEMENT || y.source.pkg === STATEMENT) return null;
  const sameMoney = x.currency === y.currency && Math.abs(x.amount - y.amount) < 0.005;
  // Before anything costly: different money only matches between a home amount and a foreign one.
  if (!sameMoney && x.currency !== env.settings.home && y.currency !== env.settings.home) return null;
  env.purchases = [x];
  if (repeatOf(y, env)) return 'repeat';
  // The same notice of one app, read by both phones, without a shop name.
  if (sameMoney && gap <= REPEAT_MS && !merchantKey(x.merchant) && !merchantKey(y.merchant)
    && x.pkgs.some((pkg) => y.pkgs.includes(pkg))) return 'repeat';
  return findTwin(y, env)?.kind ?? null;
}

/** Pairs of records that may be one, the surest and closest first. */
function pairsOf(list, check) {
  const pairs = [];
  const items = new Map();
  for (const one of list) {
    for (const item of one.v.mergedFrom ?? []) {
      const first = items.get(item);
      // One notification or statement row can only be one payment.
      if (first && first !== one) pairs.push({ rank: 0, gap: 0, a: first, b: one });
      else items.set(item, one);
    }
  }
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    for (let j = i + 1; j < list.length && list[j].at - a.at <= WINDOW_MS; j++) {
      const b = list[j];
      if (apart(a, b) && check(a, b)) pairs.push({ rank: 1, gap: b.at - a.at, a, b });
    }
  }
  return pairs.sort((p, q) => p.rank - q.rank || p.gap - q.gap || order(p.a.id, q.a.id) || order(p.b.id, q.b.id));
}

function liveList(records, collection) {
  const out = [];
  for (const [key, rec] of records) {
    if (rec.d || collectionOf(key) !== collection) continue;
    out.push({ key, id: idOf(key), v: rec.v, u: rec.u, o: rec.o, at: Date.parse(rec.v.at) });
  }
  return out.sort((a, b) => a.at - b.at || order(a.id, b.id));
}

/** Runs `fold(winner, loser, kind)` on every pair that is one; the winner has the smaller id. */
function foldPairs(records, list, check, fold) {
  let folded = 0;
  for (const { rank, a, b } of pairsOf(list, check)) {
    if (a.dead || b.dead || (rank === 1 && !apart(a, b))) continue;
    const [win, lose] = order(a.id, b.id) < 0 ? [a, b] : [b, a];
    const stamp = after(win.u, lose.u);
    const o = union(win.o, lose.o);
    const v = canon(fold(win, lose, stamp));
    lose.dead = true;
    Object.assign(win, { v, u: stamp, o });
    records.set(win.key, { u: stamp, v, ...(o ? { o } : {}) });
    records.set(lose.key, { u: stamp, d: true, ...(o ? { o } : {}) });
    folded++;
  }
  return folded;
}

/** Points the records that named a purchase which was folded away at the one that is left. */
function repoint(records, moved) {
  if (!moved.size) return;
  for (const [key, rec] of [...records]) {
    if (rec.d) continue;
    const collection = collectionOf(key);
    if (collection === 'refunds') {
      const parent = idOf(parentKeyOf(key));
      const to = moved.get(parent);
      if (!to) continue;
      const next = childKey('refunds', to.id, rec.v.id);
      if (records.has(next)) continue;
      const share = to.currency !== to.was.currency && to.was.amount > 0 && rec.v.of > 0
        ? { of: Math.round((rec.v.of / to.was.amount) * to.amount * 100) / 100 } : {};
      records.set(next, { ...rec, v: canon({ ...rec.v, ...share }), u: after(rec.u, to.stamp) });
    } else if (collection === 'splits') {
      const to = moved.get(idOf(key));
      if (to && !records.has(keyOf('splits', to.id))) records.set(keyOf('splits', to.id), { ...rec, u: after(rec.u, to.stamp) });
    } else if (collection === 'cash' || collection === 'known') {
      const field = collection === 'cash' ? 'feeId' : 'purchaseId';
      const to = moved.get(rec.v?.[field]);
      if (to) records.set(key, { ...rec, v: canon({ ...rec.v, [field]: to.id }), u: after(rec.u, to.stamp) });
    }
  }
}

function purchases(records, env) {
  const moved = new Map();
  const count = foldPairs(records, liveList(records, 'purchases'), (a, b) => alike(a, b, env), (win, lose, stamp) => {
    const p = structuredClone(win.v);
    const other = structuredClone(lose.v);
    p.pkgs ??= [];
    p.mergedFrom ??= [];
    other.pkgs ??= [];
    other.mergedFrom ??= [];
    const kind = alike(win, lose, env) ?? 'equal';
    if (p.kind === 'refund') p.mergedFrom = union(p.mergedFrom, other.mergedFrom);
    else foldPayment(p, other, kind, env);
    // The same text whichever of the three met first.
    p.pkgs = union(p.pkgs, other.pkgs);
    p.mergedFrom = union(p.mergedFrom, other.mergedFrom);
    // What somebody chose or wrote is kept; of two choices the later one.
    if (win.v.catManual && lose.v.catManual && lose.u > win.u) p.category = lose.v.category;
    if (other.note && lose.u > win.u) p.note = other.note;
    if (other.paidWith) p.paidWith = other.paidWith;
    if (other.verified) p.verified = true;
    if (!p.rule && other.rule) p.rule = other.rule;
    moved.set(lose.id, { id: win.id, stamp, currency: p.currency, amount: p.amount, was: lose.v });
    return p;
  });
  // A purchase folded into one that was folded itself leads to the last.
  for (const to of moved.values()) while (moved.has(to.id)) to.id = moved.get(to.id).id;
  repoint(records, moved);
  return count;
}

/** One withdrawal told to both phones: otherwise the wallet holds the money twice. */
function cash(records) {
  const list = liveList(records, 'cash');
  const same = (a, b) => {
    const x = a.v;
    const y = b.v;
    return x.source === 'atm' && y.source === 'atm' && x.amount > 0 && x.amount === y.amount && x.currency === y.currency
      && Math.abs(a.at - b.at) <= (x.pkg === y.pkg ? REPEAT_MS : WINDOW_MS);
  };
  return foldPairs(records, list, same, (win, lose, stamp) => {
    const e = { ...win.v, mergedFrom: union(win.v.mergedFrom, lose.v.mergedFrom) };
    if (!e.place && lose.v.place) e.place = lose.v.place;
    if (lose.v.feeId && lose.v.feeId !== e.feeId) {
      const key = keyOf('purchases', lose.v.feeId);
      const fee = records.get(key);
      if (!e.feeId) Object.assign(e, { feeId: lose.v.feeId, fee: lose.v.fee });
      else if (fee && !fee.d) records.set(key, { u: after(fee.u, stamp), d: true, ...(fee.o ? { o: fee.o } : {}) });
    }
    return e;
  });
}

/** One refund told to two phones, under one purchase or as an entry of its own on one of them. */
function refunds(records) {
  const byParent = new Map();
  for (const [key, rec] of records) {
    if (rec.d || collectionOf(key) !== 'refunds') continue;
    const parent = parentKeyOf(key);
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push({ key, id: rec.v.id, v: rec.v, u: rec.u, o: rec.o });
  }
  const names = (r) => [r.id, ...(r.also ?? [])];
  const sameMoney = (a, b) => a.currency === b.currency && Math.abs(Math.abs(a.amount) - Math.abs(b.amount)) < 0.005;
  const near = (a, b) => {
    if (!sameMoney(a, b)) return false;
    if (a.merchant && b.merchant && merchantKey(a.merchant) !== merchantKey(b.merchant)) return false;
    const manual = (a.source === 'manual') !== (b.source === 'manual');
    return Math.abs(Date.parse(a.at) - Date.parse(b.at)) <= (manual ? MANUAL_MS : WINDOW_MS);
  };
  let count = 0;
  for (const list of byParent.values()) {
    list.sort((a, b) => order(a.id, b.id));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length && !list[i].dead; j++) {
        const a = list[i];
        const b = list[j];
        if (b.dead) continue;
        const shared = names(a.v).some((id) => names(b.v).includes(id));
        if (!shared && !(apart(a, b) && near(a.v, b.v))) continue;
        const stamp = after(a.u, b.u);
        const o = union(a.o, b.o);
        const also = union(a.v.also, names(b.v)).filter((id) => id !== a.id);
        const v = canon({ ...a.v, ...(also.length ? { also } : {}), ...(a.v.source === 'manual' && b.v.source !== 'manual' ? { source: b.v.source, pkg: b.v.pkg } : {}) });
        Object.assign(a, { v, u: stamp, o });
        b.dead = true;
        records.set(a.key, { u: stamp, v, ...(o ? { o } : {}) });
        records.set(b.key, { u: stamp, d: true, ...(o ? { o } : {}) });
        count++;
      }
    }
  }
  // Money back that one phone could place on a purchase and the other could not.
  const told = [];
  for (const [key, rec] of records) if (!rec.d && collectionOf(key) === 'refunds') told.push({ key, rec });
  for (const entry of liveList(records, 'purchases')) {
    if (entry.v.kind !== 'refund') continue;
    const hit = told.find(({ rec }) => {
      const r = rec.v;
      return names(r).some((id) => entry.v.mergedFrom?.includes(id))
        || (apart(entry, rec) && sameMoney(r, entry.v) && Math.abs(Date.parse(r.at) - entry.at) <= WINDOW_MS
          && (!r.merchant || !entry.v.merchant || merchantKey(r.merchant) === merchantKey(entry.v.merchant)));
    });
    if (!hit || records.get(parentKeyOf(hit.key))?.d !== undefined) continue;
    const stamp = after(entry.u, hit.rec.u);
    const also = union(hit.rec.v.also, entry.v.mergedFrom).filter((id) => id !== hit.rec.v.id);
    hit.rec = { ...hit.rec, u: stamp, o: union(hit.rec.o, entry.o), v: canon({ ...hit.rec.v, ...(also.length ? { also } : {}) }) };
    records.set(hit.key, hit.rec);
    records.set(entry.key, { u: stamp, d: true, ...(entry.o ? { o: entry.o } : {}) });
    count++;
  }
  return count;
}

/** Goals for one subject and formats that are the same, made on two devices: the app allows one. */
function doubles(records, collection, same, keep) {
  const list = [];
  for (const [key, rec] of records) if (!rec.d && collectionOf(key) === collection) list.push({ key, rec });
  list.sort(keep);
  const kept = [];
  let count = 0;
  for (const one of list) {
    const first = kept.find((k) => apart(k.rec, one.rec) && same(k.rec.v, one.rec.v));
    if (!first) {
      kept.push(one);
      continue;
    }
    const stamp = after(first.rec.u, one.rec.u);
    first.rec = { ...first.rec, u: stamp, o: union(first.rec.o, one.rec.o) };
    records.set(first.key, first.rec);
    records.set(one.key, { u: stamp, d: true, ...(one.rec.o ? { o: one.rec.o } : {}) });
    count++;
  }
  return count;
}

/**
 * Leaves one record where two devices wrote down the same thing. Changes target.records and
 * returns how many were folded away. `env` is {settings: {home, feePct}, rates, merchantCategory}.
 * The survivor is the record with the smaller id, on every device.
 */
export function unify(target, env) {
  const { records } = target;
  const state = { ...env, purchases: [] };
  return purchases(records, state)
    + cash(records)
    + refunds(records)
    + doubles(records, 'goals', (a, b) => a.kind === b.kind && a.category === b.category,
      (a, b) => order(b.rec.u, a.rec.u) || order(a.key, b.key))
    + doubles(records, 'rules', sameRule, (a, b) => order(a.key, b.key));
}
