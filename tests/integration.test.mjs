// Across modules: provisional exchange rates, the update from 1.x and the backup file.
import test from 'node:test';
import assert from 'node:assert/strict';

import { ensureRates } from '../www/js/rates.js';
import { ratesFor, estimateRatesFor, rateFor, latestRates } from '../www/js/money.js';
import { ingest, applyRates } from '../www/js/ingest.js';
import { bankFees } from '../www/js/travel.js';
import { feesPaid } from '../www/js/insights.js';
import { defaultState, migrate } from '../www/js/store.js';
import { buildBackup, readBackup, keepPhoneSettings } from '../www/js/backup.js';
import { applySubscriptions } from '../www/js/subscriptions.js';
import { balances } from '../www/js/split.js';
import { isoDate, daysAgo } from '../www/js/dates.js';
import { setLocale } from '../www/js/i18n/index.js';

setLocale('system', ['da-DK']);

// The consent rules live with the setup screen, which needs a `window` when it is loaded.
globalThis.window = {};
const { needsConsent, giveConsent } = await import('../www/js/views/setup.js');

const DAY = '2026-06-10'; // a Wednesday
const EARLIER = '2026-06-09';
const utc = (date, hour) => Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);

/** Stands in for the service: each address gets the next of the given [date, SEK rate] answers. */
function service(...answers) {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    const [date, SEK] = answers.shift();
    return { ok: true, json: async () => ({ base: 'DKK', date, rates: { SEK } }) };
  };
  return { asked, fetcher };
}

function danish() {
  const state = defaultState();
  state.settings.home = 'DKK';
  return state;
}

const bankPurchase = (id, day) => ({
  id, at: `${day}T12:00:00.000Z`, amount: 150, currency: 'SEK', home: 103, homeSource: 'bank',
  rateDate: day, rate: 150 / 103, merchant: 'Godisboden Eksempel', category: 'other',
});

test('a day asked for before publication is provisional until the later answer is in', async () => {
  const state = danish();
  state.purchases = [bankPurchase('a', DAY)];
  const { asked, fetcher } = service([EARLIER, 1.4], [EARLIER, 1.4], [DAY, 1.5]);

  assert.equal(await ensureRates(state.rates, 'DKK', [DAY], fetcher, utc(DAY, 9)), true);
  assert.deepEqual(state.rates._latest.DKK[DAY], { answered: EARLIER, at: utc(DAY, 9) });
  // Estimates can use it; comparisons cannot, and see the day it really came from.
  assert.equal(estimateRatesFor(state)[DAY].SEK, 1.4);
  assert.equal(ratesFor(state)[DAY], undefined);
  assert.deepEqual(rateFor(ratesFor(state), DAY, 'SEK'), { rate: 1.4, date: EARLIER });
  assert.deepEqual(latestRates(ratesFor(state), DAY), { SEK: 1.4 });
  assert.equal(bankFees(state, state.purchases), null);

  // Not again before publication, then at most once an hour.
  assert.equal(await ensureRates(state.rates, 'DKK', [DAY], fetcher, utc(DAY, 11)), false);
  assert.equal(await ensureRates(state.rates, 'DKK', [DAY], fetcher, utc(DAY, 14)), true);
  assert.equal(await ensureRates(state.rates, 'DKK', [DAY], fetcher, utc(DAY, 14) + 60000), false);
  // A provisional day is asked for again even when nobody names it.
  assert.equal(await ensureRates(state.rates, 'DKK', [], fetcher, utc(DAY, 16)), true);
  assert.equal(asked.length, 3);
  assert.equal(state.rates._latest, undefined);
  assert.equal(ratesFor(state)[DAY].SEK, 1.5);
  assert.equal(bankFees(state, state.purchases).fee, 3);
  assert.equal(feesPaid(state.purchases, state).fee, 3);
  assert.equal(await ensureRates(state.rates, 'DKK', [DAY], fetcher, utc(DAY, 20)), false);
});

test('after its day is over one more answer settles a date, and a weekend keeps Friday', async () => {
  const cache = {};
  const { fetcher } = service([EARLIER, 1.4], [EARLIER, 1.4]);
  await ensureRates(cache, 'DKK', [DAY], fetcher, utc(DAY, 9));
  await ensureRates(cache, 'DKK', [], fetcher, utc('2026-06-11', 8));
  assert.equal(cache._latest, undefined);

  const weekend = {};
  await ensureRates(weekend, 'DKK', ['2026-06-13'], service(['2026-06-12', 1.5]).fetcher, utc('2026-06-13', 10));
  assert.equal(weekend._latest, undefined);
});

test('an estimate follows the rate of its own day once that is published', async () => {
  const state = danish();
  const { fetcher } = service([EARLIER, 1.5], [DAY, 2]);
  await ensureRates(state.rates, 'DKK', [DAY], fetcher, utc(DAY, 8));
  ingest(state, [{ id: 'n', pkg: 'w', appLabel: 'Google Wallet', amount: 150, currency: 'SEK', postedAt: utc(DAY, 8) }]);
  assert.equal(state.purchases[0].home, 100);
  assert.equal(applyRates(state), 0);
  await ensureRates(state.rates, 'DKK', [], fetcher, utc(DAY, 17));
  assert.equal(applyRates(state), 1);
  assert.deepEqual([state.purchases[0].home, state.purchases[0].rate], [75, 2]);
  assert.equal(applyRates(state), 0);
});

/** The state document as 1.1.3 stored it. */
function version1() {
  const today = isoDate();
  const earlier = daysAgo(3);
  const source = { pkg: 'com.example.wallet', label: 'Google Wallet' };
  const purchase = (id, day, extra) => ({
    id, at: `${day}T12:00:00.000Z`, merchant: 'Corner Deli', category: 'dining', catManual: false,
    source, pkgs: [source.pkg], note: '', mergedFrom: [`n-${id}`], rateDate: day, pending: false, ...extra,
  });
  return {
    v: 1,
    purchases: [
      purchase('same', today, { amount: 45, currency: 'DKK', dkk: 45, rate: 1, dkkSource: 'same' }),
      purchase('bank', earlier, { amount: 150, currency: 'SEK', dkk: 101.4, rate: 1.48, dkkSource: 'bank', nameFrom: source }),
      purchase('rate', earlier, { amount: 20, currency: 'EUR', dkk: 149.25, rate: 0.134, dkkSource: 'rate', note: 'gave' }),
      purchase('manual', today, { amount: 30, currency: 'THB', dkk: 6, rate: null, dkkSource: 'manual', source: null, pkgs: [] }),
      purchase('waiting', today, { amount: 10, currency: 'USD', dkk: null, rate: null, dkkSource: 'rate', pending: true }),
      ...['2026-10-02', '2026-11-02', '2026-12-02'].map((day, i) => purchase(`sub${i}`, day, {
        amount: 79, currency: 'DKK', dkk: 79, rate: 1, dkkSource: 'same', merchant: 'Netflix', category: 'subs',
      })),
    ],
    trips: [{ id: 't', name: 'Sample Trip', from: earlier, to: today, budget: 5000 }],
    merchantCategory: { 'corner deli': 'dining' },
    rates: { [earlier]: { SEK: 1.48, EUR: 0.134 }, [today]: { SEK: 1.5 } },
    settings: { theme: 'dark', monthBudget: 8000, feePct: 1.5, alerts: true, watchedSetupDone: true },
  };
}

test('the update from 1.x keeps every purchase, trip, choice and setting', async () => {
  const old = version1();
  const state = migrate(structuredClone(old));
  assert.equal(state.v, 2);
  assert.equal(state.purchases.length, old.purchases.length);
  for (const before of old.purchases) {
    const after = state.purchases.find((p) => p.id === before.id);
    for (const key of ['at', 'amount', 'currency', 'merchant', 'category', 'note', 'mergedFrom', 'pkgs']) {
      assert.deepEqual(after[key], before[key], `${before.id}.${key}`);
    }
    assert.equal(after.home, before.dkk);
    assert.equal(after.homeSource, before.dkkSource);
    assert.ok(!('dkk' in after) && !('dkkSource' in after));
  }
  assert.deepEqual(state.purchases.find((p) => p.id === 'bank').nameFrom, old.purchases[1].nameFrom);
  assert.deepEqual([state.trips[0].budget, state.trips[0].dailyBudget, state.trips[0].currency], [5000, null, null]);
  assert.deepEqual(state.merchantCategory, old.merchantCategory);
  const { home, theme, monthBudget, feePct, alerts, watchedSetupDone, language, pro, consent } = state.settings;
  assert.deepEqual([home, theme, monthBudget, feePct, alerts, watchedSetupDone, language, pro, consent],
    ['DKK', 'dark', 8000, 1.5, true, true, 'system', true, undefined]);
  // Today's cached rates may be yesterday's; earlier ones are confirmed by asking once more.
  assert.deepEqual(Object.keys(state.rates.DKK), [daysAgo(3)]);
  assert.equal(ratesFor(state)[daysAgo(3)].SEK, 1.48);
  assert.ok(state.rates._latest.DKK[daysAgo(3)]);
  assert.deepEqual(migrate(structuredClone(state)), state, 'migrating again changes nothing');
  applySubscriptions(state);
  assert.equal(state.subscriptions.applied, undefined, 'the category was there already');

  // Consent is asked once of someone who is being read, and not again.
  const watched = ['com.example.wallet'];
  assert.equal(needsConsent(state, watched), true);
  await giveConsent({ state, save: async () => {} });
  assert.equal(needsConsent(migrate(structuredClone(state)), watched), false);
});

function fullState() {
  const state = migrate(version1());
  state.people = [{ id: 'p1', name: 'Alex Eksempel', tripId: 't' }];
  state.splits = { rate: { tripId: 't', payer: 'me', method: 'equal', parts: { me: 1, p1: 1 }, items: ['n-rate'] } };
  state.trips[0].settlements = [{ id: 's', from: 'p1', to: 'me', amount: 1000, currency: 'DKK', at: '2026-12-01T10:00:00.000Z' }];
  state.subscriptions = { ignored: ['kiosk eksempel'], known: { netflix: { cadence: 'monthly', purchaseId: 'sub2', currency: 'DKK', amount: 79 } }, applied: ['sub0'] };
  state.insights.lastSeenWeek = '2026-12-14';
  state.settings.travelDismissed = { SEK: '2026-12-01' };
  state.settings.consent = { at: '2026-01-01T00:00:00.000Z', version: 1 };
  return state;
}

test('a backup round trip keeps the data and leaves this phone\'s Pro and consent alone', () => {
  const state = fullState();
  const file = JSON.stringify(buildBackup(state));
  assert.ok(file.includes('Alex Eksempel'), 'companion names are in the file');
  const { state: read } = readBackup(file);
  assert.deepEqual(read, state);
  assert.deepEqual(balances(read, read.trips[0]).net, balances(state, state.trips[0]).net);

  for (const phone of [
    { pro: false, proSource: null, consent: null },
    { pro: true, proSource: 'early', consent: { at: '2026-02-02T00:00:00.000Z', version: 1 } },
  ]) {
    const current = danish();
    Object.assign(current.settings, phone);
    const restored = keepPhoneSettings(readBackup(file).state, current);
    const { pro, proSource, consent } = restored.settings;
    assert.deepEqual({ pro, proSource, consent }, phone);
    assert.equal(restored.purchases.length, state.purchases.length);
    assert.deepEqual([restored.people, restored.splits, restored.trips, restored.subscriptions],
      [state.people, state.splits, state.trips, state.subscriptions]);
  }
});

test('a backup made by 1.x can still be imported', () => {
  const old = version1();
  const { state } = readBackup(JSON.stringify({ app: 'spendvice', v: 1, exportedAt: '2026-12-28T08:00:00.000Z', state: old }));
  assert.equal(state.purchases.length, old.purchases.length);
  assert.equal(state.settings.home, 'DKK');
  assert.equal(state.trips[0].budget, 5000);
});
