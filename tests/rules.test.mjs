// The taught formats: the shared case table (also run by UserRulesCases.java), making a rule
// from an example, limits, hostile input, the log and shared files.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  MAX_RULES, clean, matchRules, generalise, suggest, suggestWords, validRule, rulesOf, parsePattern, tokenize,
  itemsFromLog, itemId, exportRule, importRule, sameRule, pushRules,
} from '../www/js/rules.js';
import { ingest } from '../www/js/ingest.js';
import { defaultState } from '../www/js/store.js';

const PKG = 'com.example.bank';

const blocks = readFileSync(new URL('fixtures/rules-cases.txt', import.meta.url), 'utf8').split(/^== /m).slice(1)
  .map((chunk) => {
    const [name, ...lines] = chunk.split('\n');
    const block = { name };
    for (const line of lines) {
      if (!line || line.startsWith('#')) continue;
      const space = line.indexOf(' ');
      block[space < 0 ? line : line.slice(0, space)] = space < 0 ? '' : line.slice(space + 1);
    }
    return block;
  });

const ruleOf = (block) => {
  const [id, pkg, kind, currency, from] = block.rule.split(' ');
  return {
    id, pkg, kind, title: block.rtitle, text: block.rtext, currency: currency === '-' ? '' : currency, ...(from ? { from } : {}),
  };
};

const describe = (hit) => {
  if (!hit) return 'none';
  if (!hit.purchase) return `${hit.ruleId} ignore`;
  const p = hit.purchase;
  return `${hit.ruleId} ${p.amount.toFixed(2)} ${p.currency} ${p.home ? p.home.toFixed(2) : '-'} |${p.merchant}`;
};

test('the shared case table', () => {
  assert.ok(blocks.length > 50);
  for (const block of blocks) {
    const rule = ruleOf(block);
    const hit = matchRules([rule], block.pkg ?? rule.pkg, block.title, block.text, block.home);
    assert.equal(describe(hit), block.expect, block.name);
  }
});

test('the examples of the table give exactly these rules', () => {
  const teach = blocks.filter((b) => b.name.startsWith('teach '));
  assert.ok(teach.length >= 10);
  for (const block of teach) {
    const pick = JSON.parse(block.pick);
    const { title, text } = block;
    const guess = suggest(title, text);
    const made = generalise({
      pkg: PKG, title, text, amount: guess.amount, shop: guess.shop ?? 'none', words: suggestWords(title, text), currency: '',
      ...pick,
    }, block.name.slice(6));
    assert.deepEqual(made?.rule, ruleOf(block), block.name);
  }
});

test('digits are never anchors', () => {
  for (const block of blocks.filter((b) => b.name.startsWith('teach '))) {
    const { title, text } = ruleOf(block);
    assert.doesNotMatch(`${title} ${text}`, /[0-9]/, block.name);
  }
});

test('the guess finds the amount and a shop after the usual words', () => {
  const pick = (title, text) => {
    const { amount, shop } = suggest(title, text);
    const tokens = { title: tokenize(clean(title)), text: tokenize(clean(text)) };
    const words = (s) => (s && typeof s === 'object' ? tokens[s.src].slice(s.from, s.to + 1).map((x) => x.v).join(' ') : s);
    return [amount && tokens[amount.src][amount.from].v, words(shop)];
  };
  assert.deepEqual(pick('Card payment', 'You paid 530,75 DKK (790,00 SEK) at Hotel Eksempel'), ['530,75', 'Hotel Eksempel']);
  assert.deepEqual(pick('Corner Deli', '105,00 SEK with Lønkonto'), ['105,00', 'title']);
  assert.deepEqual(pick('Bank', 'Zahlung über 12,50 € an Bäckerei Beispiel'), ['12,50', 'Bäckerei Beispiel']);
  assert.deepEqual(pick('交易提醒', '您尾号1234的卡消费人民币35.00元，商户：示例咖啡'), ['35.00', '示例咖啡']);
  assert.deepEqual(pick('Bank', 'Card 1234 used'), [null, null]);
});

test('a format without a written currency remembers the home currency', () => {
  const text = 'Card used 45,00 at Kiosk';
  const amount = { src: 'text', from: 2 };
  const shop = { src: 'text', from: 4, to: 4 };
  assert.equal(generalise({ pkg: PKG, title: 'Bank', text, home: 'SEK', amount, shop, currency: '' }).rule.currency, 'SEK');
  const picked = generalise({ pkg: PKG, title: 'Bank', text, home: 'SEK', amount, shop, currency: 'EUR' });
  assert.equal(picked.result.purchase.currency, 'EUR');
});

test('a choice that cannot be read back gives no rule', () => {
  const base = { pkg: PKG, title: 'Bank', text: 'Paid 45 kr at Kiosk', home: 'DKK', currency: '' };
  // The shop contains the amount.
  assert.equal(generalise({ ...base, amount: { src: 'text', from: 1 }, shop: { src: 'text', from: 0, to: 4 } }), null);
  assert.equal(generalise({ ...base, amount: null, shop: 'none' }), null);
  assert.equal(generalise({ ...base, kind: 'ignore', words: { title: [], text: [] } }), null);
});

test('the first rule wins, and only for its own app', () => {
  const ignore = { id: 'a', pkg: PKG, kind: 'ignore', title: '', text: '{any}deposit hold', currency: '' };
  const buy = { id: 'b', pkg: PKG, kind: 'purchase', title: '', text: 'Paid {amount} {currency} at {shop}', currency: '' };
  const text = 'Paid 45 kr at Kiosk, deposit hold';
  assert.equal(matchRules([ignore, buy], PKG, '', text, 'DKK').ruleId, 'a');
  assert.equal(matchRules([buy, ignore], PKG, '', text, 'DKK').ruleId, 'b');
  assert.equal(matchRules([ignore, buy], 'com.example.other', '', text, 'DKK'), null);
});

test('limits and unusable rules', () => {
  const rule = { id: 'r', pkg: PKG, kind: 'purchase', title: '', text: 'Paid {amount}', currency: '' };
  assert.ok(validRule(rule));
  for (const bad of [
    { text: `Paid {amount}${'x'.repeat(489)}` }, { title: 'x'.repeat(501) }, { text: 'Paid' }, { text: 'Paid {amount} {amount}' },
    { text: '{shop} {amount}' }, { text: 'Paid {amount} {nope}' }, { text: 'Paid {amount} }' }, { id: 'a b' }, { pkg: '' },
    { kind: 'other' }, { currency: 'kr' }, { text: 5 }, { kind: 'ignore' }, { text: `Paid {amount}${'{any}'.repeat(41)}` },
    { text: 'Paid {stop}x {amount}' },
  ]) assert.equal(validRule({ ...rule, ...bad }), false, JSON.stringify(bad).slice(0, 80));
  const many = { rules: [null, 'x', { ...rule, text: '{' }, ...Array.from({ length: 60 }, (_, i) => ({ ...rule, id: `r${i}` }))] };
  assert.equal(rulesOf(many).length, MAX_RULES);
  assert.equal(parsePattern('a{{b}}c')[0].v, 'a{b}c');
});

test('hostile input is read in time, also with 50 slow rules', () => {
  const patterns = [
    `{any}${'a'.repeat(400)}b{any}{amount}`,
    `${'{any}a'.repeat(19)}{any}b{amount}`,
    '{any}{number}{any}{number}{any}{number}{any}zz{amount}',
    '{any}{amount} {currency}{other} at {shop}{stop} zz',
    '{any}{shop} zz{any}{amount}',
  ];
  const rules = Array.from({ length: 50 }, (_, i) => ({
    id: `r${i}`, pkg: PKG, kind: 'purchase', title: '', text: patterns[i % patterns.length], currency: '',
  }));
  const texts = ['a'.repeat(100_000), '1'.repeat(100_000), '. '.repeat(50_000), `1 kr at ${'. '.repeat(50_000)}`,
    '('.repeat(100_000), '1 kr '.repeat(20_000), ' '.repeat(100_000)];
  const start = performance.now();
  for (const text of texts) {
    matchRules(rules, PKG, text, text, 'DKK');
    tokenize(clean(text).slice(0, 1000));
  }
  const ms = performance.now() - start;
  assert.ok(ms < 5000, `${ms} ms`);
});

test('stored notifications are recorded once, through ingest', () => {
  const rule = { id: 'r', pkg: PKG, kind: 'purchase', title: '', text: 'Kob {amount} {currency} i {shop}', currency: '' };
  const at = Date.parse('2026-12-20T10:00:00Z');
  const log = [
    { id: 'n1', pkg: PKG, appLabel: 'Eksempel Bank', title: 'x', text: 'Kob 45 kr i Kiosk', postedAt: at, when: at - 1000, parsed: false },
    // Logged by 2.0: no id.
    { pkg: PKG, title: 'x', text: 'Kob 50 kr i Bager', postedAt: at + 5, seenAt: at + 9, parsed: false },
    { id: 'n3', pkg: PKG, title: 'x', text: 'Kob 60 kr i Kiosk', postedAt: at, parsed: true },
    { id: 'n4', pkg: 'com.example.other', title: 'x', text: 'Kob 70 kr i Kiosk', postedAt: at, parsed: false },
  ];
  const items = itemsFromLog([rule], log, 'DKK');
  assert.deepEqual(items.map((i) => [i.id, i.amount, i.merchant, i.postedAt, i.rule]), [
    ['rule-n1', 45, 'Kiosk', at - 1000, 'r'], [`rule-${at + 9}`, 50, 'Bager', at + 5, 'r'],
  ]);
  assert.equal(itemId(log[1]), `rule-${at + 9}`);
  const state = defaultState();
  state.settings.home = 'DKK';
  assert.equal(ingest(state, items).added, 2);
  assert.equal(ingest(state, itemsFromLog([rule], log, 'DKK')).added, 0);
  assert.equal(state.purchases.filter((p) => p.rule === 'r').length, 2);
});

test('a shared file holds the pattern only and is checked strictly', () => {
  const rule = {
    id: 'r', pkg: PKG, app: 'Eksempel Bank', kind: 'purchase', title: 'Card', text: 'Paid {amount} {currency}', currency: '',
    example: { title: 'Card', text: 'Paid 45 kr' },
  };
  const file = exportRule(rule);
  assert.doesNotMatch(file, /45|"example"/);
  assert.ok(sameRule(importRule(file), rule));
  const edit = (change) => JSON.stringify({ ...JSON.parse(file), ...change });
  for (const bad of [
    'no', '[]', 'null', '"x"', edit({ spendvice: 'backup' }), edit({ version: 2 }), edit({ extra: 1 }), edit({ app: '' }),
    edit({ app: 'a\u202eb' }), edit({ text: 'Paid' }), edit({ text: ['Paid {amount}'] }), edit({ pkg: '../x' }),
    edit({ app: 'x'.repeat(61) }), `${file}${' '.repeat(5000)}`, '{"__proto__": 1}',
  ]) assert.equal(importRule(bad), null, bad.slice(0, 80));
});

test('the listener gets the usable rules without the examples, and only when they change', async () => {
  const sent = [];
  const plugin = { setRules: async ({ rules }) => sent.push(rules) };
  const rule = {
    id: 'r', pkg: PKG, app: 'x', kind: 'purchase', title: '', text: 'Paid {amount}', currency: '', example: { text: 'Paid 45' },
  };
  const state = { rules: [rule, { junk: true }] };
  await pushRules(state, plugin);
  await pushRules(state, plugin);
  assert.deepEqual(sent, [[{ id: 'r', pkg: PKG, kind: 'purchase', title: '', text: 'Paid {amount}', currency: '', own: true }]]);
  state.rules = [];
  await pushRules(state, plugin);
  assert.deepEqual(sent[1], []);
});
