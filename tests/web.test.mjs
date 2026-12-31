import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { environment, webRoute } from '../www/js/platform.js';
import { build } from '../scripts/build-web.mjs';

globalThis.window = {};
const { parseLink, linkRoute, savedBefore, noteSaved } = await import('../www/js/quickadd.js');

const browser = (hostname, search = '', more = {}) => ({ window: { location: { hostname, search }, ...more } });
const phone = { Capacitor: { isNativePlatform: () => true } };

test('the Android app, the tests and a browser are told apart', () => {
  assert.equal(environment(browser('localhost', '', phone)), 'native');
  assert.equal(environment(browser('localhost', '?fake=1', { ...phone, __SPENDVICE_TEST__: true })), 'native');
  assert.equal(environment(browser('example.github.io')), 'web');
  assert.equal(environment(browser('127.0.0.1')), 'web');
  assert.equal(environment(browser('127.0.0.1', '', { __SPENDVICE_TEST__: true })), 'test');
  assert.equal(environment(browser('127.0.0.1', '?fake=1')), 'test');
  // A link can not turn the stand-in on in the published app.
  assert.equal(environment(browser('example.github.io', '?fake=1')), 'web');
  assert.equal(environment({ window: {}, process: { versions: { node: '24' } } }), 'test');
});

test('pages that need a phone lead to Settings on a computer', () => {
  for (const hash of ['#pro', '#settings/consent', '#settings/teach', '#settings/teach/n%201', '#settings/receipts', '#settings/lock']) {
    assert.equal(webRoute(hash), 'settings', hash);
  }
  for (const hash of ['', '#home', '#add', '#settings', '#settings/backup', '#settings/import', '#settings/privacy', '#settings/sync', '#subscriptions']) {
    assert.equal(webRoute(hash), null, hash);
  }
});

test('the published files are www with the worker filled in', () => {
  const files = build();
  const { version, hash } = JSON.parse(files.get('version.json'));
  assert.equal(version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
  const worker = String(files.get('sw.js'));
  assert.ok(worker.includes(`const VERSION = '${version}-${hash}';`));
  const shell = JSON.parse(/const FILES = (\[.*?\]);/.exec(worker)[1]);
  assert.deepEqual(shell, [...files.keys()].filter((f) => f !== 'sw.js' && f !== 'version.json'));
  for (const path of ['index.html', 'unsupported.html', 'js/app.js', 'css/desktop.css', 'manifest.webmanifest', 'icons/icon-192.png']) {
    assert.ok(shell.includes(path), path);
  }
  // The same input gives the same output, or the check below could never pass.
  assert.deepEqual(build(), files);
});

test('the manifest works below any folder and its icons exist', () => {
  const files = build();
  const manifest = JSON.parse(files.get('manifest.webmanifest'));
  assert.deepEqual([manifest.start_url, manifest.scope], ['./', './']);
  for (const icon of manifest.icons) {
    const png = files.get(icon.src);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes, icon.src);
  }
});

test('every import of the published files is published', () => {
  const files = build();
  for (const [path, data] of files) {
    if (!path.endsWith('.js') || path === 'sw.js') continue;
    for (const [, target] of String(data).matchAll(/(?:\bfrom|^import|\bimport\()\s*'(\.[^']+)'/gm)) {
      const name = new URL(target, `https://x/${path}`).pathname.slice(1);
      assert.ok(files.has(name), `${path} imports ${target}`);
    }
  }
});

const link = (query) => parseLink(query, 'DKK');

test('a link says what to fill in', () => {
  assert.deepEqual(link('amount=45.50&shop=Example%20Shop&currency=SEK&note=lunch+%26+coffee'),
    { amount: 45.5, currency: 'SEK', merchant: 'Example Shop', note: 'lunch & coffee' });
  // As an iPhone hands the amount over.
  for (const [text, amount, currency] of [
    ['45,50', 45.5, 'DKK'], ['kr 45,50', 45.5, 'DKK'], ['45,50 kr.', 45.5, 'DKK'], ['kr\u00a045,50', 45.5, 'DKK'],
    ['DKK 45.50', 45.5, 'DKK'], ['SEK150.00', 150, 'SEK'], ['€1.299,50', 1299.5, 'EUR'], ['$4.50', 4.5, 'USD'], ['1,299.50 USD', 1299.5, 'USD'],
  ]) {
    const read = link(new URLSearchParams({ amount: text }).toString());
    assert.deepEqual([read.amount, read.currency], [amount, currency], text);
  }
  // The currency given beside the amount wins.
  assert.equal(link('amount=kr%2010&currency=nok').currency, 'NOK');
});

test('a doubtful or hostile link never throws, and nothing in it asks for saving', () => {
  for (const amount of ['', 'abc', '-45,50 kr', '0', '12 x 5', '99999999999999999999', '<script>', 'NaN', 'Infinity', '.5.', '%']) {
    const read = link(new URLSearchParams({ amount }).toString());
    assert.ok(read.amount === null || (read.amount > 0 && read.amount <= 1e9), amount);
  }
  assert.deepEqual(Object.keys(link('amount=45&shop=x&save=1')).sort(), ['amount', 'currency', 'merchant', 'note']);
  for (const query of [undefined, null, '', '%%%', '&&&=', 'amount=%E0%A4%A', `shop=${'x'.repeat(5000)}`, '__proto__=1&constructor=2']) {
    const read = link(query);
    assert.equal(read.currency, 'DKK');
    assert.ok(read.merchant.length <= 60 && read.note.length <= 200);
  }
  const read = link(new URLSearchParams({ amount: '5', shop: ' <img src=x>\n\u202eShop ', note: 'n'.repeat(500) }).toString());
  assert.equal(read.merchant, '<img src=x> Shop');
  assert.equal(read.note.length, 200);
});

test('the router takes a link with a query', () => {
  for (const good of ['add', 'add/cash', 'add?amount=1', 'add/cash?amount=1&shop=a%2Fb']) assert.equal(linkRoute(good), good);
  for (const bad of ['add?x#y', 'settings?add', 'add/x?amount=1', `add?${'a'.repeat(3000)}`]) assert.equal(linkRoute(bad), null, bad.slice(0, 20));
});

test('a link whose purchase was saved within a minute is noticed, and only a fingerprint is kept', () => {
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  const one = link('amount=45&shop=Kiosk%20Eksempel');
  // Opened but not saved: nothing to ask about.
  assert.equal(savedBefore(one, store, 1000), false);
  assert.equal(savedBefore(one, store, 2000), false);
  noteSaved(one, store, 2000);
  assert.equal(savedBefore(one, store, 30_000), true);
  assert.equal(savedBefore(link('amount=46&shop=Kiosk%20Eksempel'), store, 30_000), false);
  assert.equal(savedBefore(one, store, 200_000), false);
  assert.ok(![...kept.values()].join().includes('Kiosk'));
});
