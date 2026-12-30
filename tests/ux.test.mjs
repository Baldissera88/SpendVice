import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { isBareWithdrawal } from '../www/js/import.js';
import { liveShares, shareMinors } from '../www/js/split.js';

const purchase = { id: 'p', amount: 200, currency: 'THB', home: 42.3 };
const members = ['me', 'a', 'b'];
const live = (parts, p = purchase) => liveShares({ method: 'exact', parts }, p, 'DKK', members);

test('exact parts that do not add up yet are each their own share of the home amount', () => {
  // 10 of 200 is a twentieth of 42,30, not all of it.
  assert.deepEqual(live({ me: 1000, a: 0, b: 0 }), { me: 212 });
  assert.deepEqual(live({ me: 1000, a: 5000 }), { me: 212, a: 1058 });
});

test('too much is shown in proportion too', () => {
  assert.deepEqual(live({ me: 40000 }), { me: 8460 });
});

test('once they add up, what is shown is what is saved, to the last øre', () => {
  const parts = { me: 6667, a: 6667, b: 6666 };
  const shown = live(parts);
  assert.deepEqual(shown, shareMinors({ parts }, purchase, 'DKK', members));
  assert.equal(Object.values(shown).reduce((a, v) => a + v, 0), 4230);
});

test('a purchase without a home amount shows none, and other methods are unchanged', () => {
  assert.equal(live({ me: 1000 }, { ...purchase, home: null }), null);
  const parts = { me: 1, a: 1, b: 1 };
  assert.deepEqual(liveShares({ method: 'equal', parts }, purchase, 'DKK', members),
    shareMinors({ parts }, purchase, 'DKK', members));
});

test('a bare withdrawal word, with or without a number, is recognised in every language', () => {
  for (const word of ['Hævning', 'Uttag', 'Uttak', 'Abhebung', 'Auszahlung', 'Retirada', 'Reintegro', 'Retrait', 'Withdrawal', '取款', '取现']) {
    for (const text of [word, `${word} 1234`, `  ${word.toUpperCase()}  `, `${word}1234`]) assert.ok(isBareWithdrawal(text), text);
  }
});

test('anything more than the word and a number is not that shape', () => {
  for (const text of ['', null, '1234', 'Hævning Kiosk', 'Kiosk Hævning', 'Hævning 12,50', 'Hævning · 1234', 'Uttagsautomat',
    'Withdrawals', 'Withdrawal 12 34', 'Retrait DAB']) assert.ok(!isBareWithdrawal(text), String(text));
});

const file = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the page for an old WebView has the same kind of policy, and its scripts are ES5', () => {
  const page = file('www/unsupported.html');
  assert.match(page, /default-src 'self'; script-src 'self'; style-src 'self';/);
  assert.doesNotMatch(page, /<style|style=|type="module"|<script(?! src=)/);
  // The one link is the way back into the app.
  assert.deepEqual(page.match(/<a [^>]*>/g), ['<a id="retry" href="index.html">']);
  for (const path of ['www/js/old.js', 'www/js/unsupported.js']) {
    const code = file(path).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /=>|\?\.|\?\?|`|\b(const|let|class|async|await|import|export)\b|catch \{/, path);
  }
  const index = file('www/index.html');
  assert.ok(index.indexOf('src="js/old.js"') < index.indexOf('src="js/app.js"'));
});

test('Capacitor shows that page below the oldest WebView the app works in', () => {
  const config = JSON.parse(file('capacitor.config.json'));
  assert.equal(config.android.minWebViewVersion, 98);
  assert.equal(config.server.errorPath, 'unsupported.html');
  // The default, which logs in debug builds only.
  assert.equal(config.loggingBehavior, undefined);
});
