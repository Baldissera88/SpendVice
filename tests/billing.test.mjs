// Pro purchase: the entitlement rules, the flow with Google Play, and what tampering cannot do.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const local = new Map();
globalThis.localStorage = {
  getItem: (k) => local.get(k) ?? null,
  setItem: (k, v) => local.set(k, String(v)),
  removeItem: (k) => local.delete(k),
};
globalThis.window = {};

const {
  createBilling, entitlement, isPro, proSource, isEnforced, withinGrace, newSession,
  BILLING_ENFORCED, EARLY_USERS, GRACE_MS, PRODUCT_ID,
} = await import('../www/js/billing.js');
const { Billing } = await import('../www/js/native/billing.js');
const { can, FEATURES } = await import('../www/js/pro.js');
const { defaultState, migrate } = await import('../www/js/store.js');
const { keepPhoneSettings, readBackup, buildBackup } = await import('../www/js/backup.js');

const NOW = Date.parse('2026-12-29T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const ON = { enforced: true, earlyUsers: 'pay' };
const pause = () => new Promise((resolve) => setTimeout(resolve, 60));
const play = (patch) => window.__spendFake.billing.play(patch);
const calls = () => window.__spendFake.billing.data().calls;
const SOLD = { product: { price: '59,00 kr.' } };

function service(patch = SOLD, config = ON, clock = () => NOW) {
  local.clear();
  window.__spendFake.billing.reset();
  play(patch);
  return createBilling({ plugin: Billing, config: () => config, now: clock, timeout: 200 });
}

const free = () => {
  const state = defaultState();
  state.settings.pro = false;
  state.settings.proSource = null;
  return state;
};

test('this release sells nothing: the switch is off and the early-user choice is open', () => {
  assert.equal(BILLING_ENFORCED, false);
  assert.equal(EARLY_USERS, 'undecided');
  const state = defaultState();
  for (const feature of FEATURES) assert.equal(can(state, feature), true);
});

test('the switch does nothing until the early-user choice is made', () => {
  assert.equal(isEnforced({ enforced: true, earlyUsers: 'undecided' }), false);
  assert.equal(isEnforced({ enforced: false, earlyUsers: 'pay' }), false);
  assert.equal(isEnforced({ enforced: 'true', earlyUsers: 'pay' }), false);
  assert.equal(isEnforced(ON), true);
  assert.equal(isEnforced({ enforced: true, earlyUsers: 'keep' }), true);
});

test('only an answer from Play can lock anything', () => {
  const session = (patch) => ({ ...newSession(), ...patch });
  const product = { id: PRODUCT_ID, price: '1' };
  const status = (patch) => entitlement(session(patch), { enforced: true, now: NOW });
  assert.equal(status({}), 'early');
  assert.equal(status({ product }), 'early', 'purchases not answered yet');
  assert.equal(status({ owned: false }), 'early', 'no product in Play');
  assert.equal(status({ product, owned: false }), 'free');
  assert.equal(status({ product, owned: true }), 'owned');
  assert.equal(status({ product, owned: false, confirmedAt: NOW }), 'free', 'Play overrules the cache');
  assert.equal(entitlement(session({ product, owned: false }), { enforced: false, now: NOW }), 'early');
});

test('a confirmed purchase counts for 14 days while Play cannot be asked', () => {
  assert.ok(withinGrace(NOW - GRACE_MS, NOW));
  assert.ok(!withinGrace(NOW - GRACE_MS - 1, NOW));
  assert.ok(!withinGrace(NOW + DAY, NOW), 'a time in the future');
  for (const bad of [0, null, undefined, NaN, Infinity, '1']) assert.ok(!withinGrace(bad, NOW));
  const at = { ...newSession(), confirmedAt: NOW - 13 * DAY };
  assert.equal(entitlement(at, { enforced: true, now: NOW }), 'owned');
  assert.equal(entitlement(at, { enforced: true, now: NOW + 2 * DAY }), 'early');
});

test('with the switch off the price is shown and nothing can be bought', async () => {
  const billing = service(SOLD, { enforced: false, earlyUsers: 'pay' });
  await billing.load();
  assert.equal(billing.session().product.price, '59,00 kr.');
  assert.equal(billing.status(), 'early');
  await billing.buy();
  assert.ok(!calls().includes('buy'));
});

test('connect, price, purchase, acknowledge, entitlement', async () => {
  const billing = service();
  const state = free();
  assert.equal(isPro(state, billing), true, 'unlocked until Play has answered');
  await billing.load();
  assert.equal(billing.session().phase, 'ready');
  assert.equal(isPro(state, billing), false);
  await billing.buy();
  await pause();
  assert.equal(billing.session().flow, 'done');
  assert.equal(isPro(state, billing), true);
  assert.equal(calls().filter((c) => c === 'acknowledge').length, 1);
  assert.equal(window.__spendFake.billing.data().play.acknowledged, true);
  assert.equal(state.settings.pro, false, 'the state is not written');
});

test('a purchase that was never acknowledged is acknowledged on the next start', async () => {
  const billing = service({ ...SOLD, owned: 'purchased', acknowledged: false });
  await billing.load();
  assert.equal(billing.status(), 'owned');
  assert.equal(window.__spendFake.billing.data().play.acknowledged, true);
});

test('cancelled and failed purchases change nothing', async () => {
  for (const [outcome, flow] of [['cancel', 'cancelled'], ['error', 'error']]) {
    const billing = service({ ...SOLD, outcome });
    await billing.load();
    await billing.buy();
    await pause();
    assert.equal(billing.session().flow, flow);
    assert.equal(billing.status(), 'free');
  }
});

test('a pending payment does not unlock until it has gone through', async () => {
  const billing = service({ ...SOLD, outcome: 'pending' });
  await billing.load();
  await billing.buy();
  await pause();
  assert.equal(billing.session().flow, 'pending');
  assert.equal(billing.status(), 'free');
  assert.ok(!calls().includes('acknowledge'));
  await billing.buy();
  assert.equal(calls().filter((c) => c === 'buy').length, 1, 'no second purchase');
  await billing.refresh({ force: true });
  assert.equal(billing.session().flow, 'pending');
  window.__spendFake.billing.completePending();
  await pause();
  assert.equal(billing.status(), 'owned');
  assert.equal(billing.session().flow, 'done');
});

test('a refunded purchase is taken away when Play stops reporting it', async () => {
  const billing = service({ ...SOLD, owned: 'purchased', acknowledged: true });
  await billing.load();
  assert.equal(billing.status(), 'owned');
  window.__spendFake.billing.revoke();
  await billing.refresh({ force: true });
  assert.equal(billing.status(), 'free');
  assert.equal(billing.session().flow, 'revoked');
  assert.equal(window.__spendFake.billing.data().confirmedAt, 0);
});

test('restore finds a purchase, or says there is none', async () => {
  const billing = service();
  await billing.load();
  await billing.restore();
  assert.equal(billing.session().flow, 'nothing');
  play({ owned: 'purchased' });
  await billing.restore();
  assert.equal(billing.session().flow, 'restored');
  assert.equal(billing.status(), 'owned');
  play({ failPurchases: true });
  await billing.restore();
  assert.equal(billing.session().flow, 'error');
  assert.equal(billing.status(), 'owned');
});

test('without Play everything is unlocked, and it can be tried again', async () => {
  const billing = service({ service: false });
  await billing.load();
  assert.equal(billing.session().phase, 'unavailable');
  assert.equal(isPro(free(), billing), true);
  await billing.restore();
  assert.equal(billing.session().flow, 'error');
  play({ service: true, ...SOLD });
  await billing.load();
  assert.equal(billing.status(), 'free');
});

test('a plugin that throws, hangs or is missing methods never breaks anything', async () => {
  const boom = () => { throw new TypeError('not a function'); };
  for (const plugin of [{}, { cached: boom, connect: boom }, { cached: async () => null, connect: () => new Promise(() => {}) }]) {
    const billing = createBilling({ plugin, config: () => ON, timeout: 20 });
    await billing.load();
    await billing.buy();
    await billing.restore();
    assert.equal(billing.session().phase, 'unavailable');
    assert.equal(isPro(free(), billing), true);
  }
  const broken = createBilling({ plugin: {}, config: () => { throw new Error('no'); } });
  assert.equal(broken.enforced(), false);
});

test('a product Play does not have leaves early access on', async () => {
  const billing = service({ product: null });
  await billing.load();
  assert.equal(billing.status(), 'early');
  assert.equal(isPro(free(), billing), true);
});

test('offline, a recent confirmation shows as owned and an old one does not', async () => {
  for (const [age, status] of [[13 * DAY, 'owned'], [15 * DAY, 'early']]) {
    const billing = service({ service: false });
    window.__spendFake.billing.configure({ confirmedAt: NOW - age });
    await billing.load();
    assert.equal(billing.status(), status);
  }
});

test('edited state cannot claim a purchase', async () => {
  const billing = service();
  await billing.load();
  const state = free();
  state.settings.pro = true;
  state.settings.proSource = 'play';
  state.billing = { product: PRODUCT_ID, checkedAt: new Date(NOW).toISOString(), owned: true, token: 'x', confirmedAt: NOW };
  assert.equal(isPro(migrate(state), billing), false);
});

test('a backup cannot bring Pro or early access along', async () => {
  const billing = service(SOLD, { enforced: true, earlyUsers: 'keep' });
  await billing.load();
  const early = defaultState();
  early.billing.earlySince = '2026-12-29T00:00:00.000Z';
  early.settings.proSource = 'play';
  const file = JSON.stringify(buildBackup(early));
  const restored = keepPhoneSettings(readBackup(file).state, free());
  assert.equal(restored.billing.earlySince, undefined);
  assert.equal(isPro(restored, billing), false);
});

test('early users keep Pro only if that is the choice', async () => {
  const state = defaultState();
  state.billing.earlySince = '2026-12-29T00:00:00.000Z';
  for (const [earlyUsers, expected, source] of [['keep', true, 'kept'], ['pay', false, 'free']]) {
    const billing = service(SOLD, { enforced: true, earlyUsers });
    await billing.load();
    assert.equal(isPro(migrate(state), billing), expected);
    assert.equal(proSource(state, billing), source);
    assert.equal(isPro(defaultState(), billing), false, 'a new installation');
  }
});

test('a redraw after a failure does not connect again at once', async () => {
  let time = NOW;
  const billing = service({ service: false }, ON, () => time);
  billing.subscribe((session) => { if (session.phase === 'unavailable') billing.refresh(); });
  await billing.load();
  await pause();
  const connects = () => calls().filter((c) => c === 'connect').length;
  assert.equal(connects(), 1);
  time += 61000;
  await billing.refresh();
  assert.equal(connects(), 2);
});

test('calls made at the same time share one connection', async () => {
  const billing = service();
  await Promise.all([billing.load(), billing.load()]);
  assert.equal(calls().filter((c) => c === 'connect').length, 1);
});

test('every method of the stand-in exists in the native plugin, and the library is declared', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const java = read('android/app/src/main/java/dk/baldissera/spendvice/BillingPlugin.java');
  const native = new Set([...java.matchAll(/@PluginMethod\s+public void (\w+)/g)].map((m) => m[1]));
  assert.deepEqual(Object.keys(Billing).filter((n) => !['addListener', 'testConfig'].includes(n) && !native.has(n)), []);
  assert.match(read('android/app/build.gradle'), /com\.android\.billingclient:billing:\d+\.\d+\.\d+/);
});
