// The SpendRules plugin on the phone (taught formats), and its stand-in in a plain browser.

import { isNative, isTest, fakeStore, expose } from './fake.js';

function fakePlugin() {
  const store = fakeStore('rules', { rules: [] });
  expose('rules', { data: store.load });
  let emulating = false;
  return {
    setRules: async ({ rules }) => {
      store.change((d) => { d.rules = rules; });
      return { count: rules.length };
    },
    /** As the listener does: a taught format comes before the parser. `match` is matchRules. */
    emulate(match) {
      const phone = globalThis.window?.__spendFake;
      if (emulating || !phone?.notify) return;
      emulating = true;
      const notify = phone.notify;
      phone.notify = (item) => {
        const home = phone.data().home || 'DKK';
        const hit = match(store.load().rules, item.pkg, item.title ?? '', item.text ?? '', home);
        if (!hit) return notify(item);
        // Taught formats come before the withdrawal reader, so what they claim or skip is no cash.
        const { kind, ...rest } = item;
        if (!hit.purchase) return notify({ ...rest, amount: null });
        const { amount, currency, merchant, home: charged } = hit.purchase;
        return notify({
          ...rest, amount, currency, merchant, rule: hit.ruleId, home: charged || undefined,
          homeCurrency: charged ? home : undefined,
        });
      };
    },
  };
}

// A computer: no listener to give the taught formats to.
const absent = () => ({
  setRules: async ({ rules }) => ({ count: rules.length }),
});

export const Rules = isNative ? window.Capacitor.Plugins.SpendRules : isTest ? fakePlugin() : absent();
