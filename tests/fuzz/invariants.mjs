// What has to hold when every device has said all it has to say.

import assert from 'node:assert/strict';
import { sim, makeDevice, turnOn, takeOver, giveBack } from './world.mjs';
import { paymentsOf } from './random.mjs';

const cents = (n) => (n === null || n === undefined ? null : Math.round(n * 100));
const byId = (list) => [...list].sort((a, b) => String(a.id).localeCompare(String(b.id)));
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

/** What must be the same on all devices. */
export function view(state) {
  const all = state.purchases;
  const totals = {};
  for (const p of all) {
    const key = `${p.at.slice(0, 7)} ${p.currency}`;
    totals[key] = (totals[key] ?? 0) + cents(p.amount) - (p.refunds ?? []).reduce((a, r) => a + cents(r.of ?? r.amount), 0);
  }
  return JSON.parse(JSON.stringify({
    totals: sorted(totals),
    purchases: byId(all).map((p) => ({ ...p, refunds: byId(p.refunds ?? []), pkgs: [...p.pkgs].sort() })),
    trips: byId(state.trips).map((x) => ({ ...x, settlements: byId(x.settlements ?? []) })),
    cash: byId(state.cash.entries),
    people: byId(state.people),
    splits: sorted(state.splits),
    goals: byId(state.goals),
    rules: byId(state.rules),
    merchantCategory: sorted(state.merchantCategory),
    ignored: [...state.subscriptions.ignored].sort(),
    known: sorted(state.subscriptions.known),
    home: state.settings.home,
    budget: state.settings.monthBudget,
    theme: state.settings.theme,
  }));
}

export function converged(devices) {
  const want = view(devices[0].ctx.state);
  for (const d of devices.slice(1)) {
    const got = view(d.ctx.state);
    for (const key of Object.keys(want)) {
      assert.deepEqual(got[key], want[key], `device ${d.index} and device ${devices[0].index} differ in ${key}`);
    }
  }
  return want;
}

/** References stay whole. */
export function whole(state) {
  // A split may outlive its purchase: deleting one in the app leaves it (views/edit.js).
  const ids = state.purchases.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'a purchase id twice');
  const cashIds = state.cash.entries.map((e) => e.id);
  assert.equal(new Set(cashIds).size, cashIds.length, 'a cash entry id twice');
  const trips = new Set(state.trips.map((x) => x.id));
  const members = new Set(['me', ...state.people.map((p) => p.id)]);
  for (const p of state.people) assert.ok(trips.has(p.tripId), `companion ${p.name} of a trip that is not there`);
  for (const split of Object.values(state.splits)) {
    assert.ok(trips.has(split.tripId), 'a split on a trip that is not there');
    for (const member of [split.payer, ...Object.keys(split.parts)]) assert.ok(members.has(member), 'a split with a companion who is not there');
  }
  for (const x of state.trips) {
    for (const s of x.settlements ?? []) assert.ok(members.has(s.from) && members.has(s.to), 'a settle-up with a companion who is not there');
  }
}

// ---------- Against what the person did ----------

const minute = (ms) => Math.floor(ms / 60_000);

/** The minutes two phones may be apart for one notice (SPEC6 N3). */
function limitOf(items) {
  if (items.some((i) => / kl\. /.test(i.text))) return 24 * 60;
  return items.some((i) => i.id.endsWith('-wallet')) ? 5 : 10;
}

const stillThere = (gone, change) => !gone || (change && change.t > gone.t);

export function expected(model, state) {
  const bad = [];
  const records = new Map();
  for (const p of state.purchases) {
    if (p.id.startsWith('fee-') || p.id.startsWith('untracked-')) continue;
    for (const id of paymentsOf(model, p)) records.set(id, [...records.get(id) ?? [], p]);
  }
  for (const [id, pay] of model.payments) {
    const found = records.get(id) ?? [];
    if (pay.loose) continue;
    if (pay.kind === 'cash') {
      const items = new Set(pay.items.map((i) => i.id));
      const entries = state.cash.entries.filter((e) => e.mergedFrom?.some((x) => items.has(x)));
      if (entries.length !== 1) bad.push(`withdrawal ${id} is in the wallet ${entries.length} times`);
      continue;
    }
    const alive = stillThere(pay.gone, pay.change);
    let min = alive ? 1 : 0;
    let max = alive ? 1 : 0;
    if (pay.kind === 'told' && pay.items.length) {
      const [one, ...more] = [...pay.items].sort((a, b) => a.at - b.at);
      const limit = limitOf(pay.items);
      const far = more.filter((i) => minute(i.at) - minute(one.at) > limit).length;
      if (!pay.gone) max = 1 + far;
      else {
        min = 0;
        max = far + pay.items.filter((i) => i.at > pay.gone.first).length;
        if (pay.change && pay.change.t > pay.gone.t) {
          max = 1 + far;
          if (pay.items.length === 1) min = 1;
        }
      }
    }
    if (found.length < min) bad.push(`${id} is missing (${found.length}, expected ${min}); ${pay.gone ? 'deleted then edited later' : 'never deleted'}`);
    if (found.length > max) bad.push(`${id} is listed ${found.length} times (expected at most ${max})${pay.gone ? ', it was deleted' : ''}`);
    const change = pay.change;
    if (change && alive && found.length && !found.some((p) => p[change.field] === change.value)) {
      bad.push(`${id}: the last edit (${change.field} = ${change.value}, device ${change.d}) is gone; it has ${found.map((p) => p[change.field])}`);
    }
  }
  // One fee per withdrawal that had one.
  const withFee = [...model.payments.values()].filter((p) => p.kind === 'cash' && p.fee).length;
  const fees = state.purchases.filter((p) => p.id.startsWith('fee-')).length;
  if (fees !== withFee) bad.push(`there are ${fees} withdrawal fees, ${withFee} were charged`);
  // Two payments in one record.
  for (const p of state.purchases) {
    const ids = paymentsOf(model, p);
    if (ids.length > 1 && !p.id.startsWith('fee-')) bad.push(`two payments became one record: ${ids.join(' + ')}`);
  }
  const refunds = state.purchases.flatMap((p) => (p.refunds ?? []).flatMap((r) => [r.id, ...(r.also ?? [])]));
  for (const [id, r] of model.refunds) {
    const n = refunds.filter((x) => x === id).length;
    const parents = r.payments.map((x) => model.payments.get(x));
    if (r.loose) continue;
    if (r.gone && n) bad.push(`money back ${id} was taken back and is there again`);
    if (!r.gone && parents.length && parents.every((x) => !x.gone) && n !== 1) bad.push(`money back ${id} is there ${n} times`);
  }
  for (const [note, c] of model.cash) {
    if (c.loose) continue;
    const n = state.cash.entries.filter((e) => e.note === note).length;
    if (n !== (c.gone ? 0 : 1)) bad.push(`wallet money ${note} is there ${n} times${c.gone ? ', it was removed' : ''}`);
  }
  for (const [name, trip] of model.trips) {
    const found = state.trips.filter((x) => x.name === name);
    if (!trip.gone && found.length !== 1) bad.push(`trip ${name} is there ${found.length} times`);
  }
  for (const [name, p] of model.people) {
    const trip = model.trips.get(p.trip);
    if (trip && !trip.gone && state.people.filter((x) => x.name === name).length !== 1) bad.push(`companion ${name} is missing`);
  }
  for (const [name, value] of model.registers) {
    const [kind, key] = name.split(':');
    if (kind === 'budget' && !model.late && state.settings.monthBudget !== value) bad.push(`month budget is ${state.settings.monthBudget}, last set ${value}`);
    if (kind === 'theme' && !model.late && state.settings.theme !== value) bad.push(`theme is ${state.settings.theme}, last set ${value}`);
    if (kind === 'ignored' && state.subscriptions.ignored.includes(key) !== value) bad.push(`${key} ignored: expected ${value}`);
    if (kind === 'goal' && value !== null && !model.late && !model.aged) {
      const goals = state.goals.filter((g) => String(g.category) === key);
      if (goals.length !== 1 || goals[0].limit !== value) bad.push(`goal ${key}: ${JSON.stringify(goals.map((g) => g.limit))}, last set ${value}`);
    }
    if (kind === 'settle' && !model.trips.get(value)?.gone) {
      const n = state.trips.flatMap((x) => x.settlements ?? []).filter((x) => x.amount === Number(key)).length;
      if (n !== 1) bad.push(`settle-up ${key} is there ${n} times`);
    }
  }
  for (const title of model.rules.keys()) {
    const n = state.rules.filter((r) => r.title === title).length;
    if (n !== 1) bad.push(`taught rule ${title} is there ${n} times`);
  }
  for (const [id, split] of model.splits) {
    const pay = model.payments.get(id);
    const found = records.get(id) ?? [];
    if (!pay || pay.gone || found.length !== 1) continue;
    const have = state.splits[found[0].id];
    if (split.who) {
      if (model.trips.get(split.trip)?.gone) continue;
      const person = state.people.find((x) => x.name === split.who);
      if (!have || !person || !(have.parts[person.id] > 0)) bad.push(`split of ${id} with ${split.who} is gone`);
    } else if (have) bad.push(`split of ${id} was removed and is back`);
  }
  return bad;
}

/** Nothing a person wrote is readable in Drive. */
export function sealed(fleet, model) {
  for (const [name, file] of fleet.storage.files) {
    const raw = Buffer.from(file.bytes).toString('latin1');
    for (const secret of model.secrets) assert.ok(!raw.includes(secret), `"${secret}" is readable in ${name}`);
  }
}

/** A new device that knows the passphrase reads everything. */
export async function freshReads(world, build, seed, options) {
  takeOver(seed + 99, options);
  sim.time = world.end;
  try {
    const fresh = await makeDevice(world.fleet, world.fleet.devices.length, build);
    assert.equal(await turnOn(fresh), null, 'a new device joins');
    const { error } = await fresh.run();
    assert.equal(error, undefined, 'a new device reads the copies');
    return fresh;
  } finally {
    giveBack();
  }
}
