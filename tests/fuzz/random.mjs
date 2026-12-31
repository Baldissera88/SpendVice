// What a person does, drawn from a seed, and what they may expect afterwards. The expectation is a
// plain list of what was done; nothing of the sync engine is asked.

import assert from 'node:assert/strict';
import { sim, random, takeOver, giveBack, makeFleet, turnOn, interleave, PASS } from './world.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const letters = (n) => String(n).replace(/\d/g, (d) => 'bcdfghjklm'[d]);

const APPS = [
  { pkg: 'com.example.bank', appLabel: 'Eksempel Bank' },
  { pkg: 'com.example.wallet', appLabel: 'Google Wallet' },
];

// ---------- The list of operations ----------

const WEIGHTS = {
  add: 10, edit: 14, del: 6, pay: 12, again: 3, refund: 3, unrefund: 1,
  topup: 3, untop: 1, withdraw: 3, cashbuy: 2, count: 1,
  trip: 2, editTrip: 1, delTrip: 1, person: 2, split: 3, unsplit: 1, settle: 1,
  goal: 2, budget: 2, rule: 1, ignore: 1, theme: 1,
  rename: 1, sync: 30, duo: 6, time: 6, days: 2, months: 0.3, fault: 3, kill: 3, pause: 1.5, resume: 2,
};

/** `n` operations for `devices` devices, all from `seed`. Each stands alone, so any can be left out. */
export function script(seed, { steps = 40, devices = 3, weights = {}, only = null } = {}) {
  const rnd = random(seed);
  const table = Object.entries({ ...WEIGHTS, ...weights }).filter(([k, w]) => w > 0 && (!only || only.includes(k)));
  const total = table.reduce((a, [, w]) => a + w, 0);
  const ops = [];
  for (let i = 0; i < steps; i++) {
    let x = rnd() * total;
    const k = table.find(([, w]) => (x -= w) < 0)?.[0] ?? 'sync';
    ops.push({ k, d: rnd.int(0, devices - 1), e: rnd.int(0, devices - 1), r: rnd.int(0, 2 ** 30), n: seed * 1000 + i });
  }
  return ops;
}

// ---------- Running them ----------

/** What the person knows: what they made, and the last thing they did to each. */
export function newModel() {
  return {
    items: new Map(),
    payments: new Map(), // id → {kind, items:[{id, dev, at}], made, gone: time|null, change: {fields, t, d}|null}
    cash: new Map(), // note → {gone}
    refunds: new Map(), // refund id → {payment, gone}
    registers: new Map(), // name → value
    trips: new Map(), // name → {gone, budget}
    people: new Map(), // name → {trip}
    splits: new Map(), // payment id → {parts: [names] | null}
    rules: new Map(), // title → true
    secrets: new Set(),
  };
}

/** The payment a purchase on a device stands for, or null for what the app made itself. */
export function paymentsOf(model, p) {
  const out = new Set();
  for (const item of p.mergedFrom ?? []) if (model.items.has(item)) out.add(model.items.get(item));
  if (!out.size) {
    const tag = /^Butik[bcdfghjklm]+/.exec(p.merchant)?.[0];
    if (tag && model.payments.has(tag)) out.add(tag);
  }
  return [...out];
}

const own = (state) => state.purchases.filter((p) => !p.id.startsWith('fee-') && !p.id.startsWith('untracked-') && p.kind !== 'refund');

export async function run(ops, {
  builds, seed = 1, late = false, finish = true, trace = null, keys = true, after = null,
}) {
  takeOver(seed, { cheapKeys: keys });
  const quiet = { error: console.error, warn: console.warn };
  console.error = () => {};
  console.warn = () => {};
  try {
    const fleet = await makeFleet(builds);
    const model = newModel();
    model.late = late;
    const rnd = random(seed * 7 + 1);
    const [first, ...rest] = fleet.devices;
    assert.equal(await turnOn(first, true), null, 'the first device starts');
    await first.run();
    for (const [i, d] of rest.entries()) {
      // With `late`, the third and later devices join in the middle, with data of their own.
      if (late && i >= 1) continue;
      assert.equal(await turnOn(d), null);
      await d.run();
    }
    const world = { fleet, model, rnd, queue: [], trace };
    for (const op of ops) await apply(world, op);
    for (const q of world.queue.splice(0)) await deliver(world, q);
    if (finish) await conclude(world);
    // Something to do at the quiet point, while time and chance are still ours.
    await after?.(world);
    return world;
  } finally {
    console.error = quiet.error;
    console.warn = quiet.warn;
    giveBack();
  }
}

const note = (world, text) => world.trace?.push(`${new Date(sim.time).toISOString().slice(5, 19)} ${text}`);

async function deliver(world, q) {
  const { fleet, model } = world;
  const d = fleet.devices[q.dev];
  if (q.posted > sim.time) sim.time = q.posted;
  model.items.set(q.item.id, q.payment);
  model.payments.get(q.payment).items.push({ id: q.item.id, dev: q.dev, at: q.posted, text: q.item.text });
  note(world, `device ${q.dev} is told "${q.item.title}: ${q.item.text}" (${q.item.id}), posted ${new Date(q.posted).toISOString().slice(11, 19)}`);
  d.build.ingest(d.ctx.state, [q.item]);
  await d.changed();
}

const item = (payment, dev, app, text, amount, posted, extra = {}) => ({
  id: `${payment}-${dev}-${app.pkg.slice(12)}`, ...app, title: app.appLabel, text, amount, currency: 'DKK', postedAt: posted, ...extra,
});

/** How long after the first phone the second one hears of the same payment. */
const DELAYS = [2000, 20_000, 90_000, 4 * MIN, 8 * MIN, 12 * MIN, 40 * MIN, 5 * HOUR];

export async function apply(world, op) {
  const { fleet, model, queue } = world;
  const rnd = random(op.r);
  const d = fleet.devices[op.d % fleet.devices.length];
  const other = fleet.devices[op.e % fleet.devices.length];
  sim.time += rnd.int(1, 90) * 1000;
  // Notices whose time has come.
  while (queue.length && queue[0].posted <= sim.time) await deliver(world, queue.shift());
  const s = d.ctx.state;
  const B = d.build;
  const mine = own(s);
  const choose = () => (mine.length ? mine[rnd.int(0, mine.length - 1)] : null);
  const at = () => new Date(sim.time - rnd.int(0, 40) * DAY).toISOString();
  const tag = letters(op.n);
  const say = (text) => note(world, `device ${d.index}: ${text}`);
  const done = async () => { await d.changed(); };

  switch (op.k) {
    case 'add': {
      const name = `Butik${tag}`;
      model.payments.set(name, { kind: 'typed', items: [], made: sim.time, gone: null, change: null });
      model.secrets.add(name);
      model.secrets.add(`hemmelig${tag}`);
      say(`types ${name}`);
      B.saveEdit(s, null, { at: at(), merchant: name, amount: rnd.int(5, 500), currency: 'DKK', category: '', note: `hemmelig${tag}` });
      return done();
    }
    case 'edit': {
      const p = choose();
      if (!p) return null;
      const field = rnd.pick(['amount', 'note', 'category', 'merchant']);
      const value = field === 'amount' ? rnd.int(5, 900) + 0.25 : field === 'note' ? `ret${tag}`
        : field === 'category' ? rnd.pick(['fun', 'dining', 'transport', 'other', 'shopping'].filter((c) => c !== p.category))
          : `${p.merchant.split(' ')[0]} ${tag}`;
      for (const id of paymentsOf(model, p)) {
        model.payments.get(id).change = { field, value, t: sim.time, d: d.index };
        if (d.mode === 'new') model.payments.get(id).loose = true;
      }
      say(`edits ${p.merchant} (${p.id}): ${field} = ${value}`);
      B.saveEdit(s, p.id, {
        at: p.at, merchant: p.merchant, category: p.category, amount: p.amount, currency: p.currency, note: p.note, home: undefined, [field]: value,
      });
      return done();
    }
    case 'del': {
      const p = choose();
      if (!p) return null;
      for (const id of paymentsOf(model, p)) {
        const was = model.payments.get(id).gone;
        // Listed twice for the moment and one of the two taken away: either is right afterwards.
        if (mine.filter((x) => paymentsOf(model, x).includes(id)).length > 1) model.payments.get(id).loose = true;
        model.payments.get(id).gone = { t: sim.time, d: d.index, first: was?.first ?? sim.time };
        // Before this device ever synced there is nothing to say it was deleted.
        if (d.mode === 'new') model.payments.get(id).loose = true;
      }
      say(`deletes ${p.merchant} (${p.id})`);
      s.purchases = s.purchases.filter((x) => x.id !== p.id);
      return done();
    }
    case 'pay': {
      const id = `p${tag}`;
      const shop = `Kiosk${tag}`;
      const amount = rnd.int(1000, 90_000) / 100;
      const unique = rnd.chance(0.25);
      const text = `${amount.toFixed(2)} DKK ${shop}${unique ? ` kl. ${String(rnd.int(10, 23))}:${String(rnd.int(10, 59))}` : ''}`;
      model.payments.set(id, { kind: 'told', items: [], made: sim.time, gone: null, change: null, shop, amount, text });
      model.secrets.add(shop);
      const posted = sim.time;
      const app = APPS[rnd.chance(0.8) ? 0 : 1];
      await deliver(world, { dev: d.index, payment: id, posted, item: item(id, d.index, app, text, amount, posted, { merchant: shop }) });
      // The other phone of the same person hears of it too.
      if (other !== d && rnd.chance(0.55)) {
        const later = posted + rnd.pick(DELAYS);
        queue.push({ dev: other.index, payment: id, posted: later, item: item(id, other.index, app, text, amount, later, { merchant: shop }) });
        queue.sort((a, b) => a.posted - b.posted);
      }
      return null;
    }
    case 'again': {
      // The same money at the same shop once more, well after the first: two payments.
      // Not a text that any phone has heard, or is still to hear, in the last three quarters of an hour.
      const recent = (v) => [...model.payments.values()].some((w) => w.text === v.text && w.items.some((i) => sim.time - i.at < 45 * MIN))
        || queue.some((q) => q.item.text === v.text);
      const old = [...model.payments].filter(([, v]) => v.kind === 'told' && !v.copyOf && !/ kl\. /.test(v.text) && sim.time - v.made > 30 * HOUR && !recent(v));
      if (!old.length) return null;
      const [, v] = old[rnd.int(0, old.length - 1)];
      const id = `p${tag}`;
      model.payments.set(id, { ...v, items: [], made: sim.time, gone: null, change: null, copyOf: true });
      const app = APPS[0];
      return deliver(world, { dev: d.index, payment: id, posted: sim.time, item: item(id, d.index, app, v.text, v.amount, sim.time, { merchant: v.shop }) });
    }
    case 'refund': {
      const p = choose();
      if (!p) return null;
      const back = B.addRefund(s, p.id, Math.min(p.amount, rnd.int(1, 20)), sim.time);
      if (!back) return null;
      const made = s.purchases.find((x) => x.id === p.id).refunds.at(-1);
      model.refunds.set(made.id, { payments: paymentsOf(model, p), gone: false });
      say(`money back ${made.amount} on ${p.merchant} (${made.id})`);
      return done();
    }
    case 'unrefund': {
      const with_ = s.purchases.filter((p) => p.refunds?.length);
      if (!with_.length) return null;
      const p = with_[rnd.int(0, with_.length - 1)];
      const r = p.refunds[rnd.int(0, p.refunds.length - 1)];
      if (!model.refunds.has(r.id)) return null;
      Object.assign(model.refunds.get(r.id), { gone: true, by: d.index, t: sim.time });
      say(`takes back money back ${r.id} on ${p.merchant}`);
      B.removeRefund(s, p.id, r.id);
      return done();
    }
    case 'topup': {
      const n = `penge${tag}`;
      model.cash.set(n, { gone: false, amount: rnd.int(1, 50) * 10 });
      model.secrets.add(n);
      say(`puts ${model.cash.get(n).amount} in the wallet (${n})`);
      B.addMoney(s, { amount: model.cash.get(n).amount, currency: 'DKK', note: n, at: at() });
      return done();
    }
    case 'untop': {
      const list = s.cash.entries.filter((e) => model.cash.has(e.note));
      if (!list.length) return null;
      const e = list[rnd.int(0, list.length - 1)];
      Object.assign(model.cash.get(e.note), { gone: true, by: d.index, t: sim.time });
      say(`removes ${e.note}`);
      B.removeEntry(s, e.id);
      return done();
    }
    case 'withdraw': {
      const id = `w${tag}`;
      // Every withdrawal its own figure, so that two are never one by the money alone.
      const amount = 100 + (op.n % 997);
      const app = APPS[0];
      const text = `Hævet ${amount} DKK ${tag}`;
      model.payments.set(id, { kind: 'cash', items: [], made: sim.time, gone: null, change: null });
      const make = (dev, posted) => ({ dev, payment: id, posted, item: item(id, dev, app, text, amount, posted, { kind: 'cash', fee: rnd.chance(0.5) ? 25 : 0 }) });
      const first = make(d.index, sim.time);
      model.payments.get(id).fee = first.item.fee;
      await deliver(world, first);
      if (other !== d && rnd.chance(0.5)) {
        const later = make(other.index, first.posted + rnd.pick(DELAYS.slice(0, 4)));
        later.item.fee = first.item.fee;
        queue.push(later);
        queue.sort((a, b) => a.posted - b.posted);
      }
      return null;
    }
    case 'cashbuy': {
      const name = `Butik${tag}`;
      model.payments.set(name, { kind: 'typed', items: [], made: sim.time, gone: null, change: null });
      model.secrets.add(name);
      say(`pays ${name} in cash`);
      B.saveEdit(s, null, { at: at(), merchant: name, amount: rnd.int(5, 80), currency: 'DKK', category: '', note: '', paidWith: 'cash' });
      return done();
    }
    case 'count': {
      const counted = rnd.int(0, 900);
      say(`counts ${counted} in the wallet`);
      B.countCash(s, 'DKK', counted, rnd.chance(0.7) ? 'spending' : 'correction', new Date(sim.time).toISOString());
      return done();
    }
    case 'trip': {
      const name = `Tur${tag}`;
      model.trips.set(name, { gone: false, budget: 500 });
      model.secrets.add(name);
      say(`makes trip ${name}`);
      s.trips.push({ id: `trip-${tag}`, name, from: '2026-10-01', to: '2027-10-05', budget: 500, dailyBudget: null, currency: null });
      return done();
    }
    case 'editTrip': {
      if (!s.trips.length) return null;
      const trip = s.trips[rnd.int(0, s.trips.length - 1)];
      const budget = rnd.int(100, 9000);
      if (model.trips.has(trip.name)) model.trips.get(trip.name).budget = budget;
      say(`trip ${trip.name} budget ${budget}`);
      s.trips = s.trips.map((x) => (x === trip ? { ...x, budget } : x));
      return done();
    }
    case 'delTrip': {
      if (!s.trips.length) return null;
      const trip = s.trips[rnd.int(0, s.trips.length - 1)];
      if (model.trips.has(trip.name)) model.trips.get(trip.name).gone = true;
      say(`deletes trip ${trip.name}`);
      s.trips = s.trips.filter((x) => x !== trip);
      s.people = s.people.filter((x) => x.tripId !== trip.id);
      for (const [key, split] of Object.entries(s.splits)) if (split?.tripId === trip.id) delete s.splits[key];
      return done();
    }
    case 'person': {
      if (!s.trips.length) return null;
      const trip = s.trips[rnd.int(0, s.trips.length - 1)];
      const name = `Ven${tag}`;
      if (!B.addPerson(s, trip.id, name)) return null;
      model.people.set(name, { trip: trip.name });
      model.secrets.add(name);
      say(`adds ${name} to ${trip.name}`);
      return done();
    }
    case 'split': {
      const p = choose();
      if (!p || !s.trips.length) return null;
      const trip = s.trips[rnd.int(0, s.trips.length - 1)];
      const people = s.people.filter((x) => x.tripId === trip.id);
      if (!people.length) return null;
      const who = people[rnd.int(0, people.length - 1)];
      B.saveSplit(s, p, { tripId: trip.id, payer: 'me', method: 'equal', parts: { me: 1, [who.id]: 1 } });
      for (const id of paymentsOf(model, p)) model.splits.set(id, { who: who.name, trip: trip.name, t: sim.time });
      say(`splits ${p.merchant} with ${who.name} on ${trip.name}`);
      return done();
    }
    case 'unsplit': {
      const list = own(s).filter((p) => s.splits[p.id]);
      if (!list.length) return null;
      const p = list[rnd.int(0, list.length - 1)];
      delete s.splits[p.id];
      for (const id of paymentsOf(model, p)) model.splits.set(id, { who: null });
      say(`removes the split of ${p.merchant}`);
      return done();
    }
    case 'settle': {
      const trips = s.trips.filter((x) => s.people.some((y) => y.tripId === x.id));
      if (!trips.length) return null;
      const trip = trips[rnd.int(0, trips.length - 1)];
      const who = s.people.find((y) => y.tripId === trip.id);
      const amount = 100 + (op.n % 100_000);
      B.settleSplit(s, trip, { from: who.id, to: 'me', amount }, new Date(sim.time));
      model.registers.set(`settle:${amount}`, trip.name);
      say(`settles ${amount} with ${who.name}`);
      return done();
    }
    case 'goal': {
      if (s.goals.length && rnd.chance(0.3)) {
        const g = s.goals[rnd.int(0, s.goals.length - 1)];
        B.deleteGoal(s, g.id);
        model.registers.set(`goal:${g.category}`, null);
        say(`deletes the goal for ${g.category ?? 'all'}`);
      } else {
        const category = rnd.pick([null, 'dining', 'fun']);
        const limit = rnd.int(100, 5000);
        const old = s.goals.find((g) => g.category === category);
        B.saveGoal(s, old?.id ?? null, { kind: category ? 'category' : 'total', category, limit });
        model.registers.set(`goal:${category}`, limit);
        say(`goal ${category ?? 'all'} = ${limit}`);
      }
      return done();
    }
    case 'budget': {
      const next = rnd.chance(0.2) ? null : rnd.int(1000, 9000);
      if (next === s.settings.monthBudget) return null;
      s.settings.monthBudget = next;
      model.registers.set('budget', s.settings.monthBudget);
      say(`month budget ${s.settings.monthBudget}`);
      return done();
    }
    case 'theme': {
      s.settings.theme = rnd.pick(['auto', 'light', 'dark'].filter((x) => x !== s.settings.theme));
      model.registers.set('theme', s.settings.theme);
      say(`theme ${s.settings.theme}`);
      return done();
    }
    case 'rule': {
      const title = `Regel${tag}`;
      model.rules.set(title, true);
      model.secrets.add(title);
      say(`teaches ${title}`);
      s.rules = [{ id: `rule-${tag}`, pkg: 'com.example.bank', kind: 'purchase', title, text: '{amount} {merchant}', currency: 'DKK' }, ...s.rules];
      return done();
    }
    case 'ignore': {
      const shop = `butik${letters(rnd.int(0, 5))}`;
      const has = s.subscriptions.ignored.includes(shop);
      s.subscriptions.ignored = has ? s.subscriptions.ignored.filter((x) => x !== shop) : [...s.subscriptions.ignored, shop];
      model.registers.set(`ignored:${shop}`, !has);
      say(`${has ? 'stops ignoring' : 'ignores'} ${shop}`);
      return done();
    }
    case 'rename':
      say('renames the device');
      return d.as(() => d.sync.rename(`Telefon ${letters(d.index)} ${tag}`));
    case 'sync': {
      const out = await d.run();
      say(`syncs ${JSON.stringify(out.result ?? out.error)}`);
      return null;
    }
    case 'duo': {
      if (other === d) return null;
      say(`and device ${other.index} sync at the same time`);
      const out = await interleave([d, other], rnd);
      say(`… ${JSON.stringify(out.map((o) => o.result ?? o.error))}`);
      return null;
    }
    case 'fault': {
      d.fault = { kind: rnd.pick(['offline', 'quota', 'lost', 'failed', 'half', 'short']), after: rnd.int(0, 6) };
      const fault = { ...d.fault };
      const out = await d.run();
      d.fault = null;
      say(`syncs with a fault (${fault.kind} at call ${fault.after}) ${JSON.stringify(out.result ?? out.error)}`);
      return null;
    }
    case 'kill': {
      d.steps = 0;
      d.killAt = rnd.int(0, 14);
      const when = d.killAt;
      const out = await d.run();
      d.killAt = null;
      if (d.killed) await d.revive();
      say(`syncs, app killed at step ${when}: ${JSON.stringify(out.result ?? out.error)}`);
      return null;
    }
    case 'pause': {
      if (d.mode !== 'on') return null;
      say('turns sync off (keeps the copies)');
      await d.as(() => d.sync.stop({ removeRemote: false }));
      d.mode = 'paused';
      return null;
    }
    case 'resume': {
      const p = fleet.devices.find((x) => x.mode === 'paused') ?? fleet.devices.find((x) => x.mode === 'new');
      if (!p) return null;
      note(world, `device ${p.index}: turns sync on ${p.mode === 'new' ? 'for the first time' : 'again'}`);
      const error = await turnOn(p);
      if (!error) {
        const out = await p.run();
        note(world, `device ${p.index}: … ${JSON.stringify(out.result ?? out.error)}`);
      } else note(world, `device ${p.index}: … ${error}`);
      return null;
    }
    case 'time':
      sim.time += rnd.int(1, 72) * HOUR;
      return null;
    case 'days':
      sim.time += rnd.int(3, 40) * DAY;
      return null;
    case 'months': {
      // One device stays away for 200 days; the others are used, before and after.
      const others = async () => {
        for (let i = 0; i < 2; i++) for (const x of fleet.devices) if (x !== d && x.mode === 'on') await x.run();
      };
      await others();
      note(world, `200 days pass, device ${d.index} stays away`);
      sim.time += 200 * DAY;
      await others();
      // What was taken away on a device that could not send it for half a year is not held to (F3).
      const unsent = (who, t) => (who === d.index || fleet.devices[who].mode !== 'on') && t > (fleet.devices[who].lastOk ?? 0);
      for (const v of model.payments.values()) if (v.gone && unsent(v.gone.d, v.gone.t)) v.loose = true;
      for (const v of [...model.cash.values(), ...model.refunds.values()]) if (v.gone && unsent(v.by, v.t)) v.loose = true;
      model.aged = true;
      return null;
    }
    // ---------- The nasty ones, only in the chaos runs ----------
    case 'backup':
      d.backup = structuredClone(s);
      return null;
    case 'restore': {
      const file = d.backup ?? fleet.devices.find((x) => x.backup)?.backup;
      if (!file) return null;
      const answer = rnd.pick(['only', 'combine', 'replace']);
      say(`restores a backup and answers "${answer}"`);
      return d.as(async () => {
        try {
          await B.replaceState(d.ctx, (before) => B.keepPhoneSettings(structuredClone(file), before), d.saveRestored);
          if (d.mode !== 'on') return;
          if (answer === 'only') {
            await d.sync.stop({ removeRemote: false });
            d.mode = 'paused';
          } else {
            // As the screen does: the numbers are shown before a replace is confirmed.
            if (answer === 'replace') await d.sync.preview('replace', d.ctx.state);
            await d.sync.adopt(answer, { confirmed: answer === 'replace' });
          }
        } catch (error) {
          say(`… ${error.code ?? error.message}`);
        }
        if (d.killed) await d.revive();
      });
    }
    case 'wipeCopies': {
      if (d.mode === 'new') return null;
      say('deletes the synced copies');
      return d.as(async () => {
        try {
          await d.sync.deleteRemote();
          d.mode = 'paused';
        } catch (error) {
          say(`… ${error.code}`);
        }
      });
    }
    case 'wrongpass': {
      if (d.mode !== 'paused') return null;
      say('types a wrong passphrase');
      const before = JSON.stringify(s);
      assert.equal(await turnOn(d, false, 'not the passphrase at all'), fleet.storage.files.has('meta.svsync') ? 'wrong-passphrase' : 'no-remote');
      assert.equal(JSON.stringify(d.ctx.state), before, 'a wrong passphrase changed something');
      return null;
    }
    case 'skew':
      d.skew = rnd.pick([0, 3 * MIN, -3 * MIN, DAY, -DAY, 365 * DAY, -365 * DAY]);
      say(`its clock is now off by ${d.skew / MIN} minutes`);
      return null;
    default:
      return null;
  }
}

// ---------- The end ----------

/** Turns sync on again on a device whose copies are gone or under another passphrase salt. */
async function rejoin(world, d) {
  await d.as(() => d.sync.stop({ removeRemote: false }));
  let error = await turnOn(d);
  if (error === 'no-remote') error = await turnOn(d, true);
  assert.equal(error, null, `device ${d.index} turns sync on again`);
}

export async function conclude(world) {
  const { fleet } = world;
  for (const d of fleet.devices) {
    d.fault = null;
    d.killAt = null;
    if (d.mode !== 'on') {
      let error = await turnOn(d);
      if (error === 'no-remote') error = await turnOn(d, true);
      assert.equal(error, null, `device ${d.index} turns sync on again`);
    }
  }
  let rounds = 0;
  for (;;) {
    let busy = false;
    for (const d of fleet.devices) {
      sim.time += 1000;
      let { result, error } = await d.run();
      if (error === 'no-remote' || error === 'wrong-passphrase') {
        await rejoin(world, d);
        busy = true;
        continue;
      }
      assert.equal(error, undefined, `device ${d.index} syncs at the end: ${error}`);
      if (result.changed || result.pushed) busy = true;
    }
    if (!busy) break;
    assert.ok(++rounds < 12, 'the devices never become quiet');
  }
}
