// One random history: run it and say everything that is wrong afterwards.

import assert from 'node:assert/strict';
import { sim, workingTree, release, takeOver, giveBack, makeFleet, random } from './world.mjs';
import { run, script, apply, newModel } from './random.mjs';
import { converged, whole, expected, sealed, freshReads } from './invariants.mjs';

/**
 * `spec` is {seed, devices, steps, old: indices of devices on 2.4.0, weights, late, strict}.
 * With `strict` (right clocks, nothing restored or deleted from Drive) what the person did is
 * checked too. Returns null or the text of what is wrong.
 */
export async function attempt(spec, ops = null) {
  const tree = await workingTree();
  const older = spec.old?.length ? await release() : null;
  const builds = Array.from({ length: spec.devices }, (_, i) => (spec.old?.includes(i) && older ? older : tree));
  ops ??= script(spec.seed, spec);
  const trace = spec.trace ? [] : null;
  try {
    const world = await run(ops, { builds, seed: spec.seed, late: spec.late, trace, ...spec.run });
    world.end = sim.time;
    const { fleet, model } = world;
    spec.world = world;
    converged(fleet.devices);
    for (const d of fleet.devices) whole(d.ctx.state);
    sealed(fleet, model);
    if (spec.strict !== false) {
      const bad = expected(model, fleet.devices[0].ctx.state);
      assert.ok(!bad.length, bad.join('\n'));
    }
    if (spec.fresh !== false) {
      const before = converged(fleet.devices);
      const fresh = await freshReads(world, builds[0], spec.seed, { cheapKeys: spec.run?.keys !== false });
      const { view } = await import('./invariants.mjs');
      assert.deepEqual(view(fresh.ctx.state), before, 'a new device sees something else');
    }
    return null;
  } catch (error) {
    giveBack();
    return error.message.slice(0, 1500);
  } finally {
    if (trace) spec.log = trace;
  }
}

/** The fewest operations (and devices) that still fail in the same way. */
export async function shrink(spec, kind = (text) => text.split('\n')[0].replace(/[\d.]+|[bcdfghjklm]{3,}/g, '')) {
  let ops = script(spec.seed, spec);
  const first = await attempt(spec, ops);
  if (!first) return null;
  const want = kind(first);
  const fails = async (list, s = spec) => {
    const got = await attempt(s, list);
    return got !== null && kind(got) === want;
  };
  for (let size = Math.ceil(ops.length / 2); size >= 1; size = Math.floor(size / 2)) {
    for (let at = 0; at < ops.length;) {
      const less = [...ops.slice(0, at), ...ops.slice(at + size)];
      if (await fails(less)) ops = less;
      else at += size;
    }
  }
  for (let devices = 2; devices < spec.devices; devices++) {
    if (await fails(ops, { ...spec, devices })) {
      spec = { ...spec, devices };
      break;
    }
  }
  const log = { ...spec, trace: true };
  const text = await attempt(log, ops);
  return { spec, ops, text, log: log.log };
}

/** The same things done with sync never turned on, on one build: the state afterwards. */
export async function syncOff(build, seed, steps = 60) {
  const local = ['add', 'edit', 'del', 'pay', 'again', 'refund', 'unrefund', 'topup', 'untop', 'withdraw', 'cashbuy', 'count',
    'trip', 'editTrip', 'delTrip', 'person', 'split', 'unsplit', 'settle', 'goal', 'budget', 'rule', 'ignore', 'theme', 'time', 'days'];
  takeOver(seed);
  try {
    const fleet = await makeFleet([build]);
    const world = { fleet, model: newModel(), rnd: random(seed), queue: [], trace: null };
    for (const op of script(seed, { steps, devices: 1, only: local })) await apply(world, op);
    assert.equal(fleet.storage.files.size, 0, 'something was written to Drive with sync off');
    return JSON.parse(JSON.stringify(fleet.devices[0].ctx.state));
  } finally {
    giveBack();
  }
}
