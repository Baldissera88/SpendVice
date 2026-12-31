// Start-up reads the texts of one language, not of eight. In Node every language is read at once
// (www/js/i18n/index.js), so what the app does is run in a process where that is turned off.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const INDEX = new URL('../www/js/i18n/index.js', import.meta.url);

test('only English is imported when the app starts', () => {
  const source = readFileSync(INDEX, 'utf8');
  const files = [...source.matchAll(/^(?:import|export)\s[^;]*?from\s+'([^']+)'/gm)].map(([, file]) => file);
  assert.ok(files.length > 10);
  assert.deepEqual(files.filter((file) => !/(^\.\/en\.js|\.en\.js)$/.test(file)), []);
  // A top-level await outside the branch for Node would change the order the app's modules run in.
  assert.doesNotMatch(source, /^\s*(const .*= )?await /m);
});

/** Runs `script` as the app sees the module: with `i18n` imported and no other language read. */
function inApp(script) {
  const code = `process.getBuiltinModule = undefined; const i18n = await import(${JSON.stringify(INDEX.href)});
    const out = []; ${script}; console.log(JSON.stringify(out));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }));
}

test('another language is fetched when it is asked for, and the old one stays until it is here', () => {
  const out = inApp(`
    i18n.onLanguage(() => out.push('late ' + i18n.language()));
    out.push(Object.keys(i18n.DICTS).join());
    const wait = i18n.setLocale('da', []);
    out.push(i18n.language(), i18n.t('nav.home'));
    await wait;
    out.push(i18n.language(), i18n.locale(), i18n.t('nav.home'), Object.keys(i18n.DICTS).join());
    await i18n.setLocale('da', []);
  `);
  assert.deepEqual(out, ['en', 'en', 'Home', 'late da', 'da', 'da-DK', 'Oversigt', 'en,da']);
});

test('the last language asked for wins, and an English one needs no wait', () => {
  const out = inApp(`
    i18n.onLanguage(() => out.push('late ' + i18n.language()));
    const first = i18n.setLocale('de', []);
    const second = i18n.setLocale('system', ['sv-SE']);
    await Promise.all([first, second]);
    out.push(i18n.language());
    const third = i18n.setLocale('fr', []);
    i18n.setLocale('en', []);
    out.push(i18n.language());
    await third;
    out.push(i18n.language());
  `);
  assert.deepEqual(out, ['late sv', 'sv', 'en', 'en']);
});

test('every language can be read the way the app reads it', () => {
  const out = inApp(`
    for (const code of i18n.LANGUAGES) await i18n.setLocale(code, []);
    out.push(...i18n.LANGUAGES.map((code) => Object.keys(i18n.DICTS[code] ?? {}).length));
  `);
  assert.equal(out.length, 8);
  assert.ok(out.every((n) => n > out[0] * 0.9), String(out));
});

test('a language that could not be loaded is tried again when it is asked for again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spendvice-i18n-'));
  try {
    cpSync(new URL('../www/js/i18n/', import.meta.url), join(dir, 'i18n'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    const code = `import { renameSync } from 'node:fs';
      process.getBuiltinModule = undefined; console.error = () => {};
      const i18n = await import(${JSON.stringify(pathToFileURL(join(dir, 'i18n/index.js')).href)});
      const file = ${JSON.stringify(join(dir, 'i18n/da.js'))};
      renameSync(file, file + '.away');
      await i18n.setLocale('da', []);
      const out = [i18n.language()];
      renameSync(file + '.away', file);
      await i18n.setLocale('da', []);
      out.push(i18n.language(), i18n.t('nav.home'));
      console.log(JSON.stringify(out));`;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(out), ['en', 'da', 'Oversigt']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
