import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build, list, write } from '../scripts/build-web.mjs';

test('the web build holds the app, a versioned worker and version.json', () => {
  const files = build();
  for (const path of ['index.html', 'sw.js', 'version.json', 'manifest.webmanifest', 'js/app.js', 'js/old.js', 'unsupported.html']) {
    assert.ok(files.has(path), `missing ${path}`);
  }
  const { version, hash } = JSON.parse(files.get('version.json').toString('utf8'));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.match(hash, /^[0-9a-f]{16}$/);
  const worker = files.get('sw.js').toString('utf8');
  assert.ok(worker.includes(`const VERSION = '${version}-${hash}';`), 'the worker carries the build version');
  assert.ok(!worker.includes('const FILES = [];'), 'the worker lists the files to keep');
  assert.ok(![...files.keys()].some((path) => path.split('/').some((part) => part.startsWith('.'))), 'no hidden files');
});

test('the same source gives the same build, and writing it gives those files', () => {
  const first = build();
  const second = build();
  assert.deepEqual([...first.keys()], [...second.keys()]);
  assert.equal(first.get('version.json').toString(), second.get('version.json').toString());
  const out = mkdtempSync(join(tmpdir(), 'spendvice-web-'));
  try {
    write(out, first);
    assert.deepEqual(list(out), [...first.keys()].sort());
    assert.equal(readFileSync(join(out, 'sw.js'), 'utf8'), first.get('sw.js').toString('utf8'));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
