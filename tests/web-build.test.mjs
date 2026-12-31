import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build, list } from '../scripts/build-web.mjs';

const APP = fileURLToPath(new URL('../docs/app/', import.meta.url));
const digest = (data) => createHash('sha256').update(data).digest('hex');

test('docs/app is a fresh build of www (run: npm run build:web)', () => {
  assert.ok(existsSync(APP), 'docs/app is missing: run npm run build:web');
  const fresh = Object.fromEntries([...build()].map(([path, data]) => [path, digest(data)]));
  const published = Object.fromEntries(list(APP).map((path) => [path, digest(readFileSync(join(APP, path)))]));
  const paths = [...new Set([...Object.keys(fresh), ...Object.keys(published)])];
  assert.deepEqual(paths.filter((path) => fresh[path] !== published[path]), [], 'out of date: run npm run build:web');
});
