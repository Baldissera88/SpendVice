// Joining the records of two devices, forgetting old deletions, and leaving one record where two
// phones have written down the same payment.
//
// A replica is {records: Map of key → record, pruned, at}. `pruned` is the time of the newest
// deletion that has been forgotten, `at` when the replica was last brought up to date.
//
// A record is {u, v} or {u, d} and, beside them:
//   o   the devices that have it from their own recording
//   to  the id of the record it was folded into
//   t   when it was folded, for forgetting it
//   ch  field group → the stamp of the last time somebody changed it
//   x   when the user deleted it, where that is not the stamp itself
//   nf  the fingerprints of a deleted record, for a copy of it that arrives later
//   dt  [when, device] of that deletion by the deleting phone's clock; of two the earlier
// All of these only grow when two records are joined, whichever of the two holds.

import { merchantKey } from '../categories.js';
import { repeatOf, findTwin, foldPayment } from '../ingest.js';
import { sameRule } from '../rules.js';
import { samePrint } from '../prints.js';
import { timeOfStamp } from './clock.js';
import { text, canon, keyOf, idOf, childKey, collectionOf, parentKeyOf, siblingKey, GROUPS } from './replica.js';

export const TOMBSTONE_MS = 180 * 86_400_000;
const DAY_MS = 86_400_000;
const WINDOW_MS = 3 * 60 * 60 * 1000;
const REPEAT_MS = 2 * 60 * 1000;
const MANUAL_MS = 14 * DAY_MS;
const STATEMENT = 'statement';

export const replica = (records = new Map(), pruned = 0, at = 0) => ({ records, pruned, at });

const union = (a, b) => (a || b ? [...new Set([...(a ?? []), ...(b ?? [])])].sort() : undefined);
const later = (a = '', b = '') => (a > b ? a : b);

/** Which of two records of one key holds: the newer stamp, then a deletion, then the greater text. */
function newer(a, b) {
  if (a.u !== b.u) return a.u > b.u ? a : b;
  if (!!a.d !== !!b.d) return a.d ? a : b;
  // Nearly always the same record from two places: seen without sorting its keys.
  if (a.d || JSON.stringify(a.v) === JSON.stringify(b.v)) return a;
  return text(b.v) > text(a.v) ? b : a;
}

/** The stamp of a deletion by the user; a fold's own tombstone ('+') is none. */
const deletedAt = (r) => later(r.x, r.d && !r.u.endsWith('+') ? r.u : '');

function changed(a, b) {
  if (!a && !b) return undefined;
  const out = {};
  for (const key of Object.keys({ ...a, ...b }).sort()) out[key] = later(a?.[key], b?.[key]);
  return out;
}

/** Of two notes of a deletion the earlier one: it takes away the fewest copies. */
const first = (a, b) => (!a || !b ? a ?? b : a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? a : b);

export function join(a, b) {
  const win = newer(a, b);
  const other = win === a ? b : a;
  // A fold made from an older version of the record that holds: what somebody changed on the folded
  // copy is in that fold's value, and the copy itself is gone, so it is taken from there now.
  if (other.u.endsWith('+') && other.ch && !win.d && !other.d) {
    const v = { ...win.v };
    const ch = carry(v, win.ch, other.v, other.ch);
    // Stamped above, so that every device takes it, also one that does not do this.
    if (ch !== win.ch && text(v) !== text(win.v)) return join({ ...win, u: above(win.u), v: canon(v), ch }, other);
  }
  // The usual case: the other record has nothing to add.
  if (!other.d && !other.to && !other.t && !other.ch && !other.x && !other.nf && !other.dt && (other.o ?? []).every((d) => win.o?.includes(d))) return win;
  const o = union(a.o, b.o);
  const to = a.to && b.to ? (a.to < b.to ? a.to : b.to) : a.to ?? b.to;
  const t = Math.max(a.t ?? 0, b.t ?? 0);
  const ch = changed(a.ch, b.ch);
  let x = later(deletedAt(a), deletedAt(b));
  if (win.d && x === win.u) x = '';
  const nf = union(a.nf, b.nf);
  const dt = first(a.dt, b.dt);
  const out = {
    u: win.u,
    ...(win.d ? { d: true } : { v: win.v }),
    ...(o ? { o } : {}), ...(to ? { to } : {}), ...(t ? { t } : {}), ...(ch ? { ch } : {}), ...(x ? { x } : {}), ...(nf ? { nf } : {}), ...(dt ? { dt } : {}),
  };
  const meta = (r) => text([r.o, r.to, r.t, r.ch, r.x, r.nf, r.dt]);
  return meta(out) === meta(win) ? win : out;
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

/**
 * Forgets deletions older than 180 days, with what hung on the deleted record. `sent` is when this
 * device last exchanged: a deletion made since may never have reached the others, and is kept.
 */
export function prune(target, now, sent = Infinity) {
  const dropped = new Set();
  for (const [key, rec] of target.records) {
    if (!rec.d) continue;
    // A fold is as old as the day it was made, not as the record it took away.
    const age = Math.max(timeOfStamp(rec.u), rec.t ?? 0);
    if (now - age <= TOMBSTONE_MS || timeOfStamp(rec.u) > sent) continue;
    target.records.delete(key);
    dropped.add(key);
    target.pruned = Math.max(target.pruned, age);
  }
  if (!dropped.size) return dropped;
  for (const [key, rec] of target.records) {
    const parent = parentKeyOf(key);
    // Companions and splits hang on a trip as settle-ups do.
    const trip = !rec.d && (collectionOf(key) === 'people' || collectionOf(key) === 'splits') && rec.v?.tripId;
    if ((parent && dropped.has(parent)) || (trip && dropped.has(keyOf('trips', trip)))) {
      target.records.delete(key);
      dropped.add(key);
    }
  }
  return dropped;
}

// ---------- One record made of two ----------

// The stamps of what a fold writes: above the record it was made from and below every later
// change of it, and the same on every device that folds.
const above = (u) => `${u}+`;
const after = (a, b) => above(a > b ? a : b);
const apart = (a, b) => !!a.o?.length && !!b.o?.length && !a.o.some((d) => b.o.includes(d));
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The record without its value: deleted, and leading to `to`. */
const folded = (rec, to, env) => {
  const { v, d, ...meta } = rec;
  return { ...meta, u: above(rec.u), d: true, ...(to ? { to, t: env.now } : {}) };
};

/** Copies into `into` the field groups somebody changed in `from` after they were changed here. */
function carry(into, chInto, from, chFrom) {
  let any = false;
  const ch = { ...chInto };
  for (const [name, fields] of Object.entries(GROUPS)) {
    if (!(chFrom?.[name] > (ch[name] ?? ''))) continue;
    for (const field of fields) {
      if (from[field] === undefined) delete into[field];
      else into[field] = from[field];
    }
    ch[name] = chFrom[name];
    any = true;
  }
  return any ? ch : chInto;
}

/** Where a folded record ended up: the last of the chain. */
function target(records, key) {
  let at = key;
  for (let rec = records.get(at); rec?.to; rec = records.get(at)) {
    const next = siblingKey(at, rec.to);
    const there = records.get(next);
    // A survivor has the smaller id, or is one the person deleted: a chain always ends.
    if (!there || (next >= at && !(there.d && !there.to))) break;
    at = next;
  }
  return at;
}

/**
 * What was done to a record after another had taken its place, by a device that had not seen
 * that yet: changes are carried to the survivor, and so is a deletion.
 */
function follow(records, env) {
  for (const [key, rec] of records) {
    if (!rec.to) continue;
    const to = target(records, key);
    const kept = records.get(to);
    if (to === key || !kept) continue;
    if (!rec.d) {
      // Edited after it was folded. A deletion by the person wins over that.
      if (kept.d) {
        if (!kept.to && deletedAt(kept)) records.set(key, folded(rec, rec.to, env));
        continue;
      }
      const v = structuredClone(kept.v);
      const ch = carry(v, kept.ch, rec.v, rec.ch);
      for (const list of ['pkgs', 'mergedFrom', 'nf']) if (rec.v[list]) v[list] = union(v[list], rec.v[list]);
      if (text(v) !== text(kept.v)) records.set(to, { ...kept, v: canon(v), ...(ch ? { ch } : {}), u: after(kept.u, rec.u) });
      records.set(key, folded(rec, rec.to, env));
      continue;
    }
    const x = deletedAt(rec);
    if (!x || kept.d) continue;
    // Deleted on the phone that had only this copy. A survivor somebody has worked on since stays.
    const untouched = Object.values(kept.ch ?? {}).every((u) => u < x);
    if (untouched && (kept.u < x || kept.u.endsWith('+'))) {
      const { v, ...meta } = kept;
      records.set(to, {
        ...meta, d: true, u: after(kept.u, x), x: later(meta.x, x), t: env.now,
        ...(v.nf ? { nf: union(meta.nf, v.nf) } : {}), ...(rec.dt ? { dt: rec.dt } : {}),
      });
    }
  }
}

/**
 * A record the person deleted takes the other phone's copy of the same notification with it, also
 * one that arrives later: that copy is folded into the deleted one. Only a copy that was there
 * when the person deleted: posted no later than that, close to the deleted one's own posting
 * time, and not recorded by the phone that deleted. At most one from each phone.
 */
function takeCopies(records, collection, env) {
  const gone = [];
  for (const [key, rec] of records) {
    if (rec.d && !rec.to && rec.nf && rec.dt && deletedAt(rec) && collectionOf(key) === collection) gone.push(key);
  }
  if (!gone.length) return;
  const prints = new Map();
  for (const one of liveList(records, collection)) {
    for (const print of one.v.nf ?? []) {
      const hash = print.split('.')[0];
      if (!prints.has(hash)) prints.set(hash, []);
      prints.get(hash).push({ one, print });
    }
  }
  const minute = (print) => parseInt(print.split('.')[1], 36);
  for (const key of gone.sort(order)) {
    for (;;) {
      const tomb = records.get(key);
      const [when, by] = tomb.dt;
      let best = null;
      for (const mine of tomb.nf) {
        for (const { one, print } of prints.get(mine.split('.')[0]) ?? []) {
          if (one.dead || !apart(tomb, one) || one.o.includes(by) || !samePrint(mine, print)) continue;
          // Posted after the deletion: another payment, whatever its words.
          if (one.at > when || minute(print) > Math.floor(when / 60_000)) continue;
          const gap = Math.abs(minute(mine) - minute(print));
          if (!best || gap < best.gap || (gap === best.gap && one.id < best.one.id)) best = { one, gap };
        }
      }
      if (!best) break;
      best.one.dead = true;
      const rec = records.get(best.one.key);
      const o = union(tomb.o, rec.o);
      records.set(best.one.key, { ...folded(rec, idOf(key), env), o, nf: union(rec.nf, rec.v.nf) });
      records.set(key, { ...tomb, o });
    }
  }
}

/** What hangs on a folded purchase or names it: moved to the survivor, whenever it arrives. */
function repoint(records) {
  const moved = new Map();
  for (const [key, rec] of records) {
    const collection = collectionOf(key);
    if (rec.d && rec.to && (collection === 'purchases' || collection === 'cash')) {
      const to = target(records, key);
      if (to !== key) moved.set(idOf(key), idOf(to));
    }
  }
  if (!moved.size) return;
  const move = (id) => moved.get(id) ?? id;
  const put = (key, rec) => {
    const have = records.get(key);
    const u = above(rec.u);
    if (!have || (!have.to && have.u < u)) records.set(key, { ...rec, u });
  };
  for (const [key, rec] of [...records]) {
    if (rec.to) continue;
    const collection = collectionOf(key);
    if (collection === 'refunds') {
      const to = moved.get(idOf(parentKeyOf(key)));
      if (to) put(childKey('refunds', to, idOf(key).split('\u001f')[1]), rec);
    } else if (collection === 'splits') {
      const to = moved.get(idOf(key));
      if (to) put(keyOf('splits', to), rec);
    } else if (rec.d) {
      continue;
    } else if (collection === 'cash' && moved.has(rec.v.feeId)) {
      records.set(key, { ...rec, v: canon({ ...rec.v, feeId: move(rec.v.feeId) }), u: above(rec.u) });
    } else if (collection === 'known' && moved.has(rec.v?.purchaseId)) {
      records.set(key, { ...rec, v: canon({ ...rec.v, purchaseId: move(rec.v.purchaseId) }), u: above(rec.u) });
    } else if (collection === 'files') {
      const list = (ids) => ids?.map(move);
      const changes = (items) => items?.map((c) => ({ ...c, id: move(c.id) }));
      const v = canon({
        ...rec.v, ids: list(rec.v.ids), matched: changes(rec.v.matched), cashIds: list(rec.v.cashIds), cashMatched: changes(rec.v.cashMatched),
      });
      if (text(v) !== text(rec.v)) records.set(key, { ...rec, v, u: above(rec.u) });
    }
  }
}

// ---------- The same payment on two phones ----------

const isRow = (id) => String(id).startsWith('stmt-');
/** Made before notifications were fingerprinted, or not from one. */
const unmarked = (v) => !v.nf?.length;
const fromRow = (v) => !!v.mergedFrom?.some(isRow);

/** Whether one of the two is the joining device's own; without `self` it is not asked. */
const joins = (env, a, b) => !env.self || !!(a.o?.includes(env.self) || b.o?.includes(env.self));

/** How two purchases are the same payment by ingest.js's rules for one phone, or null. */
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

/**
 * Pairs of records that are one, the surest and closest first: a shared notification or
 * statement row, else the same fingerprint, close enough for its text (prints.js). Where one of
 * the two has no fingerprint, and only while a device joins for the first time, `check` decides,
 * and only between a record of that device and one from the copies: what is in the copies already
 * has been seen to.
 */
function pairsOf(list, check, env) {
  const pairs = [];
  const items = new Map();
  const prints = new Map();
  for (const one of list) {
    for (const item of one.v.mergedFrom ?? []) {
      const first = items.get(item);
      if (first && first !== one) pairs.push({ rank: 0, gap: 0, a: first, b: one });
      else items.set(item, one);
    }
    for (const print of one.v.nf ?? []) {
      const [hash, minute] = print.split('.');
      if (!prints.has(hash)) prints.set(hash, []);
      prints.get(hash).push({ one, print, time: parseInt(minute, 36) * 60_000 });
    }
  }
  for (const same of prints.values()) {
    same.sort((a, b) => a.time - b.time || order(a.one.id, b.one.id));
    for (let i = 0; i < same.length; i++) {
      for (let j = i + 1; j < same.length && same[j].time - same[i].time <= DAY_MS; j++) {
        const [a, b] = [same[i].one, same[j].one];
        if (apart(a, b) && a.v.kind === b.v.kind && samePrint(same[i].print, same[j].print)) pairs.push({ rank: 1, gap: same[j].time - same[i].time, a, b });
      }
    }
  }
  if (env.legacy) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length && list[j].at - a.at <= WINDOW_MS; j++) {
        const b = list[j];
        if (!(unmarked(a.v) || unmarked(b.v)) || (fromRow(a.v) && fromRow(b.v))) continue;
        // A withdrawal's fee goes with its withdrawal (cash()), never by looking alike.
        if (!joins(env, a, b) || a.id.startsWith('fee-') || b.id.startsWith('fee-')) continue;
        if (apart(a, b) && check(a, b)) pairs.push({ rank: 2, gap: b.at - a.at, a, b });
      }
    }
  }
  return pairs.sort((p, q) => p.rank - q.rank || p.gap - q.gap || order(p.a.id, q.a.id) || order(p.b.id, q.b.id));
}

function liveList(records, collection) {
  const out = [];
  for (const [key, rec] of records) {
    // One that was folded before has been seen to by follow(). Still here, it is a record of its
    // own again: what it was folded into is gone without the person having deleted it.
    if (rec.d || collectionOf(key) !== collection) continue;
    out.push({ key, id: idOf(key), v: rec.v, u: rec.u, o: rec.o, at: Date.parse(rec.v.at) });
  }
  return out.sort((a, b) => a.at - b.at || order(a.id, b.id));
}

/** Runs `make(winner, loser, value)` on every pair that is one; the winner has the smaller id. */
function foldPairs(records, list, check, env, make) {
  let count = 0;
  for (const { rank, a, b } of pairsOf(list, check, env)) {
    if (a.dead || b.dead || (rank > 0 && !apart(a, b))) continue;
    const [win, lose] = order(a.id, b.id) < 0 ? [a, b] : [b, a];
    const mine = records.get(win.key);
    const theirs = records.get(lose.key);
    const value = structuredClone(mine.v);
    make(win, lose, value);
    // What somebody changed on either copy before this wins over the other's untouched field.
    carry(value, mine.ch, theirs.v, theirs.ch);
    const ch = changed(mine.ch, theirs.ch);
    const stamp = above(mine.u);
    const o = union(mine.o, theirs.o);
    const v = canon(value);
    lose.dead = true;
    Object.assign(win, { v, u: stamp, o });
    records.set(win.key, { ...mine, u: stamp, v, ...(o ? { o } : {}), ...(ch ? { ch } : {}) });
    records.set(lose.key, folded(theirs, win.id, env));
    count++;
  }
  return count;
}

function purchases(records, env) {
  const check = (a, b) => alike(a, b, env);
  return foldPairs(records, liveList(records, 'purchases'), check, env, (win, lose, p) => {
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
    if (p.nf || other.nf) p.nf = union(p.nf, other.nf);
    // What somebody chose or wrote is kept; of two choices the later one.
    if (win.v.catManual && lose.v.catManual && lose.u > win.u) p.category = lose.v.category;
    if (other.note && lose.u > win.u) p.note = other.note;
    if (other.paidWith) p.paidWith = other.paidWith;
    if (other.verified) p.verified = true;
    if (!p.rule && other.rule) p.rule = other.rule;
    // A refund in the other currency keeps its share of the purchase.
    if (other.currency === p.currency || !(other.amount > 0)) return;
    for (const [key, rec] of [...records]) {
      if (rec.d || collectionOf(key) !== 'refunds' || parentKeyOf(key) !== lose.key || !(rec.v.of > 0)) continue;
      const next = childKey('refunds', win.id, rec.v.id);
      const of = Math.round((rec.v.of / other.amount) * p.amount * 100) / 100;
      if (!records.has(next)) records.set(next, { ...rec, v: canon({ ...rec.v, of }), u: above(rec.u) });
    }
  });
}

/** One withdrawal told to both phones: otherwise the wallet holds the money twice. */
function cash(records, env) {
  const same = (a, b) => {
    const x = a.v;
    const y = b.v;
    return x.source === 'atm' && y.source === 'atm' && x.amount > 0 && x.amount === y.amount && x.currency === y.currency
      && Math.abs(a.at - b.at) <= (x.pkg === y.pkg ? REPEAT_MS : WINDOW_MS);
  };
  return foldPairs(records, liveList(records, 'cash'), same, env, (win, lose, e) => {
    for (const list of ['mergedFrom', 'nf']) if (win.v[list] || lose.v[list]) e[list] = union(win.v[list], lose.v[list]);
    if (!e.place && lose.v.place) e.place = lose.v.place;
    if (!lose.v.feeId || lose.v.feeId === e.feeId) return;
    const key = keyOf('purchases', lose.v.feeId);
    const fee = records.get(key);
    if (!e.feeId) Object.assign(e, { feeId: lose.v.feeId, fee: lose.v.fee });
    else if (fee && !fee.d) records.set(key, folded(fee, e.feeId, env));
  });
}

const sharePrint = (a, b) => (a.nf ?? []).some((x) => (b.nf ?? []).some((y) => samePrint(x, y)));

const sameMoney = (a, b) => a.currency === b.currency && Math.abs(Math.abs(a.amount) - Math.abs(b.amount)) < 0.005;
const sameShop = (a, b) => !a.merchant || !b.merchant || merchantKey(a.merchant) === merchantKey(b.merchant);

/** One refund told to two phones, under one purchase or as an entry of its own on one of them. */
function refunds(records, env) {
  const byParent = new Map();
  for (const [key, rec] of records) {
    if (rec.d || rec.to || collectionOf(key) !== 'refunds') continue;
    const parent = parentKeyOf(key);
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push({ key, id: rec.v.id, v: rec.v, u: rec.u, o: rec.o });
  }
  const names = (r) => [r.id, ...(r.also ?? [])];
  const near = (a, b) => {
    if (!env.legacy || (a.nf && b.nf) || !sameMoney(a, b) || !sameShop(a, b)) return false;
    // Typed by hand on both: two entries.
    if (a.source === 'manual' && b.source === 'manual') return false;
    const manual = a.source === 'manual' || b.source === 'manual';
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
        if (!shared && !(apart(a, b) && (sharePrint(a.v, b.v) || (joins(env, a, b) && near(a.v, b.v))))) continue;
        const mine = records.get(a.key);
        const theirs = records.get(b.key);
        const o = union(a.o, b.o);
        const also = union(a.v.also, names(b.v)).filter((id) => id !== a.id);
        const v = canon({
          ...a.v, ...(also.length ? { also } : {}), ...(a.v.nf || b.v.nf ? { nf: union(a.v.nf, b.v.nf) } : {}),
          ...(a.v.source === 'manual' && b.v.source !== 'manual' ? { source: b.v.source, pkg: b.v.pkg } : {}),
        });
        Object.assign(a, { v, u: above(a.u), o });
        b.dead = true;
        records.set(a.key, { ...mine, u: a.u, v, ...(o ? { o } : {}) });
        records.set(b.key, folded(theirs, a.id, env));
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
        || (apart(entry, rec) && (sharePrint(r, entry.v)
          || (env.legacy && joins(env, rec, entry) && !(r.nf && entry.v.nf) && !fromRow(entry.v) && sameMoney(r, entry.v) && sameShop(r, entry.v)
            && Math.abs(Date.parse(r.at) - entry.at) <= WINDOW_MS)));
    });
    if (!hit || records.get(parentKeyOf(hit.key))?.d !== undefined) continue;
    const also = union(hit.rec.v.also, entry.v.mergedFrom).filter((id) => id !== hit.rec.v.id);
    const nf = union(hit.rec.v.nf, entry.v.nf);
    hit.rec = {
      ...hit.rec, u: above(hit.rec.u), o: union(hit.rec.o, entry.o),
      v: canon({ ...hit.rec.v, ...(also.length ? { also } : {}), ...(nf ? { nf } : {}) }),
    };
    records.set(hit.key, hit.rec);
    records.set(entry.key, folded(records.get(entry.key), null, env));
    count++;
  }
  return count;
}

/** A settle-up written down on both phones within a day is one payment between two people. */
function settlements(records, env) {
  const list = [];
  for (const [key, rec] of records) if (!rec.d && !rec.to && collectionOf(key) === 'settlements') list.push({ key, rec });
  list.sort((a, b) => order(a.key, b.key));
  const same = (a, b) => parentKeyOf(a.key) === parentKeyOf(b.key) && a.rec.v.from === b.rec.v.from && a.rec.v.to === b.rec.v.to
    && a.rec.v.amount === b.rec.v.amount && a.rec.v.currency === b.rec.v.currency
    && Math.abs(Date.parse(a.rec.v.at) - Date.parse(b.rec.v.at)) <= DAY_MS;
  return fold(records, list, same, (kept, one) => folded(one.rec, kept.rec.v.id, env));
}

/** Goals for one subject and formats that are the same, made on two devices: the app allows one. */
function doubles(records, env, collection, same, keep) {
  const list = [];
  for (const [key, rec] of records) if (!rec.d && collectionOf(key) === collection) list.push({ key, rec });
  list.sort(keep);
  // The survivor stays of its own device only: one that is changed again where it was folded comes
  // back, and is folded once more instead of standing beside the other.
  return fold(records, list, (a, b) => same(a.rec.v, b.rec.v), (kept, one) => folded(one.rec, null, env), false);
}

function fold(records, list, same, gone, both = true) {
  const kept = [];
  let count = 0;
  for (const one of list) {
    const first = kept.find((k) => apart(k.rec, one.rec) && same(k, one));
    if (!first) {
      kept.push(one);
      continue;
    }
    first.rec = { ...first.rec, u: above(first.rec.u), ...(both ? { o: union(first.rec.o, one.rec.o) } : {}) };
    records.set(first.key, first.rec);
    records.set(one.key, gone(first, one));
    count++;
  }
  return count;
}

/**
 * Leaves one record where two devices wrote down the same thing. Changes target.records and
 * returns how many were folded away. `env` is {settings: {home, feePct}, rates, merchantCategory,
 * now, legacy, self}. The survivor is the record with the smaller id, on every device.
 */
export function unify(replicaOf, env) {
  const { records } = replicaOf;
  const state = { now: Date.now(), ...env, purchases: [] };
  follow(records, state);
  takeCopies(records, 'purchases', state);
  takeCopies(records, 'cash', state);
  let count = purchases(records, state) + cash(records, state);
  repoint(records);
  count += refunds(records, state)
    + settlements(records, state)
    + doubles(records, state, 'goals', (a, b) => a.kind === b.kind && a.category === b.category,
      (a, b) => order(b.rec.u, a.rec.u) || order(a.key, b.key))
    + doubles(records, state, 'rules', sameRule, (a, b) => order(a.key, b.key));
  return count;
}
