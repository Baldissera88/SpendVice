// Change detection. The shadow is the records as of the last stamp pass, with the signature each
// record has in the state. A pass compares the state with it and stamps what changed or
// disappeared, so that no place that changes the state has to say so. It is kept in its own
// database, not in the state and not in backups.

import { createClock, stampOf } from './clock.js';
import {
  project, signature, snapshot, collectionOf, idOf, parentKeyOf, fieldsOf, sameFields, text,
} from './replica.js';
import { mayWrite } from '../tab.js';

export function createShadow({ device, now = Date.now, rows = [], clock: last = null }) {
  const clock = createClock({ device, now, last });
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
    records.set(key, rec);
    if (s !== undefined) seen.set(key, s);
    clock.observe(rec.u);
  }

  return {
    clock,
    records,
    seen,

    /**
     * Stamps what differs from the last pass. `baseline` 'join' stamps what is new as older than
     * anything, so that a device that joins does not overwrite the others with its own settings.
     * Returns how many records changed.
     */
    stamp(state, baseline = null) {
      const items = project(state, false);
      const home = state.settings.home;
      const old = baseline === 'join' ? stampOf(1, 0, device) : null;
      let changed = 0;
      const compare = (key, collection, value) => {
        const s = signature(collection, value);
        if (seen.get(key) === s) return;
        seen.set(key, s);
        dirty.add(key);
        const rec = records.get(key);
        // Already what the record says, as after a save that was not noted here.
        if (rec && !rec.d && signature(collection, rec.v) === s) return;
        records.set(key, { u: old ?? clock.tick(), v: snapshot(collection, value, home), o: rec?.o ?? [device] });
        changed++;
      };
      const gone = (key) => {
        seen.delete(key);
        dirty.add(key);
        // Gone with its purchase or trip: kept, and back again if that one comes back.
        const parent = parentKeyOf(key);
        if (parent && !(collectionOf(parent) === 'purchases' ? known.get(idOf(parent))?.pass === pass : items.has(parent))) return;
        const rec = records.get(key);
        if (!rec || rec.d) return;
        records.set(key, { u: clock.tick(), d: true, o: rec.o });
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
        compare(`purchases/${p.id}`, 'purchases', p);
        if (entry?.pass !== pass) count++;
        entry = { fields: fieldsOf(p), pass };
        known.set(p.id, entry);
      }
      for (const [key, value] of items) compare(key, collectionOf(key), value);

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
        const s = signature(collectionOf(key), value);
        if (seen.get(key) === s) continue;
        seen.set(key, s);
        dirty.add(key);
      }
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
        if (!rec) del.push(key);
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
      return have !== rec && (!have || have.u !== rec.u || !!have.d !== !!rec.d || text(have.o) !== text(rec.o));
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
      return { kv: Object.fromEntries(kv), rows: [...records].map(([key, row]) => [key, structuredClone(row)]) };
    },
    async save({ set = {}, put = [], del = [] }) {
      for (const [key, value] of Object.entries(set)) kv.set(key, value);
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
