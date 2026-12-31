// The Spend plugin on the phone. Under the tests a stand-in keeps its data in localStorage, and
// window.__spendFake lets the browser test post notifications. A real browser reads nothing.

import { isNative, isTest, FAKE_PREFIX } from './native/fake.js';

export { isNative };

const KEY = FAKE_PREFIX;
// As in Inbox.java: how long a delivered item waits for its ack.
const DELIVERED_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

function fakePlugin() {
  const listeners = [];
  const load = () => ({ access: false, alerts: false, watched: [], inbox: [], raw: [], shade: [], budget: null, home: null, ...JSON.parse(localStorage.getItem(KEY) || '{}') });
  const change = (edit) => {
    const data = load();
    edit(data);
    localStorage.setItem(KEY, JSON.stringify(data));
    return data;
  };
  const apps = [
    ['com.example.bank', 'Eksempel Bank'], ['com.example.kamera', 'Kamera'], ['dk.example.mobilepay', 'MobilePay'],
    ['com.example.musik', 'Musik'], ['com.example.wallet', 'Google Wallet'],
  ].map(([pkg, label]) => ({ pkg, label }));

  // Merged: the other stand-ins add their own helpers to the same object.
  window.__spendFake = Object.assign(window.__spendFake ?? {}, {
    /** An item as the native parser would deliver it. Without an amount it only shows in the log. */
    notify(item) {
      const full = { postedAt: Date.now(), title: '', text: '', ...item };
      full.appLabel ??= apps.find((a) => a.pkg === full.pkg)?.label ?? full.pkg;
      const parsed = full.amount > 0;
      change((d) => {
        d.raw.unshift({ ...full, id: `raw-${Math.random().toString(36).slice(2)}`, parsed });
        if (parsed) d.inbox.push({ id: `fake-${Math.random().toString(36).slice(2)}`, merchant: '', ...full });
      });
      if (parsed) listeners.forEach((f) => f(full));
    },
    /** A notification that was posted before the app watched its sender and is still showing. */
    park(item) { change((d) => { d.shade.push({ title: '', text: '', merchant: '', ...item }); }); },
    setAccess(value) { change((d) => { d.access = value; }); },
    data: load,
  });

  return {
    status: async () => { const { access, alerts } = load(); return { access, alerts }; },
    openAccessSettings: async () => { change((d) => { d.access = true; }); },
    openAppSettings: async () => {},
    requestAlerts: async () => ({ alerts: change((d) => { d.alerts = true; }).alerts }),
    listApps: async () => ({ apps }),
    getWatched: async () => ({ packages: load().watched }),
    setWatched: async ({ packages }) => { change((d) => { d.watched = packages; }); },
    // The items stay until ack, as on the phone.
    drain: async () => {
      const now = Date.now();
      const { inbox } = change((d) => {
        d.inbox = d.inbox.filter((i) => !(now - i.deliveredAt > DELIVERED_KEEP_MS));
        for (const item of d.inbox) item.deliveredAt ??= now;
      });
      return { items: inbox };
    },
    ack: async ({ ids }) => { change((d) => { d.inbox = d.inbox.filter((i) => !ids.includes(i.id)); }); },
    scan: async () => {
      const before = load();
      if (!before.access) return { connected: false, found: 0 };
      const fresh = before.shade.filter((n) => before.watched.includes(n.pkg));
      change((d) => {
        d.shade = d.shade.filter((n) => !d.watched.includes(n.pkg));
        for (const n of fresh) {
          const full = { ...n, appLabel: apps.find((a) => a.pkg === n.pkg)?.label ?? n.pkg };
          d.raw.unshift({ ...full, id: `raw-${Math.random().toString(36).slice(2)}`, parsed: true });
          d.inbox.push({ id: `fake-${Math.random().toString(36).slice(2)}`, ...full });
        }
      });
      return { connected: true, found: fresh.length };
    },
    rawLog: async () => ({ items: load().raw }),
    clearRawLog: async () => { change((d) => { d.raw = []; }); },
    // Access, the alerts permission and the notifications still showing belong to the phone.
    clearAll: async () => {
      change((d) => { Object.assign(d, { watched: [], inbox: [], raw: [], budget: null, home: null }); });
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(`${FAKE_PREFIX}-`)) localStorage.removeItem(key);
      }
    },
    setBudget: async ({ budget }) => { change((d) => { d.budget = budget; }); },
    setHome: async ({ currency }) => { change((d) => { d.home = currency; }); },
    addListener: (name, f) => { listeners.push(f); },
  };
}

// A computer: there are no notifications to read.
const absent = () => ({
  status: async () => ({ access: false, alerts: false }),
  openAccessSettings: async () => {},
  openAppSettings: async () => {},
  requestAlerts: async () => ({ alerts: false }),
  listApps: async () => ({ apps: [] }),
  getWatched: async () => ({ packages: [] }),
  setWatched: async () => {},
  drain: async () => ({ items: [] }),
  ack: async () => {},
  scan: async () => ({ connected: false, found: 0 }),
  rawLog: async () => ({ items: [] }),
  clearRawLog: async () => {},
  clearAll: async () => {},
  setBudget: async () => {},
  setHome: async () => {},
  addListener: () => {},
});

export const Spend = isNative ? window.Capacitor.Plugins.Spend : isTest ? fakePlugin() : absent();
