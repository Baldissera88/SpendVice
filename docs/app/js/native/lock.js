// The SpendLock plugin on the phone (app lock and screen privacy), and its stand-in in a plain
// browser. The settings belong to the phone, never to the app's state or its backups.

import { isNative, isTest, fakeStore, expose } from './fake.js';

function fakePlugin() {
  const store = fakeStore('lock', {
    enabled: false, timeout: 60, secureScreen: false, turnedOff: false, texts: {},
    // The pretend phone: whether it has a screen lock, and how the next prompt ends.
    deviceSecure: true, answer: 'ok', prompts: 0,
  });
  const listeners = [];
  // In memory only: a reload is a new process, and a new process starts locked.
  let unlocked = false;
  const locked = () => store.load().enabled && !unlocked;
  const emit = () => listeners.forEach((f) => f({ locked: locked() }));
  const checkScreenLock = () => {
    const { enabled, deviceSecure } = store.load();
    if (enabled && !deviceSecure) store.change((d) => { d.enabled = false; d.turnedOff = true; });
  };
  const prompt = () => store.change((d) => { d.prompts += 1; }).answer === 'ok';
  const snapshot = () => {
    const d = store.load();
    return {
      supported: d.deviceSecure, enabled: d.enabled, timeout: d.timeout, secureScreen: d.secureScreen,
      locked: locked(), turnedOff: d.turnedOff,
    };
  };

  expose('lock', {
    data: store.load,
    /** 'ok' or 'cancel': what the person does with the next system prompt. */
    answer(value) { store.change((d) => { d.answer = value; }); },
    /** Sets or removes the phone's screen lock. */
    deviceSecure(value) { store.change((d) => { d.deviceSecure = value; }); },
    /** The app was in the background for this many seconds and is in front again. */
    away(seconds) {
      checkScreenLock();
      const { enabled, timeout } = store.load();
      if (enabled && seconds >= timeout) unlocked = false;
      emit();
    },
  });

  return {
    status: async () => {
      checkScreenLock();
      const result = snapshot();
      // The notice that the lock turned itself off is given once.
      if (result.turnedOff) store.change((d) => { d.turnedOff = false; });
      return result;
    },
    configure: async ({ enabled, timeout, secureScreen, ...texts }) => {
      store.change((d) => { Object.assign(d.texts, texts); });
      if (locked()) return snapshot();
      const before = store.load();
      const switches = enabled !== undefined && enabled !== before.enabled && before.deviceSecure;
      // While the lock is on, a longer timeout or screen privacy off needs the same confirmation.
      const weakens = before.enabled && before.deviceSecure
        && (timeout > before.timeout || (secureScreen === false && before.secureScreen));
      if (switches || weakens) {
        if (!prompt()) return snapshot();
        unlocked = true;
      }
      store.change((d) => {
        if (switches) d.enabled = enabled;
        if (timeout !== undefined) d.timeout = timeout;
        if (secureScreen !== undefined) d.secureScreen = secureScreen;
      });
      return snapshot();
    },
    unlock: async () => {
      if (locked() && prompt()) {
        unlocked = true;
        emit();
      }
      return snapshot();
    },
    addListener: (name, f) => { if (name === 'state') listeners.push(f); },
  };
}

// A computer: there is no app lock, and nothing is ever locked.
const OPEN = { supported: false, enabled: false, timeout: 60, secureScreen: false, locked: false, turnedOff: false };
const absent = () => ({
  status: async () => ({ ...OPEN }),
  configure: async () => ({ ...OPEN }),
  unlock: async () => ({ ...OPEN }),
  addListener: () => {},
});

export const Lock = isNative ? window.Capacitor.Plugins.SpendLock : isTest ? fakePlugin() : absent();
