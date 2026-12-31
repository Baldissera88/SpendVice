// The SpendWidget plugin on the phone (the widget and receipt notifications), and its stand-in in a plain browser.

import { isNative, isTest, fakeStore, expose } from './fake.js';
import { isoDate, daysBetween } from '../dates.js';
import { round2 } from '../money.js';

// ---------- What the phone does with the pushed data ----------
// The same rules as in SpendWidgetProvider.java, for the stand-in and the tests.

const covers = (trip, date) => date >= trip.from && date <= trip.to;

/** A new day starts at zero, and so does a new month. The formatted texts that no longer fit are dropped. */
export function rolled(data, today = isoDate()) {
  const out = structuredClone(data);
  if (out.day !== today) {
    Object.assign(out, { day: today, today: 0 });
    delete out.todayText;
    delete out.leftText;
  }
  const month = today.slice(0, 7);
  if (out.month !== month) {
    Object.assign(out, { month, monthTotal: 0 });
    delete out.monthText;
  }
  return out;
}

/** The data after the listener has recorded `item` while the web app was closed. */
export function bumped(data, item, today = isoDate()) {
  let value = 0;
  if (item.currency === data.home) value = item.amount;
  else if (item.homeCurrency === data.home) value = item.home;
  if (item.twin || item.kind === 'refund' || !(value > 0)) return data;
  const out = rolled(data, today);
  const date = isoDate(item.postedAt);
  if (date === today) {
    out.today = round2(out.today + value);
    delete out.todayText;
    delete out.leftText;
  }
  if (date.startsWith(out.month)) {
    out.monthTotal = round2(out.monthTotal + value);
    delete out.monthText;
  }
  for (const trip of out.trips.filter((x) => covers(x, date))) {
    trip.total = round2(trip.total + value);
    delete out.leftText;
  }
  return out;
}

export const activeTrip = (data) => data.trips.find((trip) => covers(trip, data.day)) ?? null;

/** What is left of today on the active trip, or null without a trip or a budget. */
export function leftToday(data) {
  const trip = activeTrip(data);
  if (!trip) return null;
  if (trip.daily > 0) return round2(trip.daily - data.today);
  if (!(trip.budget > 0)) return null;
  const days = Math.max(1, daysBetween(data.day, trip.to) + 1);
  const before = trip.total - data.today;
  return round2(round2(Math.max(0, trip.budget - before) / days) - data.today);
}

// ---------- Stand-in ----------

function fakePlugin() {
  const store = fakeStore('widget', { data: null, pushes: 0, link: null, corrections: [] });
  const listeners = { link: [], correction: [] };
  const emit = (name) => listeners[name].forEach((f) => f({}));
  expose('widget', {
    data: store.load,
    /** A tap on the receipt of a purchase. */
    tap(id) { store.change((d) => { d.link = id; }); emit('link'); },
    /** A category button on a receipt. With `quiet` the app is not told, as when it is closed. */
    choose(id, category, quiet = false) {
      store.change((d) => {
        d.corrections = d.corrections.filter((c) => c.id !== id);
        d.corrections.push({ key: `${id}:${category}:${Date.now()}`, id, category, at: Date.now() });
      });
      if (!quiet) emit('correction');
    },
  });
  return {
    push: async ({ data }) => { store.change((d) => { d.data = data; d.pushes++; }); },
    takeLink: async () => {
      const { link } = store.load();
      if (link) store.change((d) => { d.link = null; });
      return link ? { id: link } : {};
    },
    corrections: async () => ({ items: store.load().corrections }),
    ackCorrections: async ({ keys }) => {
      store.change((d) => { d.corrections = d.corrections.filter((c) => !keys.includes(c.key)); });
    },
    status: async () => ({ blocked: false, widgets: 0 }),
    addListener: (name, f) => { listeners[name]?.push(f); },
  };
}

// A computer: no widget and no receipt notifications.
const absent = () => ({
  push: async () => {},
  takeLink: async () => ({}),
  corrections: async () => ({ items: [] }),
  ackCorrections: async () => {},
  status: async () => ({ blocked: false, widgets: 0 }),
  addListener: () => {},
});

export const Widget = isNative ? window.Capacitor.Plugins.SpendWidget : isTest ? fakePlugin() : absent();
