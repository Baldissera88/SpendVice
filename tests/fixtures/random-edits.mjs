// Changes of the kinds the app makes, picked by a seeded generator: used by the property tests and
// the tests of sync.

import assert from 'node:assert/strict';

import { inboxItems } from './big-state.mjs';
import { isoDate, forgetDates } from '../../www/js/dates.js';
import { ingest, saveEdit, retryPending, applyRates } from '../../www/js/ingest.js';
import { changeHome } from '../../www/js/home-currency.js';
import { readStatement, mappingFor, parseRows, planImport, commitImport, undoImport } from '../../www/js/import.js';
import { addRefund, removeRefund } from '../../www/js/refunds.js';
import { addPerson, saveSplit, settle, removeTripData } from '../../www/js/split.js';
import { confirmSubscription, ignoreShop, restoreShop, normalizeMerchant } from '../../www/js/subscriptions.js';
import { convertCash, priceCash, countCash } from '../../www/js/cash.js';
import { CATEGORIES } from '../../www/js/categories.js';

export const END = '2026-12-29';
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
export function edit(state, rnd, n) {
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
  } else if (change === 12 && state.trips.length) {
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

/**
 * The changes `edit` does not make: cash, counts, withdrawals, splits, people, settle-ups, trips
 * that come and go, goals, budgets, settings and refunds taken back.
 */
export function moreEdits(state, rnd, n) {
  const purchases = state.purchases.filter((x) => x.kind !== 'refund');
  const p = rnd.pick(purchases);
  const day = () => `2026-${String(rnd.int(10, 12)).padStart(2, '0')}-${String(rnd.int(1, 28)).padStart(2, '0')}T12:00:00.000Z`;
  const trip = state.trips.length ? rnd.pick(state.trips) : null;
  const companions = trip ? state.people.filter((x) => x.tripId === trip.id) : [];
  const change = rnd.int(0, 12);
  if (change === 0) {
    saveEdit(state, null, { at: day(), merchant: 'Torvets Frugt', category: '', amount: rnd.int(5, 60), currency: 'DKK', note: '', paidWith: 'cash' });
  } else if (change === 1) countCash(state, 'DKK', rnd.int(0, 900), rnd.chance(0.7) ? 'spending' : 'correction', day());
  else if (change === 2) {
    ingest(state, [{
      id: `atm-${n}-${rnd.int(0, 1e9)}`, kind: 'cash', pkg: 'com.example.bank', appLabel: 'Eksempel Bank', title: 'Eksempel Bank',
      text: `Hævet ${n}`, amount: rnd.int(1, 9) * 100, currency: 'DKK', fee: rnd.chance(0.5) ? 25 : 0, postedAt: Date.parse(day()),
    }]);
  } else if (change === 3) {
    const id = `trip-${n}-${rnd.int(0, 1e9)}`;
    state.trips.push({ id, name: `Tur ${n}`, from: '2026-11-01', to: '2026-11-05', budget: 500, dailyBudget: null, currency: null });
    addPerson(state, id, 'Kim');
  } else if (change === 4 && trip && state.trips.length > 1) {
    removeTripData(state, trip.id);
    state.trips = state.trips.filter((x) => x !== trip);
  } else if (change === 5 && trip) addPerson(state, trip.id, `Alex ${n}`);
  else if (change === 6 && trip && p && companions.length) {
    saveSplit(state, p, { tripId: trip.id, payer: 'me', method: 'equal', parts: { me: 1, [rnd.pick(companions).id]: 1 } });
  } else if (change === 7 && trip && companions.length) settle(state, trip, { from: rnd.pick(companions).id, to: 'me', amount: rnd.int(1, 50) * 100 });
  else if (change === 8) {
    if (state.goals.length && rnd.chance(0.5)) state.goals[0].limit = rnd.int(100, 5000);
    else if (state.goals.length) state.goals = [];
    else state.goals.push({ id: `goal-${n}`, kind: 'total', category: null, period: 'month', limit: 3000, from: '2026-12-01', note: '' });
  } else if (change === 9) state.settings.monthBudget = rnd.chance(0.2) ? null : rnd.int(1000, 9000);
  else if (change === 10) state.settings.theme = rnd.pick(['auto', 'light', 'dark']);
  else if (change === 11) {
    const back = state.purchases.find((x) => x.refunds?.length);
    if (back) removeRefund(state, back.id, back.refunds[0].id);
  } else if (p) addRefund(state, p.id, Math.min(p.amount, rnd.int(1, 20)), Date.parse(p.at) + 2000);
  priceCash(state);
}
