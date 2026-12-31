// Where the app runs: inside the Android app, under the browser tests' stand-in phone, or in a
// real browser (the web edition). The three are told apart here and nowhere else.

import { claimTab, mayWrite } from './tab.js';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

/** 'native', 'test' or 'web'. */
export function environment(scope = globalThis) {
  const win = scope.window;
  if (win?.Capacitor?.isNativePlatform?.()) return 'native';
  // Node runs the unit tests; the app itself never runs there.
  if (scope.process?.versions?.node) return 'test';
  // The browser tests set this before any script of the app runs.
  if (win?.__SPENDVICE_TEST__ === true) return 'test';
  // By hand, on this computer only: a link to the published app can not turn the stand-in on.
  if (LOCAL.includes(win?.location?.hostname) && new URLSearchParams(win.location.search).get('fake') === '1') return 'test';
  return 'web';
}

export const isNative = () => environment() === 'native';
export const isTest = () => environment() === 'test';
export const isWeb = () => environment() === 'web';

// ---------- What the web edition leaves out ----------

// Pages of Settings that only mean something on a phone.
const PHONE_PAGES = ['consent', 'teach', 'receipts', 'lock'];

/** Where an address of a phone-only page leads on a computer, or null for any other address. */
export function webRoute(hash) {
  const [name, page] = String(hash).replace(/^#/, '').split('/');
  if (name === 'pro' || (name === 'settings' && PHONE_PAGES.includes(page))) return 'settings';
  return null;
}

// ---------- One tab at a time ----------

const LOCK = 'spendvice-app';
const ASIDE = 'spendvice-aside';

/**
 * Two tabs would each save over what the other has saved. The newest one takes the app; the one
 * before it reloads and waits. Resolves false in a tab that has been set aside.
 */
export async function holdTab() {
  if (sessionStorage.getItem(ASIDE)) return false;
  if (navigator.locks) {
    await new Promise((held) => {
      navigator.locks.request(LOCK, { steal: true }, () => {
        held();
        return new Promise(() => {});
      }).catch(setAside);
    });
  }
  // Before the state is read: whatever an older tab writes from now on is refused (tab.js).
  claimTab(setAside);
  // A tab that slept, or comes back from the browser's Back, may not have heard of a newer one.
  document.addEventListener('visibilitychange', () => mayWrite());
  window.addEventListener('pageshow', (event) => { if (event.persisted && mayWrite()) location.reload(); });
  return true;
}

function setAside() {
  sessionStorage.setItem(ASIDE, '1');
  location.reload();
}

export function takeTab() {
  sessionStorage.removeItem(ASIDE);
  location.reload();
}

// ---------- Offline ----------

/** Registers sw.js where a browser allows one (https or this computer). `onUpdate`: a new version waits. */
export function registerWorker(onUpdate) {
  if (!isWeb() || !window.isSecureContext || !navigator.serviceWorker) return;
  navigator.serviceWorker.register('sw.js').then((registration) => {
    // Without a controller this is the first visit, and there is nothing to be newer than.
    const tell = () => { if (navigator.serviceWorker.controller) onUpdate(); };
    const watch = (worker) => worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') tell();
    });
    if (registration.waiting) tell();
    watch(registration.installing);
    registration.addEventListener('updatefound', () => watch(registration.installing));
  }).catch((error) => console.warn('no offline copy', error?.name));
}
