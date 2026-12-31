// The SpendReminders plugin on the phone, and its stand-in in a plain browser.

import { isNative, isTest, fakeStore, expose } from './fake.js';

function fakePlugin() {
  const store = fakeStore('reminders', { on: false, items: [], keep: [], pushes: 0, link: null, sent: {}, blocked: false });
  const listeners = [];
  expose('reminders', {
    data: store.load,
    /** A tap on a posted reminder. */
    tap() { store.change((d) => { d.link = 'subscriptions'; }); listeners.forEach((f) => f({})); },
    /** The phone has posted the reminder `id`. */
    post(id) {
      store.change((d) => {
        d.sent[id] = Date.now();
        d.items = d.items.filter((i) => i.id !== id);
      });
    },
  });
  return {
    /** The whole list of what is still to be said; it replaces the one before. */
    schedule: async ({ on, items, keep }) => { store.change((d) => { Object.assign(d, { on, items, keep }); d.pushes++; }); },
    status: async () => {
      const { blocked, sent } = store.load();
      return { blocked, sent };
    },
    takeLink: async () => {
      const { link } = store.load();
      if (link) store.change((d) => { d.link = null; });
      return link ? { route: link } : {};
    },
    addListener: (name, f) => { if (name === 'link') listeners.push(f); },
  };
}

// A computer: nothing posts reminders.
const absent = () => ({
  schedule: async () => {},
  status: async () => ({ blocked: false, sent: {} }),
  takeLink: async () => ({}),
  addListener: () => {},
});

export const Reminders = isNative ? window.Capacitor.Plugins.SpendReminders : isTest ? fakePlugin() : absent();
