// Change detection. The shadow is the records as of the last stamp pass, with the signature each
// record has in the state. A pass compares the state with it and stamps what changed or
// disappeared, so that no place that changes the state has to say so. It is kept in its own
// database, not in the state and not in backups.

import { createClock, stampOf, nextAfter } from './clock.js';
import {
  project, signature, recordSignature, snapshot, collectionOf, idOf, keyOf, parentKeyOf, fieldsOf, sameFields, text, GROUPS,
} from './replica.js';
import { mayWrite } from '../tab.js';

/** What is kept beside a record's stamp and value (merge.js). */
const kept = (rec) => {
  if (!rec) return {};
  const { u, v, d, ...rest } = rec;
  return rest;
};

/** The field groups of a purchase or cash entry that somebody changed, stamped with `u`. */
function changes(rec, v, u) {
  const stated = (x, field) => (field === 'money'
    ? [x.amount, x.currency, x.counted, x.homeSource === 'bank' || x.homeSource === 'manual' ? x.home : null]
    : field === 'category' ? [x.catManual ? x.category : null, !!x.catManual] : GROUPS[field].map((f) => x[f] ?? null));
  const ch = { ...rec.ch };
  for (const field of Object.keys(GROUPS)) if (text(stated(rec.v, field)) !== text(stated(v, field))) ch[field] = u;
  return Object.keys(ch).length ? ch : undefined;
}

/** Whether the budget figures of a materialised record were converted from another currency. */
function converted(key, value, rec, state) {
  const typedIn = rec?.v?.hc;
  if (!typedIn || typedIn === state.settings.home) return false;
  if (key === '=/monthBudget') return !state.settings.budgetCheck;
  const collection = collectionOf(key);
  return (collection === 'goals' && !value.check) || (collection === 'trips' && !value.check && !!(value.budget || value.dailyBudget));
}

export function createShadow({ device, now = Date.now, rows = [], clock: last = null }) {
  let self = device;
  let clock = createClock({ device, now, last });
  /** A new stamp, above the one it replaces even when that one came from a clock far ahead. */
  const next = (previous) => {
    const u = clock.tick();
    return previous && previous >= u ? nextAfter(previous, self) : u;
  };
  const records = new Map();
  /** key → the signature in the state; only for records that are in the state. */
  const seen = new Map();
  /** Keys whose row has to be written again. */
  const dirty = new Set();
  // Purchases are nearly all there is, and a save changes one: what was compared last time is kept
  // field by field, so that the others cost no text. id → {fields, pass}.
  const known = new Map();
  let pass = 0;
  // Until a pass has seen every purchase, a missing one is looked for among all the signatures.
  let whole = true;
  const forgetFields = () => {
    known.clear();
    whole = true;
  };
  for (const [key, { s, ...rec }] of rows) {
    if (s !== undefined) seen.set(key, s);
    // A row without a stamp only says what the state holds (baseline).
    if (!rec.u) continue;
    records.set(key, rec);
    clock.observe(rec.u);
  }

  return {
    get clock() {
      return clock;
    },
    records,
    seen,

    /** The device has a new id: stamps are its own from here on. */
    rename(id) {
      self = id;
      clock = createClock({ device: id, now, last: clock.state() });
    },

    /**
     * Takes `state` as what is there, stamping nothing: after a restore, so that only what is
     * done from here on counts as a change. The records stay as they are.
     */
    baseline(state) {
      forgetFields();
      for (const key of records.keys()) dirty.add(key);
      for (const key of seen.keys()) dirty.add(key);
      seen.clear();
      for (const [key, value] of project(state)) {
        seen.set(key, signature(key, value, state.settings.home));
        dirty.add(key);
      }
      for (const p of state.purchases) known.set(p.id, { fields: fieldsOf(p), pass });
      whole = false;
    },

    /**
     * Whether everything noted at the last pass is in `state` still, unchanged. More may be there,
     * but nothing that is known as deleted: that came back with a restore.
     */
    holds(state) {
      const items = project(state);
      const { home } = state.settings;
      return [...seen].every(([key, s]) => items.has(key) && signature(key, items.get(key), home) === s)
        && [...items.keys()].every((key) => seen.has(key) || !records.get(key)?.d);
    },

    /**
     * Stamps what differs from the last pass. Returns how many records changed. `touched` is given
     * while a choice is pending: it collects the keys changed since baseline().
     */
    stamp(state, touched = null) {
      const items = project(state, false);
      const { home } = state.settings;
      let changed = 0;
      const compare = (key, value) => {
        const s = signature(key, value, home);
        if (seen.get(key) === s) return;
        seen.set(key, s);
        dirty.add(key);
        const rec = records.get(key);
        // Already what the record says, as after a save that was not noted here.
        if (!touched && rec && !rec.d && recordSignature(key, rec.v) === s) return;
        touched?.add(key);
        const u = next(rec?.u);
        const v = snapshot(key, value, home);
        const collection = collectionOf(key);
        const ch = rec && !rec.d && (collection === 'purchases' || collection === 'cash') ? changes(rec, v, u) : rec?.ch;
        records.set(key, { ...kept(rec), u, v, o: rec?.o ?? [self], ...(ch ? { ch } : {}) });
        changed++;
      };
      // Notification or row id → the purchase made from it: what is gone into one was not deleted.
      let used = null;
      const absorbed = (rec) => {
        used ??= new Map(state.purchases.flatMap((p) => (p.mergedFrom ?? []).map((id) => [id, p.id])));
        return rec?.v?.mergedFrom?.map((id) => used.get(id)).find(Boolean);
      };
      const gone = (key) => {
        const nfKnown = known.get(idOf(key))?.fields.nf;
        seen.delete(key);
        dirty.add(key);
        // Gone with its purchase or trip: kept, and back again if that one comes back.
        const parent = parentKeyOf(key);
        if (parent && !(collectionOf(parent) === 'purchases' ? known.get(idOf(parent))?.pass === pass : items.has(parent))) return;
        const rec = records.get(key);
        if (!touched && (!rec || rec.d)) return;
        touched?.add(key);
        const collection = collectionOf(key);
        const into = collection === 'purchases' ? absorbed(rec) : undefined;
        const u = next(rec?.u);
        const o = rec?.o ?? [self];
        if (into) {
          // Made one with another purchase by the app: written as a fold ('+'), not as a
          // deletion, and leading there where the survivor's id is the smaller one (merge.js).
          const to = into < idOf(key) ? { to: into, t: now() } : {};
          records.set(key, { ...kept(rec), ...to, u: `${u}+`, d: true, o });
        } else {
          const nf = collection === 'purchases' || collection === 'cash' ? rec?.v?.nf ?? nfKnown : undefined;
          const { nf: before, dt, ...rest } = kept(rec);
          records.set(key, { ...rest, u, d: true, o, ...(nf ? { nf, dt: [now(), self] } : {}) });
        }
        changed++;
      };

      pass++;
      let count = 0;
      for (const p of state.purchases) {
        let entry = known.get(p.id);
        if (entry && sameFields(entry.fields, p)) {
          if (entry.pass !== pass) count++;
          entry.pass = pass;
          continue;
        }
        compare(`purchases/${p.id}`, p);
        if (entry?.pass !== pass) count++;
        entry = { fields: fieldsOf(p), pass };
        known.set(p.id, entry);
      }
      for (const [key, value] of items) compare(key, value);

      const removed = [];
      if (count !== known.size) {
        for (const [id, entry] of known) if (entry.pass !== pass) removed.push(id);
      }
      for (const key of seen.keys()) {
        if (key.startsWith('purchases/')) {
          if (whole && known.get(idOf(key))?.pass !== pass) removed.push(idOf(key));
        } else if (!items.has(key)) gone(key);
      }
      for (const id of new Set(removed)) {
        known.delete(id);
        if (seen.has(`purchases/${id}`)) gone(`purchases/${id}`);
      }
      whole = false;
      return changed;
    },

    /**
     * Stamps the record of `key` as the state has it now, where the record says something else:
     * also where the signature does not tell, as for a budget confirmed in the new home currency.
     */
    confirm(key, state, touched = null) {
      const items = project(state, false);
      if (!items.has(key)) return false;
      const { home } = state.settings;
      const value = items.get(key);
      const s = signature(key, value, home);
      const rec = records.get(key);
      if (rec && !rec.d && recordSignature(key, rec.v) === s) return false;
      seen.set(key, s);
      dirty.add(key);
      touched?.add(key);
      records.set(key, { ...kept(rec), u: next(rec?.u), v: snapshot(key, value, home), o: rec?.o ?? [self] });
      return true;
    },

    /**
     * Puts `copies`, what the synced copies hold, in place of what was noted here, and stamps the
     * state against it. 'combine': what is only here is added and nothing is taken away; where
     * both have a record, the copies' holds. 'replace': the state is the truth, deletions and all.
     */
    rebase(copies, state, mode, touched = new Set()) {
      const items = project(state);
      const { home } = state.settings;
      // What was done here since a restore wins over the copies.
      const since = new Map();
      if (mode === 'combine') for (const key of touched) if (records.has(key)) since.set(key, records.get(key));
      forgetFields();
      for (const key of records.keys()) dirty.add(key);
      records.clear();
      seen.clear();
      for (const [key, rec] of copies) {
        records.set(key, rec);
        dirty.add(key);
        clock.observe(rec.u);
      }
      for (const [key, value] of items) {
        const copy = copies.get(key);
        const mine = since.get(key);
        const own = !!mine && !mine.d;
        // Folded into a record that is there: it is not brought back as a second one. A change
        // made here goes on to that record (merge.js).
        const folded = !!copy?.to && copies.get(keyOf(collectionOf(key), copy.to))?.d === undefined;
        if (folded && !own) continue;
        if (!own && copy && !copy.d && (mode === 'combine' || recordSignature(key, copy.v) === signature(key, value, home))) continue;
        const { to, t, x, nf, ...rest } = kept(copy);
        const o = [...new Set([...(rest.o ?? []), self])].sort();
        const ch = own && (mine.ch || rest.ch) ? { ...rest.ch, ...mine.ch } : rest.ch;
        records.set(key, { ...rest, ...(ch ? { ch } : {}), ...(folded ? { to, t } : {}), u: next(copy?.u), v: snapshot(key, value, home), o });
        dirty.add(key);
      }
      for (const [key, mine] of since) {
        if (!mine.d || items.has(key)) continue;
        const copy = copies.get(key);
        if (!copy) records.set(key, mine);
        else if (copy.to) records.set(key, { ...copy, x: next(copy.u) });
        else if (!copy.d) records.set(key, { ...kept(copy), u: next(copy.u), d: true, ...(mine.nf ? { nf: mine.nf, dt: mine.dt } : {}) });
        dirty.add(key);
      }
      if (mode !== 'replace') return;
      for (const [key, rec] of copies) {
        if (!rec.d && !items.has(key)) records.set(key, { ...kept(rec), u: next(rec.u), d: true });
      }
    },

    /** Takes over merged records. `state` is the one they were turned into. */
    adopt(merged, state) {
      forgetFields();
      for (const [key, rec] of merged) {
        const have = records.get(key);
        if (have !== rec) dirty.add(key);
        records.set(key, rec);
        clock.observe(rec.u);
      }
      for (const key of records.keys()) {
        if (!merged.has(key)) {
          records.delete(key);
          dirty.add(key);
        }
      }
      const items = project(state);
      for (const key of seen.keys()) {
        if (!items.has(key)) {
          seen.delete(key);
          dirty.add(key);
        }
      }
      for (const [key, value] of items) {
        // A budget figure converted here is left to the next stamp pass, which writes it down: a
        // device without that day's rate then gets it converted.
        const s = converted(key, value, records.get(key), state) ? recordSignature(key, records.get(key).v)
          : signature(key, value, state.settings.home);
        if (seen.get(key) === s) continue;
        seen.set(key, s);
        dirty.add(key);
      }
      // What was just compared need not be compared as text again by the next pass.
      for (const p of state.purchases) known.set(p.id, { fields: fieldsOf(p), pass });
      whole = false;
    },

    /**
     * Finishes an adopt that was cut short: `rows` are what it was about to write. A row is taken
     * where the state is the one it was made for, so that a state that was not saved keeps the old.
     */
    finish({ put, del }, state, all = false) {
      const items = project(state);
      const of = (key) => (items.has(key) ? signature(key, items.get(key), state.settings.home) : undefined);
      // With `all`: taken only when the whole state is the one the rows were made for.
      if (all && !(put.every(([key, row]) => of(key) === row.s) && del.every((key) => !items.has(key)))) return false;
      forgetFields();
      for (const [key, { s, ...rec }] of put) {
        if (of(key) !== s) continue;
        if (rec.u) records.set(key, rec);
        else records.delete(key);
        if (s === undefined) seen.delete(key);
        else seen.set(key, s);
        dirty.add(key);
        if (rec.u) clock.observe(rec.u);
      }
      for (const key of del) {
        if (items.has(key)) continue;
        records.delete(key);
        seen.delete(key);
        dirty.add(key);
      }
      return true;
    },

    /** What undoes an adopt whose state could not be saved. */
    hold() {
      const before = { records: new Map(records), seen: new Map(seen) };
      return () => {
        forgetFields();
        for (const [into, from] of [[records, before.records], [seen, before.seen]]) {
          for (const key of into.keys()) if (!from.has(key)) dirty.add(key);
          for (const [key, value] of from) if (into.get(key) !== value) dirty.add(key);
          into.clear();
          for (const [key, value] of from) into.set(key, value);
        }
      };
    },

    /** The rows that have to be written and removed since the last call. */
    take() {
      const put = [];
      const del = [];
      for (const key of dirty) {
        const rec = records.get(key);
        if (!rec && seen.has(key)) put.push([key, { s: seen.get(key) }]);
        else if (!rec) del.push(key);
        else put.push([key, seen.has(key) ? { ...rec, s: seen.get(key) } : rec]);
      }
      dirty.clear();
      return { put, del };
    },

    /** A write that failed is tried again with the next one. */
    again({ put, del }) {
      for (const [key] of put) dirty.add(key);
      for (const key of del) dirty.add(key);
    },

    /** Whether two records differ. */
    differs: (merged) => merged.size !== records.size || [...merged].some(([key, rec]) => {
      const have = records.get(key);
      return have !== rec && (!have || have.u !== rec.u || !!have.d !== !!rec.d
        || text([have.o, have.to, have.ch, have.x, have.nf, have.dt]) !== text([rec.o, rec.to, rec.ch, rec.x, rec.nf, rec.dt]));
    }),
  };
}

// ---------- Where it is kept ----------

/** For tests, and where there is no IndexedDB. */
export function memoryStore() {
  const kv = new Map();
  const records = new Map();
  return {
    kv,
    records,
    async load() {
      return { kv: structuredClone(Object.fromEntries(kv)), rows: [...records].map(([key, row]) => [key, structuredClone(row)]) };
    },
    async save({ set = {}, put = [], del = [] }) {
      // Copied, as a database does: what is changed later is not written by that.
      for (const [key, value] of Object.entries(set)) kv.set(key, structuredClone(value));
      for (const [key, row] of put) records.set(key, structuredClone(row));
      for (const key of del) records.delete(key);
    },
    async clear() {
      kv.clear();
      records.clear();
    },
  };
}

/** The database 'spendvice-sync': 'kv' for settings, clock and key, 'records' for one row per record. */
export function idbStore(name = 'spendvice-sync') {
  let db = null;
  const open = () => (db ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('kv');
      request.result.createObjectStore('records');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      db = null;
      reject(request.error);
    };
  }));
  const tx = async (mode, work) => {
    const connection = await open();
    return new Promise((resolve, reject) => {
      const t = connection.transaction(['kv', 'records'], mode);
      let result;
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
      result = work(t.objectStore('kv'), t.objectStore('records'));
    });
  };
  return {
    /** Whether the database is there, without making it. */
    exists() {
      if (db) return Promise.resolve(true);
      return new Promise((resolve) => {
        const request = indexedDB.open(name);
        let made = false;
        request.onupgradeneeded = () => {
          made = true;
          request.transaction.abort();
        };
        request.onsuccess = () => {
          request.result?.close?.();
          resolve(!made);
        };
        request.onerror = (event) => {
          event?.preventDefault?.();
          resolve(false);
        };
      });
    },
    async load() {
      const got = await tx('readonly', (kv, records) => ({
        kvKeys: kv.getAllKeys(), kvValues: kv.getAll(), keys: records.getAllKeys(), rows: records.getAll(),
      }));
      return {
        kv: Object.fromEntries(got.kvKeys.result.map((key, i) => [key, got.kvValues.result[i]])),
        rows: got.keys.result.map((key, i) => [key, got.rows.result[i]]),
      };
    },
    async save({ set = {}, put = [], del = [] }) {
      await tx('readwrite', (kv, records) => {
        // What a tab that was taken over from has noted would read as deletions later (tab.js).
        if (!mayWrite()) return;
        for (const [key, value] of Object.entries(set)) kv.put(value, key);
        for (const [key, row] of put) records.put(row, key);
        for (const key of del) records.delete(key);
      });
    },
    async clear() {
      await tx('readwrite', (kv, records) => {
        if (!mayWrite()) return;
        kv.clear();
        records.clear();
      });
    },
  };
}
