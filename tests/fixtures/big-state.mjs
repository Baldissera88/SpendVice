// Deterministic made-up data: years of purchases, for the speed measurements and property tests.
// The same seed, end date and size give the same state. Every name is invented.
//
//   bigState({ seed, end: 'yyyy-mm-dd', purchases: 15000 }) -> a valid version 4 state
//   inboxItems(count, { seed, end }) -> new notifications, as the listener delivers them
//
// As a script: node tests/fixtures/big-state.mjs '{"seed":1}' prints the state as JSON.

import { defaultState } from '../../www/js/store.js';
import { priceCash } from '../../www/js/cash.js';
import { settle } from '../../www/js/refunds.js';
import { applySubscriptions } from '../../www/js/subscriptions.js';

/** mulberry32: small, seeded and good enough for test data. */
export function random(seed = 1) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), a | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.pick = (list) => list[Math.floor(next() * list.length)];
  next.chance = (p) => next() < p;
  next.money = (lo, hi) => Math.round((lo + next() * (hi - lo)) * 100) / 100;
  return next;
}

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const pad = (n, w = 2) => String(n).padStart(w, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const FIRST = ['Nordlys', 'Lyng', 'Havne', 'Skovbo', 'Bakke', 'Strand', 'Kilde', 'Birke', 'Fyrtårn', 'Sol', 'Engly', 'Mose',
  'Klit', 'Tjørne', 'Rav', 'Vinge', 'Pile', 'Sten', 'Aske', 'Løve'];
const KINDS = {
  groceries: ['Købmand', 'Supermarked', 'Marked', 'Grønt'],
  dining: ['Café', 'Pizzeria', 'Bistro', 'Bageri'],
  transport: ['Benzin', 'Parkering', 'Taxa'],
  shopping: ['Butik', 'Isenkram', 'Boghandel', 'Sport'],
  fun: ['Biograf', 'Museum', 'Teater'],
  travel: ['Hotel', 'Hostel', 'Camping'],
  transfer: ['Overførsel'],
  fees: ['Gebyr'],
  other: ['Værksted', 'Klinik', 'Studie'],
};
// How often each category is bought, and in what price range.
const HABITS = [
  ['groceries', 0.38, 25, 650], ['dining', 0.2, 30, 480], ['transport', 0.14, 20, 700], ['shopping', 0.12, 40, 1400],
  ['fun', 0.05, 60, 500], ['other', 0.07, 30, 900], ['transfer', 0.03, 20, 600], ['travel', 0.01, 300, 2500],
];
const SHOPS = Object.fromEntries(Object.entries(KINDS).map(([cat, kinds], k) => [cat,
  kinds.flatMap((kind, i) => FIRST.filter((_, j) => (j + i + k) % 2 === 0).map((first) => `${first} ${kind}`))]));

// Units per 1 DKK.
const PER_DKK = { SEK: 1.5, NOK: 1.6, EUR: 0.134, THB: 4.7, USD: 0.156, GBP: 0.115 };
const TRIP_CURRENCIES = ['SEK', 'EUR', 'THB', 'NOK', 'GBP', 'USD'];
const CASH_CURRENCIES = ['DKK', 'SEK', 'EUR'];
const BANK = { pkg: 'com.example.bank', label: 'Eksempel Bank' };
const WALLET = { pkg: 'com.example.wallet', label: 'Google Wallet' };

export function bigState({ seed = 1, end = '2026-12-29', purchases: size = 15000 } = {}) {
  const rnd = random(seed);
  const scale = size / 15000;
  const many = (n, min = 1) => Math.max(min, Math.round(n * scale));
  const [ey, em, ed] = end.split('-').map(Number);
  const days = 1826;
  const dayDate = (ago, hour = 12, minute = 0) => new Date(ey, em - 1, ed - ago, hour, minute);
  const day = (ago) => isoOf(dayDate(ago));
  // Never after the last day's noon.
  const moment = (ago) => (ago > 0 ? dayDate(ago, rnd.int(7, 22), rnd.int(0, 59)) : dayDate(0, rnd.int(7, 11), rnd.int(0, 59))).toISOString();
  let serial = 0;
  const id = (prefix) => `${prefix}-${pad((++serial).toString(36), 6)}`;

  const state = defaultState();
  Object.assign(state.settings, {
    home: 'DKK', language: 'system', monthBudget: 18000, feePct: 2, watchedSetupDone: true,
    consent: { at: `${day(days - 1)}T10:00:00.000Z`, version: 1 },
  });
  const rateCache = {};
  const rateOn = (date, currency) => {
    const table = (rateCache[date] ??= Object.fromEntries(Object.entries(PER_DKK).map(([c, v]) => [c, round2(v * (0.97 + rnd() * 0.06) * 1000) / 1000])));
    return table[currency];
  };
  rateOn(end, 'SEK');
  rateOn(day(1), 'SEK');

  const list = state.purchases;
  const add = ({ ago, at = moment(ago), amount, currency = 'DKK', merchant, category, source = BANK, homeSource, paidWith }) => {
    const date = isoOf(new Date(at));
    const notification = source && source.pkg !== 'statement';
    const p = {
      id: id('p'), at, amount, currency, home: amount, rate: 1, rateDate: date, homeSource: 'same', merchant, category,
      catManual: false, source: source ? { ...source } : null, pkgs: source ? [source.pkg] : [], note: '',
      mergedFrom: notification ? [id('n')] : [], pending: false,
    };
    if (currency !== 'DKK') {
      const rate = rateOn(date, currency);
      const bank = homeSource === 'bank';
      // What a bank charges lies a little above the reference rate.
      const home = round2((amount / rate) * (bank ? 1.015 + rnd() * 0.01 : 1.02));
      Object.assign(p, { home, rate: bank ? amount / home : rate, homeSource: bank ? 'bank' : 'rate' });
    }
    if (paidWith) p.paidWith = paidWith;
    list.push(p);
    return p;
  };

  // ---------- Trips: eight a year, the newest one under way ----------
  const tripCount = many(40, 4);
  for (let i = 0; i < tripCount; i++) {
    const ago = i === 0 ? 2 : Math.round((i * (days - 60)) / tripCount) + rnd.int(0, 10);
    const length = i === 0 ? 7 : rnd.int(3, 10);
    const currency = TRIP_CURRENCIES[i % TRIP_CURRENCIES.length];
    state.trips.push({
      id: id('trip'), name: `${FIRST[i % FIRST.length]}tur ${i + 1}`, from: day(ago), to: day(ago - length + 1),
      budget: rnd.chance(0.6) ? rnd.int(4, 20) * 500 : null, dailyBudget: rnd.chance(0.3) ? rnd.int(3, 9) * 100 : null, currency,
    });
  }
  const tripAt = (date) => state.trips.find((x) => date >= x.from && date <= x.to);

  // ---------- Subscriptions ----------
  const subCount = many(25, 3);
  for (let i = 0; i < subCount; i++) {
    const yearly = i % 8 === 7;
    const merchant = `${FIRST[i % FIRST.length]} ${['Stream', 'Musik', 'Avis', 'Fitness', 'Sky'][Math.floor(i / FIRST.length + i) % 5]} ${i + 1}`;
    let price = yearly ? rnd.int(3, 12) * 100 - 1 : rnd.int(3, 18) * 10 - 1;
    // Some were cancelled a while ago.
    const stop = i % 6 === 5 ? rnd.int(200, 700) : 0;
    const start = rnd.int(900, days - 1);
    const dayOfMonth = rnd.int(1, 27);
    const step = yearly ? 12 : 1;
    let charges = 0;
    for (let back = Math.floor(start / 30.44); back >= 0; back -= step) {
      const date = new Date(ey, em - 1 - back, dayOfMonth, 6, i);
      const ago = Math.round((dayDate(0) - date) / 86400000);
      if (ago < Math.max(stop, 1) || ago >= days) continue;
      if (++charges % 14 === 0) price += 10;
      add({ ago, at: date.toISOString(), amount: price, merchant, category: 'subs' });
    }
    if (i < 3) {
      const mine = list.filter((p) => p.merchant === merchant).at(-1);
      if (mine) {
        state.subscriptions.known[merchant.toLowerCase()] = {
          cadence: yearly ? 'yearly' : 'monthly', purchaseId: mine.id, currency: 'DKK', amount: mine.amount,
        };
      }
    }
  }

  // ---------- Cash ----------
  const entries = state.cash.entries;
  for (let i = 0; i < many(150, 6); i++) {
    const ago = rnd.int(0, days - 1);
    const currency = CASH_CURRENCIES[i % 3];
    const amount = { DKK: rnd.int(2, 20) * 100, SEK: rnd.int(4, 30) * 100, EUR: rnd.int(2, 20) * 20 }[currency];
    const at = moment(ago);
    const date = isoOf(new Date(at));
    const source = i % 10 === 9 ? 'manual' : 'atm';
    const bank = currency !== 'DKK' && source === 'atm';
    const home = currency === 'DKK' ? amount : round2(amount / rateOn(date, currency) * (bank ? 1.02 : 1));
    const key = id('cash');
    entries.push({
      id: key, at, amount, currency, home, tripId: tripAt(date)?.id ?? null, source, note: '',
      homeSource: currency === 'DKK' ? 'same' : bank ? 'bank' : 'rate',
      ...(source === 'atm' ? { place: `${FIRST[i % FIRST.length]} Sparekasse`, pkg: BANK.pkg, mergedFrom: [key] } : {}),
    });
  }
  for (let i = 0; i < many(700, 10); i++) {
    const currency = CASH_CURRENCIES[rnd.int(0, 2)];
    const category = rnd.pick(['groceries', 'dining', 'transport', 'fun', 'other']);
    const amount = currency === 'EUR' ? rnd.money(2, 40) : rnd.money(15, 300);
    add({ ago: rnd.int(0, days - 1), amount, currency, merchant: rnd.pick(SHOPS[category]), category, source: null, paidWith: 'cash' });
  }

  // ---------- Everyday and travel purchases ----------
  const weights = HABITS.reduce((a, h) => a + h[1], 0);
  const habit = () => {
    let x = rnd() * weights;
    return HABITS.find((h) => (x -= h[1]) <= 0) ?? HABITS[0];
  };
  const refunds = many(300, 12);
  // 40 of the refunds are entries of their own, which count among the purchases.
  const loose = Math.round(refunds * 40 / 300);
  const todays = [];
  while (list.length < size - loose) {
    // More in recent years, a few every day.
    const ago = todays.length < 6 ? 0 : Math.floor(days * rnd() ** 1.15);
    if (ago === 0) todays.push(1);
    const date = day(ago);
    const trip = tripAt(date);
    let [category, , lo, hi] = habit();
    let currency = 'DKK';
    if (trip && rnd.chance(0.8)) {
      currency = trip.currency;
      category = rnd.pick(['dining', 'dining', 'travel', 'transport', 'shopping', 'fun', 'groceries']);
      [lo, hi] = [20, 600];
    }
    let amount = rnd.money(lo, hi);
    if (currency === 'THB') amount = round2(amount * 5);
    if (currency === 'EUR' || currency === 'GBP' || currency === 'USD') amount = round2(amount / 7 + 1);
    const merchant = rnd.pick(SHOPS[category]) + (rnd.chance(0.08) ? ` ${rnd.int(1000, 9999)}` : '');
    add({
      ago, amount, currency, merchant, category, source: rnd.chance(0.25) ? WALLET : BANK,
      homeSource: currency !== 'DKK' && rnd.chance(0.75) ? 'bank' : undefined,
    });
  }

  // ---------- Statement imports: monthly files that confirmed purchases and added some ----------
  const free = list.filter((p) => p.paidWith !== 'cash' && p.currency === 'DKK');
  for (let i = 0; i < many(30, 2); i++) {
    const record = {
      id: id('file'), name: `konto-${pad(i + 1)}.csv`, at: new Date(ey, em - 1 - i, 2, 9, 0).toISOString(),
      counts: { added: 10, matched: 40, refunds: 0, skipped: 3 }, ids: [], matched: [], refundRows: [],
    };
    for (let j = 0; j < 50; j++) {
      const p = free[(i * 50 + j) * 5 % free.length];
      const row = id('stmt');
      p.mergedFrom = [...p.mergedFrom, row];
      p.verified = true;
      if (j < 10) record.ids.push(p.id);
      else {
        record.matched.push({
          id: p.id, row, added: true, after: p.home,
          before: { home: p.home, rate: 1, rateDate: p.rateDate, homeSource: 'same', pending: false, verified: false },
        });
      }
    }
    state.imports.files.push(record);
  }
  state.imports.mappings = { 'dato|tekst|beløb|saldo': { date: 0, text: 1, amount: 2, delimiter: ';', decimal: ',', dateFormat: 'dmy' } };

  // ---------- Refunds ----------
  const refundable = list.filter((p) => !p.paidWith && p.category !== 'subs' && p.amount > 40);
  const step = Math.floor(refundable.length / (refunds - loose));
  for (let i = 0; i < refunds - loose; i++) {
    const p = refundable[i * step + rnd.int(0, step - 1)];
    const partial = i % 6 === 0;
    const amount = partial ? round2(p.amount * (0.2 + rnd() * 0.5)) : p.amount;
    const rid = id('back');
    p.refunds = [{
      id: rid, at: new Date(Date.parse(p.at) + rnd.int(1, 20) * 3600000).toISOString(), amount, currency: p.currency,
      home: round2(p.home * (amount / p.amount)), source: i % 9 === 0 ? 'manual' : 'notification', of: amount,
      homeCurrency: 'DKK', ...(i % 9 === 0 ? {} : { pkg: p.source.pkg, merchant: p.merchant }),
    }];
    settle(p);
  }
  for (let i = 0; i < loose; i++) {
    const at = moment(rnd.int(0, days - 1));
    const amount = rnd.money(20, 500);
    const rid = id('back');
    list.push({
      id: id('p'), kind: 'refund', at, amount: -amount, currency: 'DKK', home: -amount, rate: 1, rateDate: isoOf(new Date(at)),
      homeSource: 'same', merchant: `${FIRST[i % FIRST.length]} Postordre`, category: 'other', catManual: false,
      source: { ...BANK }, pkgs: [BANK.pkg], note: '', mergedFrom: [rid], pending: false,
    });
  }

  // As the app keeps it: newest at the end.
  list.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));

  // ---------- Everything else ----------
  for (const [category, shops] of Object.entries(SHOPS)) {
    for (const shop of shops.slice(0, 6)) state.merchantCategory[shop.toLowerCase()] = category;
  }
  state.rates = { DKK: rateCache };
  state.rules = Array.from({ length: 8 }, (_, i) => ({
    id: `rule${i + 1}`, pkg: `dk.example.bank${i + 1}`, kind: 'purchase', title: 'Kortbetaling eksempel',
    text: `Du har betalt {amount} {currency} hos {shop} med kort ${i + 1}`, currency: '',
  }));
  for (const trip of state.trips.slice(0, many(6, 2))) {
    const person = { id: id('person'), name: 'Kim', tripId: trip.id };
    state.people.push(person);
    for (const p of list.filter((x) => isoOf(new Date(x.at)) >= trip.from && isoOf(new Date(x.at)) <= trip.to && x.kind !== 'refund').slice(0, 10)) {
      state.splits[p.id] = { tripId: trip.id, payer: 'me', method: 'equal', parts: { me: 1, [person.id]: 1 }, items: [...p.mergedFrom] };
    }
  }
  state.goals = [
    { id: 'g-total', kind: 'total', category: null, period: 'month', limit: 20000, from: day(days - 30), note: '' },
    ...['groceries', 'dining', 'transport', 'shopping'].map((category, i) => ({
      id: `g-${category}`, kind: 'category', category, period: 'month', limit: [6000, 3000, 2500, 3500][i], from: day(700), note: '',
    })),
  ];
  state.reminders.sent = {};
  state.insights.lastSeenWeek = day(14);
  priceCash(state);
  applySubscriptions(state, end);
  return state;
}

/** New notifications of the last hours, none of them a twin of another. */
export function inboxItems(count, { seed = 2, end = '2026-12-29' } = {}) {
  const rnd = random(seed);
  const [y, m, d] = end.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => ({
    id: `fake-new-${seed}-${i}`, pkg: BANK.pkg, appLabel: BANK.label, title: 'Card payment', text: '',
    postedAt: new Date(y, m - 1, d, 11, 0).getTime() - i * 240000,
    amount: rnd.money(10, 900), currency: i % 5 === 4 ? 'SEK' : 'DKK', merchant: rnd.pick(SHOPS.groceries),
  }));
}

if (process.argv[1]?.endsWith('big-state.mjs')) {
  const options = JSON.parse(process.argv[2] || '{}');
  const state = bigState(options);
  process.stdout.write(JSON.stringify({ state, inbox: inboxItems(50, options) }));
}
