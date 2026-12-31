// The SpendQuick plugin on the phone (the tile and the launcher shortcuts), and its stand-in in
// a plain browser.

import { isNative, isTest, fakeStore, expose } from './fake.js';

function fakePlugin() {
  const store = fakeStore('quick', { link: null, keyboard: 0 });
  const listeners = [];
  expose('quick', {
    data: store.load,
    /** A tap on the tile or a shortcut: 'add' or 'add/cash'. */
    open(route) { store.change((d) => { d.link = route; }); listeners.forEach((f) => f({})); },
  });
  return {
    takeLink: async () => {
      const { link } = store.load();
      if (link) store.change((d) => { d.link = null; });
      return link ? { route: link } : {};
    },
    // The phone brings up its keyboard; here the calls are only counted.
    showKeyboard: async () => { store.change((d) => { d.keyboard += 1; }); },
    addListener: (name, f) => { if (name === 'link') listeners.push(f); },
  };
}

// A computer: no tile, no launcher shortcuts and no keyboard to bring up.
const absent = () => ({
  takeLink: async () => ({}),
  showKeyboard: async () => {},
  addListener: () => {},
});

export const Quick = isNative ? window.Capacitor.Plugins.SpendQuick : isTest ? fakePlugin() : absent();
