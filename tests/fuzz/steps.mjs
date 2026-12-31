// Every place a round can be cut short: the app killed at each step of it, and each transport call
// failing in each way. Afterwards the devices must hold what they hold when nothing went wrong.

import assert from 'node:assert/strict';
import { sim, takeOver, giveBack, makeFleet, turnOn, workingTree, release } from './world.mjs';
import { converged, whole, view } from './invariants.mjs';

const DAY = 86_400_000;

const add = (d, merchant, amount, extra = {}) => d.build.saveEdit(d.ctx.state, null, {
  at: new Date(sim.time - DAY).toISOString(), merchant, amount, currency: 'DKK', category: '', note: '', ...extra,
});
const find = (d, merchant) => d.ctx.state.purchases.find((p) => p.merchant === merchant);
const change = (d, merchant, field, value) => {
  const p = find(d, merchant);
  d.build.saveEdit(d.ctx.state, p.id, {
    at: p.at, merchant: p.merchant, category: p.category, amount: p.amount, currency: p.currency, note: p.note, home: undefined, [field]: value,
  });
};
const drop = (d, merchant) => { d.ctx.state.purchases = d.ctx.state.purchases.filter((p) => p.merchant !== merchant); };
const notice = (d, merchant, posted) => d.build.ingest(d.ctx.state, [{
  id: `${merchant}-${d.index}`, pkg: 'com.example.bank', appLabel: 'Eksempel Bank', title: 'Eksempel Bank', text: `12.00 DKK ${merchant}`,
  merchant, amount: 12, currency: 'DKK', postedAt: posted,
}]);

async function restore(d, file, answer) {
  d.restoring = true;
  return d.as(async () => {
    try {
      await d.build.replaceState(d.ctx, (before) => d.build.keepPhoneSettings(structuredClone(file), before), d.saveRestored);
      d.restored = true;
      if (answer === 'replace') await d.sync.preview('replace', d.ctx.state);
      await d.sync.adopt(answer, { confirmed: answer === 'replace' });
    } catch {
      // The screen says so; the question stays.
    }
    if (d.killed) await d.revive();
  });
}

/** Two devices with work waiting on both; `victim` is what is cut short on the second. */
export const SCENES = {
  async round(a, b) {
    for (const d of [a, b]) {
      notice(d, 'Lyng Bageri', sim.time - 2 * DAY);
      await d.changed();
    }
    await a.run();
    change(a, 'Havne Cafe', 'note', 'from the first');
    drop(a, 'Skovbo Marked');
    add(a, 'Rav Butik', 75);
    await a.changed();
    await a.run();
    change(b, 'Klit Kro', 'amount', 250);
    drop(b, 'Aa Torv');
    add(b, 'Pile Kiosk', 12);
    await b.changed();
    return () => b.run();
  },
  async combine(a, b) {
    const file = structuredClone(b.ctx.state);
    change(a, 'Havne Cafe', 'note', 'from the first');
    drop(a, 'Skovbo Marked');
    add(a, 'Rav Butik', 75);
    await a.changed();
    await a.run();
    await b.run();
    add(b, 'Pile Kiosk', 12);
    await b.changed();
    return () => restore(b, file, 'combine');
  },
  async replace(a, b) {
    const file = structuredClone(b.ctx.state);
    change(a, 'Havne Cafe', 'note', 'from the first');
    drop(a, 'Skovbo Marked');
    add(a, 'Rav Butik', 75);
    await a.changed();
    await a.run();
    await b.run();
    return () => restore(b, file, 'replace');
  },
};

/**
 * One scene with one thing going wrong on the second device: `trouble` is null, {kill: step} or
 * {kind, after}. Returns {view, happened}.
 */
export async function scene(name, trouble, { old = [] } = {}) {
  const tree = await workingTree();
  const older = old.length ? await release() : null;
  takeOver(11);
  const quiet = { error: console.error, warn: console.warn };
  console.error = () => {};
  console.warn = () => {};
  try {
    const fleet = await makeFleet([0, 1].map((i) => (old.includes(i) ? older : tree)));
    const [a, b] = fleet.devices;
    assert.equal(await turnOn(a, true), null);
    for (const [shop, amount] of [['Havne Cafe', 30], ['Skovbo Marked', 120], ['Klit Kro', 200], ['Aa Torv', 45]]) add(a, shop, amount);
    await a.changed();
    await a.run();
    assert.equal(await turnOn(b), null);
    await b.run();
    sim.time += 60_000;
    const victim = await SCENES[name](a, b);
    let happened = false;
    if (trouble?.kind) {
      b.fault = { ...trouble };
      await victim();
      happened = !b.fault;
      b.fault = null;
    } else if (trouble) {
      b.steps = 0;
      b.killAt = trouble.kill;
      await victim().catch(() => {});
      happened = b.killAt === null;
      b.killAt = null;
      if (b.killed) await b.revive();
    } else await victim();
    // Killed before anything of the restore was stored: the person does it again.
    if (trouble && 'kill' in trouble && b.restoring && !b.restored) {
      await victim();
    }
    // A restore that was never answered is answered the same way at the next start.
    if (b.sync.status().choice && !b.sync.status().choice.mode) {
      await b.as(async () => {
        if (name === 'replace') await b.sync.preview('replace', b.ctx.state);
        await b.sync.adopt(name === 'replace' ? 'replace' : 'combine', { confirmed: name === 'replace' });
      });
    }
    for (let i = 0; i < 4; i++) {
      for (const d of [a, b]) {
        sim.time += 1000;
        const { error } = await d.run();
        assert.equal(error, undefined);
      }
    }
    converged(fleet.devices);
    for (const d of fleet.devices) whole(d.ctx.state);
    const got = view(a.ctx.state);
    return {
      happened,
      view: got.purchases.map((p) => `${p.merchant}:${p.amount}:${p.note}`).sort(),
    };
  } finally {
    console.error = quiet.error;
    console.warn = quiet.warn;
    giveBack();
  }
}

/** Every trouble of a scene. Returns what differs from the untroubled run. */
export async function sweep(name, options = {}, stride = 1) {
  const want = (await scene(name, null, options)).view;
  const bad = [];
  let tried = 0;
  const attempt = async (trouble) => {
    tried++;
    try {
      const got = await scene(name, trouble, options);
      if (got.view.join() !== want.join()) bad.push(`${name} ${JSON.stringify(trouble)}: ${got.view.join(', ')} (not ${want.join(', ')})`);
      return got.happened;
    } catch (error) {
      bad.push(`${name} ${JSON.stringify(trouble)}: ${error.message.split('\n')[0]}`);
      return true;
    }
  };
  for (let kill = 0; kill < 60; kill += stride) if (!await attempt({ kill })) break;
  for (const kind of ['offline', 'quota', 'lost', 'failed', 'half', 'short']) {
    for (let after = 0; after < 30; after += stride) if (!await attempt({ kind, after })) break;
  }
  return { bad, tried, want };
}
