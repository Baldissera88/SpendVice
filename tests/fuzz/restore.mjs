// A backup from the middle of a random history, restored at a quiet point with each of the answers.
// What may be on the devices afterwards follows from the two files alone.

import assert from 'node:assert/strict';
import { sim, workingTree, release, giveBack, PASS } from './world.mjs';
import { run, script, apply, conclude } from './random.mjs';
import { converged, whole, view } from './invariants.mjs';

// What a cash count wrote down is worked out from the rest, so it is not held to here.
const byId = (state) => new Map(view(state).purchases.filter((p) => !p.id.startsWith('untracked-')).map((p) => [p.id, p]));

export async function restored(seed, answer, { old = [] } = {}) {
  const tree = await workingTree();
  const older = old.length ? await release() : null;
  const spec = { seed, devices: 2 + (seed % 2), steps: 30 };
  const ops = script(seed, { ...spec, weights: { months: 0, pause: 0, resume: 0 } });
  const builds = Array.from({ length: spec.devices }, (_, i) => (old.includes(i) ? older : tree));
  try {
    await run(ops.slice(0, 15), {
      builds,
      seed,
      after: async (world) => {
        const [a, b] = world.fleet.devices;
        const file = structuredClone(b.ctx.state);
        for (const op of ops.slice(15)) await apply(world, op);
        world.queue.length = 0;
        await conclude(world);
        const was = byId(a.ctx.state);
        const backup = byId(file);
        sim.time += 60_000;
        await b.as(async () => {
          await b.build.replaceState(b.ctx, (before) => b.build.keepPhoneSettings(structuredClone(file), before), b.saveRestored);
          if (answer === 'only') await b.sync.stop({ removeRemote: false });
          else {
            if (answer === 'replace') await b.sync.preview('replace', b.ctx.state);
            await b.sync.adopt(answer, { confirmed: answer === 'replace' });
          }
        });
        if (answer === 'only') {
          for (const d of world.fleet.devices) if (d !== b) await d.run();
          assert.deepEqual(byId(a.ctx.state), was, '"only this device" changed another device');
          assert.deepEqual([...byId(b.ctx.state).keys()].sort(), [...backup.keys()].sort(), 'the restored device');
          await b.as(() => b.sync.start({ passphrase: PASS, create: false, adopt: 'combine' }));
        }
        await conclude(world);
        converged(world.fleet.devices);
        for (const d of world.fleet.devices) whole(d.ctx.state);
        const now = byId(a.ctx.state);
        if (answer === 'replace') {
          assert.deepEqual([...now.keys()].sort(), [...backup.keys()].sort(), '"replace everywhere" left other purchases than the backup\'s');
          for (const [id, p] of backup) assert.deepEqual([now.get(id).amount, now.get(id).note], [p.amount, p.note], `replace: ${id}`);
          return;
        }
        // Money back that was taken back since the backup returns with it, as the Sync page says.
        const bare = ({ refunds, refunded, ...rest }) => rest;
        for (const [id, p] of was) assert.deepEqual(bare(now.get(id) ?? {}), bare(p), `${answer}: ${p.merchant} of the copies was changed or removed`);
        const inside = new Set([...now.values()].flatMap((p) => p.mergedFrom));
        for (const [id, p] of backup) {
          assert.ok(now.has(id) || p.mergedFrom.some((x) => inside.has(x)), `${answer}: ${p.merchant} of the backup did not come back`);
        }
        for (const id of now.keys()) assert.ok(was.has(id) || backup.has(id), `${answer}: a purchase from nowhere ${id}`);
      },
    });
    return null;
  } catch (error) {
    giveBack();
    return error.message.slice(0, 600);
  }
}
