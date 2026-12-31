// The web side of the app lock. The phone enforces it (LockPlugin.java covers the web view and
// asks for the screen lock). Here: links from the tile, a shortcut, a receipt or a reminder
// wait until the app is unlocked, and a second cover lies over the page.

import { Lock } from './native/lock.js';
import { onBoot, onChanged } from './hooks.js';
import { h, dialog, hasUnsavedInput } from './ui.js';
import { t } from './i18n/index.js';

/** Seconds in the background before the app locks again. */
export const TIMEOUTS = [0, 60, 300, 900];

/** The texts of the native lock screen and prompt, in the app's language. */
export const nativeTexts = () => ({
  title: t('lock.coverTitle'),
  prompt: t('lock.promptText'),
  button: t('lock.unlock'),
  other: t('lock.useScreenLock'),
});

/** Keeps the latest address asked for while locked. Locked until the phone has said otherwise. */
export function linkGate() {
  let locked = true;
  let held = null;
  return {
    get locked() { return locked; },
    /** True if the address must not be followed now. */
    hold(route) {
      if (locked && route) held = route;
      return locked;
    },
    /** Returns the address to follow now that the app is unlocked, or null. */
    set(value) {
      locked = value;
      if (locked) return null;
      const route = held;
      held = null;
      return route;
    },
  };
}

const gate = linkGate();
let cover = null;

function showCover() {
  if (cover?.isConnected) return;
  const node = h('dialog', { class: 'lock-cover', 'aria-labelledby': 'lock-cover-title' },
    h('h1', { id: 'lock-cover-title' }, t('lock.coverTitle')),
    h('button', { type: 'button', class: 'btn big', onclick: () => unlock() }, t('lock.unlock')));
  // Neither Escape nor anything else closes it while the app is locked.
  node.addEventListener('cancel', (e) => e.preventDefault());
  node.addEventListener('close', () => {
    node.remove();
    if (gate.locked && cover === node) showCover();
  });
  cover = node;
  document.body.append(node);
  node.showModal();
}

function hideCover() {
  if (!cover) return;
  const node = cover;
  cover = null;
  // A message shown meanwhile must not leave the page with the cover.
  const box = document.getElementById('toast');
  if (box && node.contains(box)) document.body.append(box);
  node.remove();
}

function setLocked(value) {
  const route = gate.set(value);
  if (value) showCover();
  else hideCover();
  // As for any link: never over something half typed.
  if (route && !hasUnsavedInput()) location.hash = route;
}

/** Asks the phone how things stand, and follows. Returns the status. */
export async function refresh() {
  const status = await Lock.status();
  setLocked(status.locked);
  if (status.turnedOff) dialog({ title: t('lock.title'), text: t('lock.turnedOff') });
  return status;
}

async function unlock() {
  try {
    await Lock.unlock();
    await refresh();
  } catch (error) {
    console.error(error);
  }
}

// Added when this module is loaded, so it runs before the router's own listener.
globalThis.window?.addEventListener?.('hashchange', (e) => {
  if (!gate.hold(location.hash.slice(1))) return;
  e.stopImmediatePropagation();
  history.replaceState(null, '', new URL(e.oldURL).hash || '#home');
});

const check = () => refresh().catch((error) => {
  console.error(error);
  // Without the plugin there is no lock; the pages must still work. The phone covers them itself.
  setLocked(false);
});

let sentTexts = '';

async function pushTexts() {
  const texts = nativeTexts();
  const json = JSON.stringify(texts);
  if (json === sentTexts) return;
  await Lock.configure(texts);
  sentTexts = json;
}

onBoot.push(async () => {
  Lock.addListener('state', ({ locked }) => {
    // At once, so that a link arriving with it is already held.
    setLocked(locked);
    check();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  await check();
  await pushTexts();
});

onChanged.push(async () => {
  // The cover follows a change of language too.
  if (cover) {
    cover.querySelector('h1').textContent = t('lock.coverTitle');
    cover.querySelector('button').textContent = t('lock.unlock');
  }
  await pushTexts();
});
