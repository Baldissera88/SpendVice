// node tests/fuzz/run.mjs <profile> <first seed> <count> [shrink]
import { attempt, shrink } from './check.mjs';
import { profile } from './profiles.mjs';

const [name, from = '1', count = '100', mode] = process.argv.slice(2);
const kinds = new Map();
let ops = 0;
const started = performance.now();
for (let seed = Number(from); seed < Number(from) + Number(count); seed++) {
  const spec = profile(name, seed);
  ops += spec.steps;
  const bad = await attempt(spec);
  if (!bad) continue;
  const key = bad.split('\n')[0].replace(/[\d.]+|[bcdfghjklm]{3,}/g, '');
  if (!kinds.has(key)) kinds.set(key, []);
  kinds.get(key).push([seed, bad.split('\n')[0].slice(0, 220)]);
}
console.log(`${name}: ${count} runs, ${ops} operations, ${((performance.now() - started) / 1000).toFixed(0)} s`);
for (const [, list] of [...kinds].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${list.length}x  seeds ${list.slice(0, 6).map((x) => x[0]).join(',')}  e.g. ${list[0][1]}`);
}
if (mode === 'shrink') {
  for (const [, list] of [...kinds].slice(0, 6)) {
    const out = await shrink(profile(name, list[0][0]));
    if (!out) continue;
    console.log(`\n=== seed ${out.spec.seed}, ${out.spec.devices} devices, ${out.ops.length} ops ===\n${out.log.join('\n')}\n--> ${out.text}`);
    console.log(JSON.stringify({ devices: out.spec.devices, ops: out.ops }));
  }
}
