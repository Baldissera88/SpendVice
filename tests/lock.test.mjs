import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const local = new Map();
globalThis.localStorage = {
  getItem: (k) => local.get(k) ?? null,
  setItem: (k, v) => local.set(k, String(v)),
};
globalThis.window = {};

const { Lock } = await import('../www/js/native/lock.js');
const { linkGate, TIMEOUTS, nativeTexts } = await import('../www/js/lock.js');
const { defaultState } = await import('../www/js/store.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const JAVA = read('android/app/src/main/java/dk/baldissera/spendvice/LockPlugin.java');
const fake = () => window.__spendFake.lock;

test('links wait while locked, and only the latest one is followed', () => {
  const gate = linkGate();
  assert.equal(gate.locked, true, 'locked until the phone has answered');
  assert.equal(gate.hold('add'), true);
  assert.equal(gate.hold('purchases/abc'), true);
  assert.equal(gate.hold(''), true);
  assert.equal(gate.set(false), 'purchases/abc');
  assert.equal(gate.set(false), null, 'once');
  assert.equal(gate.hold('subscriptions'), false);
  assert.equal(gate.set(true), null);
  assert.equal(gate.set(false), null, 'an address followed while unlocked is not kept');
});

test('turning the lock on and off takes the phone’s confirmation', async () => {
  local.clear();
  fake().answer('cancel');
  assert.equal((await Lock.configure({ enabled: true })).enabled, false);
  fake().answer('ok');
  const on = await Lock.configure({ enabled: true });
  assert.deepEqual([on.enabled, on.locked, on.timeout], [true, false, 60]);
  fake().answer('cancel');
  assert.equal((await Lock.configure({ enabled: false })).enabled, true);
});

test('weakening the lock while it is on takes the confirmation too', async () => {
  local.clear();
  fake().answer('ok');
  await Lock.configure({ enabled: true, timeout: 60, secureScreen: true });
  const prompts = () => fake().data().prompts;
  const before = prompts();
  fake().answer('cancel');
  const stronger = await Lock.configure({ timeout: 0 });
  assert.deepEqual([stronger.timeout, prompts()], [0, before], 'a shorter time needs none');
  const longer = await Lock.configure({ timeout: 900 });
  assert.deepEqual([longer.timeout, prompts()], [0, before + 1]);
  const open = await Lock.configure({ secureScreen: false });
  assert.deepEqual([open.secureScreen, prompts()], [true, before + 2]);
  fake().answer('ok');
  assert.equal((await Lock.configure({ timeout: 900 })).timeout, 900);
  assert.equal((await Lock.configure({ secureScreen: false })).secureScreen, false);
  assert.equal(prompts(), before + 4);
  fake().answer('cancel');
  assert.equal((await Lock.configure({ secureScreen: true })).secureScreen, true);
  assert.equal(prompts(), before + 4, 'turning screen privacy on needs none');
});

test('with the lock off, the timeout and screen privacy need no confirmation', async () => {
  local.clear();
  fake().answer('cancel');
  await Lock.configure({ timeout: 900, secureScreen: true });
  const after = await Lock.configure({ secureScreen: false });
  assert.deepEqual([after.timeout, after.secureScreen, fake().data().prompts], [900, false, 0]);
});

test('the app locks after the chosen time, and nothing can be changed while locked', async () => {
  local.clear();
  fake().answer('ok');
  await Lock.configure({ enabled: true, timeout: 300 });
  fake().away(299);
  assert.equal((await Lock.status()).locked, false);
  fake().away(300);
  assert.equal((await Lock.status()).locked, true);
  const after = await Lock.configure({ enabled: false, timeout: 900, secureScreen: true });
  assert.deepEqual([after.enabled, after.timeout, after.secureScreen], [true, 300, false]);
  fake().answer('cancel');
  assert.equal((await Lock.unlock()).locked, true);
  fake().answer('ok');
  assert.equal((await Lock.unlock()).locked, false);
});

test('without a screen lock it cannot be turned on, and turns itself off with one notice', async () => {
  local.clear();
  fake().deviceSecure(false);
  const none = await Lock.configure({ enabled: true });
  assert.deepEqual([none.supported, none.enabled], [false, false]);
  fake().deviceSecure(true);
  fake().answer('ok');
  await Lock.configure({ enabled: true, timeout: 0 });
  fake().away(1);
  fake().deviceSecure(false);
  const gone = await Lock.status();
  assert.deepEqual([gone.enabled, gone.locked, gone.turnedOff], [false, false, true]);
  assert.equal((await Lock.status()).turnedOff, false);
});

test('the settings are the phone’s: none are in the app state, so none are in a backup', () => {
  assert.doesNotMatch(JSON.stringify(defaultState()), /appLock|secureScreen|lockTimeout/);
});

test('the native plugin offers what the stand-in does, with the same choices and texts', () => {
  const native = new Set([...JAVA.matchAll(/@PluginMethod\s+public void (\w+)/g)].map((m) => m[1]));
  assert.deepEqual(Object.keys(Lock).filter((name) => name !== 'addListener' && !native.has(name)), []);
  assert.match(JAVA, /name = "SpendLock"/);
  for (const seconds of TIMEOUTS) assert.ok(JAVA.includes(`seconds == ${seconds}`), String(seconds));
  for (const key of Object.keys(nativeTexts())) assert.ok(JAVA.includes(`= "${key}";`), key);
});

test('the plugin is registered, cleared with the data, and allowed to ask', () => {
  const java = (name) => read(`android/app/src/main/java/dk/baldissera/spendvice/${name}.java`);
  assert.match(java('MainActivity'), /registerPlugin\(LockPlugin\.class\)/);
  assert.match(java('SpendPlugin'), /LockPlugin\.clear\(getContext\(\)\)/);
  assert.match(read('android/app/src/main/AndroidManifest.xml'), /android\.permission\.USE_BIOMETRIC/);
});
