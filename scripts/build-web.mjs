// Builds the web edition from www/ into web-dist/ (not committed). Run: npm run build:web
// The folder is then published on the address chosen for the web edition (WEB_APP_URL in www/js/config.js).
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Every file below `dir` as a path with '/', sorted. */
export function list(dir, prefix = '') {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('.')) return [];
    const path = `${prefix}${entry.name}`;
    return entry.isDirectory() ? list(dir, `${path}/`) : [path];
  }).sort();
}

/** The published files by path, without writing anything. */
export function build(root = ROOT) {
  const www = join(root, 'www');
  const files = new Map(list(www).map((path) => [path, readFileSync(join(www, path))]));
  const hash = createHash('sha256');
  for (const [path, data] of files) hash.update(`${path}\0${data.length}\0`).update(data);
  const content = hash.digest('hex').slice(0, 16);
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

  const shell = [...files.keys()].filter((path) => path !== 'sw.js');
  let worker = files.get('sw.js').toString('utf8');
  for (const [from, to] of [
    ["const VERSION = 'dev';", `const VERSION = '${version}-${content}';`],
    ['const FILES = [];', `const FILES = ${JSON.stringify(shell)};`],
  ]) {
    if (!worker.includes(from)) throw new Error(`www/sw.js no longer has: ${from}`);
    worker = worker.replace(from, () => to);
  }
  files.set('sw.js', Buffer.from(worker));
  files.set('version.json', Buffer.from(`${JSON.stringify({ version, hash: content })}\n`));
  return files;
}

export function write(out = join(ROOT, 'web-dist'), files = build()) {
  rmSync(out, { recursive: true, force: true });
  for (const [path, data] of files) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), data);
  }
  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const out = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'web-dist');
  const files = write(out);
  console.log(`${files.size} files in ${out}`);
}
