// Properties that must hold for any history: seeded random data, so that a failure repeats.

import test from 'node:test';
import assert from 'node:assert/strict';

import { bigState, inboxItems, random } from './fixtures/big-state.mjs';
import { sum, byDay, byCategory, inMonth, inTrip, onDay, newestFirst, latest } from '../www/js/totals.js';
import { isoDate, daysBetween, timeOf, forgetDates } from '../www/js/dates.js';
import { rateFor, latestRates, rateLookup } from '../www/js/money.js';
import { ingest, saveEdit, retryPending, applyRates } from '../www/js/ingest.js';
import { changeHome } from '../www/js/home-currency.js';
import { readStatement, mappingFor, parseRows, planImport, commitImport, undoImport } from '../www/js/import.js';
import { addRefund } from '../www/js/refunds.js';
import { findSubscriptions, applySubscriptions, confirmSubscription, ignoreShop, restoreShop, normalizeMerchant } from '../www/js/subscriptions.js';
import { priceCash, balances, convertCash } from '../www/js/cash.js';
import { tripSplits, saveSplit } from '../www/js/split.js';
import { yearReview } from '../www/js/year.js';
import { migrate } from '../www/js/store.js';
import { buildBackup, readBackup } from '../www/js/backup.js';
import { bump, remember } from '../www/js/perf.js';
import { CATEGORIES } from '../www/js/categories.js';
import { setLocale } from '../www/js/i18n/index.js';

setLocale('en', ['en-GB']);

const END = '2026-12-29';
const SEEDS = [1, 7, 42, 1234, 99999];
const cents = (n) => Math.round(n * 100);
const total = (list) => cents(sum(list).total);
const added = (lists) => lists.reduce((a, list) => a + total(list), 0);
const groups = (list, key) => [...Map.groupBy(list, key).values()];

/** A small state with what sums have to cope with: refunds, loose refunds, purchases without a rate. */
function sample(seed, purchases = 700) {
  const state = bigState({ seed, end: END, purchases });
  const rnd = random(seed + 1);
  for (const p of state.purchases) {
    if (rnd.chance(0.03) && p.currency !== 'DKK' && !p.refunds) Object.assign(p, { home: null, rate: null, pending: true });
  }
  return { state, rnd };
}

test('total = sum of days = sum of months = sum of categories, net of refunds', () => {
  for (const seed of SEEDS) {
    const { state } = sample(seed);
    const all = state.purchases;
    const whole = total(all);
    assert.equal(byDay(all).reduce((a, d) => a + cents(d.total), 0), whole, `days, seed ${seed}`);
    const months = [...new Set(all.map((p) => isoDate(p.at).slice(0, 7)))];
    assert.equal(added(months.map((m) => inMonth(all, m))), whole, `months, seed ${seed}`);
    assert.equal(added(groups(all, (p) => p.category)), whole, `categories, seed ${seed}`);
    assert.equal(sum(all).pending, all.filter((p) => !Number.isFinite(p.home)).length);
    // A category where everything came back is not listed; the others are what their purchases sum to.
    for (const c of byCategory(all)) assert.equal(cents(c.total), total(all.filter((p) => p.category === c.id)));
    // The year's months are its total, also when a month had more money back than spending.
    for (const year of [2023, 2025, 2026]) {
      const r = yearReview(state, year, END);
      if (r) assert.equal(r.months.reduce((a, m) => a + cents(m.total), 0), cents(r.total), `year ${year}, seed ${seed}`);
    }
  }
});

const roundTrip = (state) => readBackup(JSON.stringify(buildBackup(state, new Date(`${END}T12:00:00Z`)))).state;

/** Damage of the kinds a file can carry. */
function damage(state, rnd) {
  const bad = [undefined, null, -1, 1e20, '', 'x', 'constructor', [], {}, true, '2026-13-45', 'a\u0000b'];
  const spoil = (list, share) => {
    for (const item of list) {
      if (!rnd.chance(share)) continue;
      const key = rnd.pick(Object.keys(item));
      const value = rnd.pick(bad);
      if (value === undefined) delete item[key];
      else item[key] = value;
    }
  };
  spoil(state.purchases, 0.2);
  spoil(state.trips, 0.3);
  spoil(state.cash.entries, 0.3);
  spoil(state.goals, 0.5);
  spoil([state.settings, state.subscriptions, state.imports, state.reminders, state.insights, state.review], 1);
  return state;
}

test('a valid state passes migrate and sanitize unchanged, and both are idempotent on damaged ones', () => {
  for (const seed of SEEDS) {
    const state = bigState({ seed, end: END, purchases: 500 });
    assert.deepStrictEqual(migrate(structuredClone(state)), state);
    assert.deepStrictEqual(roundTrip(state), state);

    let once;
    try {
      once = roundTrip(damage(structuredClone(state), random(seed)));
    } catch (error) {
      // Refused as a whole is a fine answer to a damaged file.
      assert.equal(error.code, 'invalid', `seed ${seed}: ${error.message}`);
      continue;
    }
    assert.deepStrictEqual(migrate(structuredClone(once)), once, `migrate, seed ${seed}`);
    assert.deepStrictEqual(roundTrip(once), once, `sanitize, seed ${seed}`);
  }
});

/** Notifications of every kind, some told twice. */
function inbox(seed, state) {
  const rnd = random(seed);
  const items = inboxItems(30, { seed, end: END });
  for (const p of state.purchases.filter((x) => x.source && x.currency === 'DKK' && x.amount > 0).slice(-5)) {
    items.push({
      id: `back-${p.id}`, kind: 'refund', pkg: p.source.pkg, appLabel: p.source.label, amount: p.amount, currency: 'DKK',
      merchant: p.merchant, postedAt: Date.parse(p.at) + 3600000,
    });
  }
  items.push({ id: `atm-${seed}`, kind: 'cash', pkg: 'com.example.bank', amount: 500, currency: 'SEK', postedAt: Date.parse(`${END}T09:00:00`), fee: 25 });
  // The same payment from a second app, and the same item again.
  items.push({ ...items[0], id: `twin-${seed}`, pkg: 'com.example.wallet', appLabel: 'Google Wallet', postedAt: items[0].postedAt + 60000 });
  items.push({ ...rnd.pick(items.slice(0, 20)) });
  return items;
}

test('taking the same inbox in twice changes nothing', () => {
  for (const seed of SEEDS) {
    const { state } = sample(seed);
    const items = inbox(seed, state);
    ingest(state, items);
    const once = structuredClone(state);
    const again = ingest(state, items);
    assert.deepEqual(again, { added: 0, merged: 0 }, `seed ${seed}`);
    assert.deepStrictEqual(state, once, `seed ${seed}`);
  }
});

const ZONES = ['Europe/Copenhagen', 'Pacific/Auckland', 'America/Los_Angeles', 'Asia/Bangkok'];

/** Takes in a made-up statement, and sometimes takes it back. */
function statement(state, rnd, p, n) {
  const dk = (iso) => iso.split('-').reverse().join('-');
  const amount = (x) => `-${x.toFixed(2).replace('.', ',')}`;
  const lines = [
    // A purchase that is there already, one that is not, cash, and a withdrawal in bare words.
    [isoDate(p.at), p.merchant || 'Kiosk Exempel', Number.isFinite(p.home) && p.home > 0 ? p.home : 25],
    [END, `Bageri Exempel ${n}`, rnd.money(10, 90)],
    [END, 'Kontanthævning 1234', 200],
    ['2026-12-20', 'Nordlys Kiosk', 49],
  ].map(([date, text, value]) => `${dk(date)};${text};${amount(value)}`);
  const table = readStatement(`Dato;Tekst;Beløb\n${lines.join('\n')}\n`);
  const { mapping } = mappingFor(state, table, { home: state.settings.home, today: END });
  const rows = parseRows(table, mapping, { home: state.settings.home, today: END });
  assert.ok(rows.length === 4 && rows.every((r) => !r.problem), 'the statement is read');
  const now = Date.parse(`${END}T12:00:00Z`) + n;
  const record = commitImport(state, planImport(state, rows, {}, now), { name: 'x.csv', label: 'x', now });
  if (rnd.chance(0.5)) undoImport(state, record.id);
}

/** One change of the kinds the app makes. */
function edit(state, rnd, n) {
  const p = rnd.pick(state.purchases.filter((x) => x.kind !== 'refund'));
  const values = (x) => ({
    at: x.at, merchant: x.merchant, category: x.category, amount: x.amount, currency: x.currency, note: x.note, home: undefined,
  });
  const day = () => new Date(2026, rnd.int(8, 11), rnd.int(1, 28), 12, n % 60).toISOString();
  const change = rnd.int(0, 15);
  if (change === 0) saveEdit(state, null, { at: day(), merchant: 'Lyng Stream 2', category: '', amount: 39, currency: 'DKK', note: '' });
  else if (change === 1) saveEdit(state, p.id, { ...values(p), at: day() });
  else if (change === 2) saveEdit(state, p.id, { ...values(p), merchant: `Ny Butik ${rnd.int(1, 3)}`, amount: rnd.money(10, 100) });
  else if (change === 3) saveEdit(state, p.id, { ...values(p), category: rnd.pick(CATEGORIES) });
  // Removed and added in one go: the list keeps its length.
  else if (change === 4) state.purchases = [...state.purchases.filter((x) => x !== p), { ...p, id: `${p.id}-${n}`, at: day() }];
  else if (change === 5) state.purchases = state.purchases.filter((x) => x !== p);
  else if (change === 6 && p.merchant) confirmSubscription(state, p.id, rnd.pick(['monthly', 'yearly']));
  else if (change === 7 && p.merchant) (rnd.chance(0.7) ? ignoreShop : restoreShop)(state, normalizeMerchant(p.merchant));
  else if (change === 8) addRefund(state, p.id, null, Date.parse(p.at) + 1000);
  else if (change === 10) changeHome(state, rnd.pick(['DKK', 'EUR', 'SEK']), END);
  // A shop is given a category, which what comes in afterwards follows.
  else if (change === 11 && p.merchant) {
    state.merchantCategory[normalizeMerchant(p.merchant)] = rnd.pick(CATEGORIES);
    ingest(state, inboxItems(3, { seed: 2000 + n, end: END }));
  } else if (change === 12) {
    const trip = state.trips[0];
    const [from, to] = [day(), day()].map((at) => isoDate(at)).sort();
    Object.assign(trip, { from, to });
  } else if (change === 13) {
    process.env.TZ = rnd.pick(ZONES);
    forgetDates();
  } else if (change === 14) {
    // Rates for one more day, or other rates for a day that is there.
    const table = state.rates[state.settings.home] ??= {};
    table[isoDate(day())] = { DKK: rnd.money(1, 8), SEK: rnd.money(1, 12), EUR: rnd.money(0.1, 1), THB: rnd.money(3, 40) };
    retryPending(state);
    applyRates(state);
    convertCash(state);
  } else if (change === 15) statement(state, rnd, p, n);
  else ingest(state, inboxItems(3, { seed: 1000 + n, end: END }));
}

test('remembered values equal freshly worked out ones after any sequence of edits', () => {
  for (const seed of SEEDS.slice(0, 3)) {
    const { state, rnd } = sample(seed, 1500);
    const trip = state.trips[0];
    for (const p of inTrip(state.purchases, trip).filter((x) => x.kind !== 'refund').slice(0, 3)) {
      saveSplit(state, p, { tripId: trip.id, payer: 'me', method: 'equal', parts: { me: 1 } });
    }
    const read = () => ({
      subscriptions: findSubscriptions(state, END),
      month: inMonth(state.purchases, '2026-12'),
      earlier: inMonth(state.purchases, '2026-10'),
      day: onDay(state.purchases, END),
      trip: inTrip(state.purchases, trip),
      splits: tripSplits(state, trip),
      cash: balances(state),
      total: sum(state.purchases),
    });
    const zone = process.env.TZ;
    try {
      remember(true);
      for (let n = 0; n < 40; n++) {
        read();
        edit(state, rnd, n);
        // As ctx.changed does.
        bump();
        priceCash(state);
        applySubscriptions(state, END);
        const kept = read();
        assert.strictEqual(findSubscriptions(state, END), kept.subscriptions, 'nothing is remembered');
        remember(false);
        forgetDates();
        const fresh = read();
        remember(true);
        assert.deepStrictEqual(kept, fresh, `seed ${seed}, edit ${n}`);
      }
    } finally {
      remember(false);
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
      forgetDates();
    }
  }
});

test('the quicker ways give what the plain ones did', () => {
  for (const seed of SEEDS) {
    const { state, rnd } = sample(seed);
    // Times that are equal, so that the order among them counts.
    for (const p of state.purchases.slice(-20)) if (rnd.chance(0.5)) p.at = state.purchases.at(-1).at;
    for (const n of [0, 1, 5, 50]) assert.deepStrictEqual(latest(state.purchases, n), newestFirst(state.purchases).slice(0, n));

    const pad = (x) => String(x).padStart(2, '0');
    for (const p of state.purchases.slice(0, 200)) {
      const d = new Date(p.at);
      const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      assert.equal(isoDate(p.at), day);
      assert.equal(isoDate(p.at), day, 'the second time');
      assert.equal(timeOf(p.at), Date.parse(p.at));
      assert.equal(daysBetween(day, END), Math.round((new Date(`${END}T12:00:00`) - new Date(`${day}T12:00:00`)) / 86400000));
    }

    const cache = {};
    for (let i = 0; i < 40; i++) {
      const date = `2026-${pad(rnd.int(1, 12))}-${pad(rnd.int(1, 28))}`;
      cache[date] = Object.fromEntries(['SEK', 'EUR'].filter(() => rnd.chance(0.7)).map((c) => [c, rnd.pick([0, 1.5, 7])]));
    }
    for (let i = 0; i < 60; i++) {
      const date = rnd.pick([...Object.keys(cache), '2025-01-01', '9999-12-31']);
      for (const code of ['SEK', 'EUR', 'THB']) {
        const hit = Object.keys(cache).filter((d) => d <= date && cache[d]?.[code] > 0).sort().at(-1);
        assert.deepStrictEqual(rateFor(cache, date, code), hit ? { rate: cache[hit][code], date: hit } : null);
        assert.equal(rateLookup(cache, code)(date), latestRates(cache, date)[code]);
      }
    }
    assert.equal(balances(state).size > 0, true);
  }
});
