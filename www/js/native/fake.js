// Shared by the plugin wrappers: whether the app runs on a phone, and the storage of the
// browser stand-ins.

export const isNative = !!globalThis.window?.Capacitor?.isNativePlatform?.();

// Spend.clearAll() in the stand-in removes every key with this prefix.
export const FAKE_PREFIX = 'spendvice-fake';

/** A small JSON document in localStorage for one stand-in plugin. */
export function fakeStore(name, initial) {
  const key = `${FAKE_PREFIX}-${name}`;
  const load = () => ({ ...structuredClone(initial), ...JSON.parse(localStorage.getItem(key) || '{}') });
  const change = (edit) => {
    const data = load();
    edit(data);
    localStorage.setItem(key, JSON.stringify(data));
    return data;
  };
  return { load, change };
}

/** Makes a stand-in's test helpers reachable as window.__spendFake.<name>. */
export function expose(name, helpers) {
  if (!globalThis.window) return;
  window.__spendFake ??= {};
  window.__spendFake[name] = helpers;
}
