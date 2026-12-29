import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DICTS, LANGUAGES, PARTS, t, tn, setLocale, locale, language, matchLanguage, fmtMoney, fmtDate, decimalSeparator,
} from '../www/js/i18n/index.js';
import { CATEGORIES } from '../www/js/categories.js';
import { FEATURES, FREE } from '../www/js/pro.js';

const WWW = fileURLToPath(new URL('../www/', import.meta.url));

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) return entry.name === 'i18n' ? [] : files(path);
  return entry.name.endsWith('.js') ? [path] : [];
});

/** Every literal key: t('…'), tn('…') and the data-i18n attributes of index.html. */
function usedKeys() {
  const plain = new Set();
  const counted = new Set();
  for (const file of files(join(WWW, 'js'))) {
    const source = readFileSync(file, 'utf8');
    for (const [, fn, , key] of source.matchAll(/(?<![\w.])(tn?)\(\s*(['"`])([\w.]+)\2/g)) (fn === 't' ? plain : counted).add(key);
  }
  for (const [, key] of readFileSync(join(WWW, 'index.html'), 'utf8').matchAll(/data-i18n(?:-label)?="([^"]+)"/g)) plain.add(key);
  return { plain, counted };
}

const placeholders = (text) => [...text.matchAll(/\{\w+\}/g)].map(([x]) => x).sort().join();

test('every key the app uses exists in English', () => {
  const { plain, counted } = usedKeys();
  assert.ok(plain.size > 150, `only ${plain.size} keys found`);
  const missing = [...plain].filter((key) => !(key in DICTS.en));
  missing.push(...[...counted].flatMap((key) => [`${key}.one`, `${key}.other`]).filter((key) => !(key in DICTS.en)));
  assert.deepEqual(missing, []);
});

test('keys built at run time exist too', () => {
  const keys = [
    ...CATEGORIES.map((id) => `category.${id}`),
    ...FEATURES.map((id) => `pro.feature.${id}`),
    ...FREE.map((id) => `pro.${id}`),
  ];
  assert.deepEqual(keys.filter((key) => !(key in DICTS.en)), []);
});

test('Danish is complete, and no language has keys English does not know', () => {
  assert.deepEqual(Object.keys(DICTS.en).filter((key) => !(key in DICTS.da)), []);
  for (const code of LANGUAGES) {
    for (const [key, text] of Object.entries(DICTS[code])) {
      assert.ok(key in DICTS.en, `${code}: unknown key ${key}`);
      assert.equal(placeholders(text), placeholders(DICTS.en[key]), `${code}: placeholders of ${key}`);
    }
  }
});

test('feature files only hold keys of their own namespace', async () => {
  for (const part of PARTS) {
    for (const code of LANGUAGES) {
      const { default: dict } = await import(`../www/js/i18n/parts/${part}.${code}.js`);
      assert.deepEqual(Object.keys(dict).filter((key) => !key.startsWith(`${part}.`)), [], `${part}.${code}.js`);
    }
  }
});

test('a feature file never replaces a text of the core files', async () => {
  for (const code of LANGUAGES) {
    const { default: core } = await import(`../www/js/i18n/${code}.js`);
    for (const part of PARTS) {
      const { default: dict } = await import(`../www/js/i18n/parts/${part}.${code}.js`);
      assert.deepEqual(Object.keys(dict).filter((key) => key in core), [], `${part}.${code}.js`);
    }
  }
});

test('the language follows the device unless one is picked', () => {
  setLocale('system', ['it-IT', 'de-AT', 'en-US']);
  assert.deepEqual([language(), locale()], ['de', 'de-AT']);
  setLocale('system', ['it-IT']);
  assert.deepEqual([language(), locale()], ['en', 'en-GB']);
  setLocale('system', ['nn-NO']);
  assert.equal(language(), 'nb');
  setLocale('da', ['en-US']);
  assert.deepEqual([language(), locale()], ['da', 'da-DK']);
  assert.equal(matchLanguage('zh-Hant-TW'), 'zh');
  assert.equal(matchLanguage('fi'), null);
});

test('texts, plurals, money and dates follow the locale', () => {
  setLocale('da', []);
  assert.equal(t('nav.home'), 'Oversigt');
  assert.equal(t('budget.left', { amount: '5' }), '5 tilbage');
  assert.equal(t('no.such.key'), 'no.such.key');
  assert.equal(tn('common.purchases', 1), '1 køb');
  assert.equal(fmtMoney(1234.5, 'DKK').replace(/\s/g, ' '), '1.234,50 kr.');
  assert.equal(fmtMoney(null, 'DKK'), '–');
  assert.equal(decimalSeparator(), ',');
  assert.match(fmtDate('2026-06-10'), /10\. jun\. 2026/);
  setLocale('system', ['en-US']);
  assert.equal(tn('common.purchases', 2), '2 purchases');
  assert.equal(fmtMoney(1234.5, 'USD'), '$1,234.50');
  // A language without its own texts falls back to English.
  setLocale('sv', []);
  if (!Object.keys(DICTS.sv).length) assert.equal(tn('common.purchases', 1), '1 purchase');
});
