// The Spend plugin on the phone. In a plain browser a stand-in keeps its data in
// localStorage, and window.__spendFake lets the browser test post notifications.

const KEY = 'spendvice-fake';

function fakePlugin() {
  const listeners = [];
  const load = () => ({ access: false, alerts: false, watched: [], inbox: [], raw: [], shade: [], budget: null, ...JSON.parse(localStorage.getItem(KEY) || '{}') });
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

  window.__spendFake = {
    /** An item as the native parser would deliver it. Without an amount it only shows in the log. */
    notify(item) {
      const full = { postedAt: Date.now(), title: '', text: '', ...item };
      full.appLabel ??= apps.find((a) => a.pkg === full.pkg)?.label ?? full.pkg;
      const parsed = full.amount > 0;
      change((d) => {
        d.raw.unshift({ ...full, parsed });
        if (parsed) d.inbox.push({ id: `fake-${Math.random().toString(36).slice(2)}`, merchant: '', ...full });
      });
      if (parsed) listeners.forEach((f) => f(full));
    },
    /** A notification that was posted before the app watched its sender and is still showing. */
    park(item) { change((d) => { d.shade.push({ title: '', text: '', merchant: '', ...item }); }); },
    setAccess(value) { change((d) => { d.access = value; }); },
    data: load,
  };

  return {
    status: async () => { const { access, alerts } = load(); return { access, alerts }; },
    openAccessSettings: async () => { change((d) => { d.access = true; }); },
    openAppSettings: async () => {},
    requestAlerts: async () => ({ alerts: change((d) => { d.alerts = true; }).alerts }),
    listApps: async () => ({ apps }),
    getWatched: async () => ({ packages: load().watched }),
    setWatched: async ({ packages }) => { change((d) => { d.watched = packages; }); },
    drain: async () => {
      const items = load().inbox;
      change((d) => { d.inbox = []; });
      return { items };
    },
    scan: async () => {
      const before = load();
      if (!before.access) return { connected: false, found: 0 };
      const fresh = before.shade.filter((n) => before.watched.includes(n.pkg));
      change((d) => {
        d.shade = d.shade.filter((n) => !d.watched.includes(n.pkg));
        for (const n of fresh) {
          const full = { ...n, appLabel: apps.find((a) => a.pkg === n.pkg)?.label ?? n.pkg };
          d.raw.unshift({ ...full, parsed: true });
          d.inbox.push({ id: `fake-${Math.random().toString(36).slice(2)}`, ...full });
        }
      });
      return { connected: true, found: fresh.length };
    },
    rawLog: async () => ({ items: load().raw }),
    clearRawLog: async () => { change((d) => { d.raw = []; }); },
    setBudget: async ({ budget }) => { change((d) => { d.budget = budget; }); },
    addListener: (name, f) => { listeners.push(f); },
  };
}

export const isNative = !!window.Capacitor?.isNativePlatform?.();
export const Spend = isNative ? window.Capacitor.Plugins.Spend : fakePlugin();
