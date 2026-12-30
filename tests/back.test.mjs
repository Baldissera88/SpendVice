import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { pageOf, parentOf, back } from '../www/js/back.js';
import { DICTS, LANGUAGES } from '../www/js/i18n/index.js';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the home page, under any of its addresses', () => {
  for (const address of ['', '#', '#home', '#add', '#add/cash', 'https://localhost/', 'https://localhost/#home']) {
    assert.equal(pageOf(address), 'home', address);
  }
  assert.equal(pageOf('#settings/backup'), 'settings/backup');
  assert.equal(pageOf('https://localhost/#purchases'), 'purchases');
});

test('where Back leads without an earlier page', () => {
  assert.equal(parentOf('settings/backup'), '#settings');
  assert.equal(parentOf('settings/teach/x'), '#settings');
  assert.equal(parentOf('split/abc'), '#trips');
  assert.equal(parentOf('settings'), '#home');
  assert.equal(parentOf('insights'), '#home');
});

test('nothing is done behind the lock cover', (context) => {
  globalThis.document = { querySelector: (selector) => (selector === 'dialog.lock-cover' ? {} : null) };
  context.after(() => { delete globalThis.document; });
  assert.equal(back(), false);
});

test('every language has the texts of the question', () => {
  for (const code of LANGUAGES) {
    for (const key of ['back.discardTitle', 'back.discard', 'back.keep']) assert.ok(DICTS[code][key], `${code}: ${key}`);
  }
});

test('the activity asks the web app, and keeps the plugins it registers', () => {
  const java = source('android/app/src/main/java/dk/baldissera/spendvice/MainActivity.java');
  assert.ok(java.indexOf('addCallback(this, backCallback)') > java.indexOf('super.onCreate('));
  assert.match(java, /window\.spendviceBack\(\) === true/);
  assert.match(java, /web\.getVisibility\(\) != View\.VISIBLE/);
  for (const name of ['Spend', 'Rules', 'Backup', 'Widget', 'Billing', 'Reminder', 'Quick', 'Lock']) {
    assert.ok(java.includes(`registerPlugin(${name}Plugin.class);`), name);
  }
});
