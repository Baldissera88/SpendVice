import test from 'node:test';
import assert from 'node:assert/strict';

// Just enough of a browser for the modules under test.
const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)) };
globalThis.window = {};

const { Spend } = await import('../www/js/native.js');
const { defaultState, migrate } = await import('../www/js/store.js');
const { hasRates, CURRENCIES } = await import('../www/js/money.js');
const { changeHome } = await import('../www/js/home-currency.js');
const {
  giveConsent, withdrawConsent, pauseReading, needsConsent, hasConsent, POLICY,
} = await import('../www/js/views/setup.js');
const { DICTS, LANGUAGES } = await import('../www/js/i18n/index.js');

function lateUser() {
  const state = defaultState();
  state.settings.watchedSetupDone = true;
  const saved = [];
  return {
    state, saved, watched: ['com.example.wallet', 'com.example.bank'], chosen: null,
    home: () => state.settings.home,
    async save() { saved.push(structuredClone(this.state)); },
  };
}
const nativeWatched = async () => (await Spend.getWatched()).packages;

test('“Not now” stops the reading and keeps the choice of apps until consent', async () => {
  const ctx = lateUser();
  const apps = [...ctx.watched];
  await Spend.setWatched({ packages: apps });
  assert.equal(needsConsent(ctx.state, ctx.watched), true);
  await pauseReading(ctx);
  assert.deepEqual([await nativeWatched(), ctx.watched, hasConsent(ctx.state)], [[], [], false]);
  assert.equal(needsConsent(ctx.state, ctx.watched), false, 'asked once');
  assert.deepEqual(migrate(ctx.saved.at(-1)).settings.pausedApps, apps);

  await giveConsent(ctx);
  assert.deepEqual([await nativeWatched(), ctx.watched, hasConsent(ctx.state)], [apps, apps, true]);
  assert.equal('pausedApps' in ctx.state.settings, false);
});

test('withdrawing consent forgets apps that were set aside', async () => {
  const ctx = lateUser();
  await pauseReading(ctx);
  await withdrawConsent(ctx);
  await giveConsent(ctx);
  assert.deepEqual([ctx.watched, await nativeWatched()], [[], []]);
});

test('which currencies have rates follows the newest cached answer', () => {
  // Before any answer: the built-in list.
  assert.equal(hasRates('SEK'), true);
  assert.equal(hasRates('BGN', {}), false);
  assert.equal(hasRates('AED', { DKK: {} }), false);
  const cache = {
    DKK: { '2025-12-30': { SEK: 1.5, BGN: 0.26 }, '2026-12-28': { SEK: 1.5, AED: 0.5 } },
    _latest: { DKK: { '2026-12-28': { answered: '2026-12-28', at: 0 } } },
  };
  assert.equal(hasRates('AED', cache), true);
  assert.equal(hasRates('DKK', cache), true, 'the base of the answer');
  assert.equal(hasRates('BGN', cache), false, 'only in an older answer');
  assert.ok(CURRENCIES.includes('BGN'), 'old purchases keep their currency');
});

test('a home currency without rates leaves amounts unconverted and budgets as they were', () => {
  const state = defaultState();
  state.settings.home = 'DKK';
  state.settings.monthBudget = 1000;
  state.purchases = [{ id: 'a', at: '2026-12-01T10:00:00Z', amount: 5, currency: 'DKK', home: 5, homeSource: 'same' }];
  assert.equal(hasRates('AED'), false);
  assert.equal(changeHome(state, 'AED', '2026-12-29').budgetsKept, true);
  assert.deepEqual([state.purchases[0].home, state.purchases[0].pending, state.settings.monthBudget], [null, true, 1000]);
});

test('texts about the user never put “You” into a sentence made for a name', () => {
  for (const code of LANGUAGES) {
    const dict = DICTS[code];
    for (const key of ['split.lessYou', 'split.moreYou', 'split.onlyForYou']) {
      assert.ok(dict[key] && !dict[key].includes('{'), `${code} ${key}`);
    }
    assert.match(dict['split.amountForYou'], /\{currency\}/, code);
    for (const key of ['split.less', 'split.more', 'split.onlyFor', 'split.amountFor']) {
      assert.doesNotMatch(dict[key], /[:：]/, `${code} ${key}`);
    }
  }
});

test('a trip’s start has its own words for today and tomorrow in every language', () => {
  for (const code of LANGUAGES) {
    for (const key of ['travel.startsToday', 'travel.startsTomorrow', 'common.pair']) assert.ok(DICTS[code][key], `${code} ${key}`);
    assert.match(DICTS[code]['travel.startsIn.one'], /\{n\}/, code);
  }
});

test('the policy covers installs from before consent in every language', () => {
  assert.equal(Object.fromEntries(POLICY).consent, 3);
  for (const code of LANGUAGES) {
    assert.ok(DICTS[code]['privacy.consent.p3']?.includes(DICTS[code]['consent.notNow']), code);
  }
});
