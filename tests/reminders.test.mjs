process.env.TZ = 'Europe/Copenhagen';

import test from 'node:test';
import assert from 'node:assert/strict';

const { reminderPlan, noteSent, HOUR, YEARLY_DAYS } = await import('../www/js/reminders.js');
const { findSubscriptions, ignoreShop } = await import('../www/js/subscriptions.js');
const { defaultState } = await import('../www/js/store.js');
const { setLocale } = await import('../www/js/i18n/index.js');

setLocale('en', ['en-GB']);

let serial = 0;
const buy = (date, merchant, amount, extra = {}) => ({
  id: `p${++serial}`, at: new Date(`${date}T12:00:00`).toISOString(), amount, currency: 'DKK', home: amount,
  homeSource: 'same', merchant, category: 'other', catManual: false, source: null, pkgs: [], note: '', mergedFrom: [],
  pending: false, rate: 1, rateDate: date, ...extra,
});
const state = (...purchases) => {
  const s = defaultState();
  // Switched on, as after the offer on the Subscriptions page.
  s.reminders.on = true;
  s.settings.home = 'DKK';
  s.purchases = purchases.flat();
  return s;
};
const series = (merchant, amount, dates) => dates.map((d) => buy(d, merchant, amount));
const stream = () => state(series('Sample Stream Abonnement', 79, ['2026-04-02', '2026-05-02', '2026-06-02']));
const yearlyState = () => state(series('Sample Cloud Abonnement', 500, ['2024-07-20', '2025-07-20']));
const at = (text) => new Date(text);
const local = (ms) => {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const times = (plan) => plan.items.map((i) => `${i.id.split('|').at(-1)} ${local(i.at)}`);

test('one reminder, three days before at ten, with name and price', () => {
  const plan = reminderPlan(stream(), at('2026-06-10T12:00:00'));
  assert.equal(plan.on, true);
  assert.deepEqual(times(plan), [`soon 2026-06-29 ${HOUR}:00`]);
  assert.equal(plan.items[0].title, 'Sample Stream Abonnement renews on 2 Jul');
  assert.match(plan.items[0].text, /79\.00/);
  assert.equal(local(plan.items[0].until), '2026-07-02 23:59');
  assert.deepEqual(plan.keep, []);
});

test('1 and 7 days, and the id stays the same whatever the choice', () => {
  const s = stream();
  const ids = new Set();
  for (const [days, date] of [[1, '2026-07-01'], [7, '2026-06-25']]) {
    s.reminders.daysBefore = days;
    const plan = reminderPlan(s, at('2026-06-10T12:00:00'));
    assert.deepEqual(times(plan), [`soon ${date} 10:00`]);
    ids.add(plan.items[0].id);
  }
  assert.equal(ids.size, 1);
});

test('never in the past: a missed time moves to the next morning and is named in keep', () => {
  const s = stream();
  for (const [now, expected] of [['2026-06-30T08:00:00', '2026-06-30 10:00'], ['2026-06-30T10:00:00', '2026-07-01 10:00'],
    ['2026-07-02T09:00:00', '2026-07-02 10:00']]) {
    const plan = reminderPlan(s, at(now));
    assert.deepEqual(times(plan), [`soon ${expected}`], now);
    assert.equal(plan.keep.length, 1);
    assert.ok(plan.items[0].at > at(now).getTime());
  }
  // On the day itself after ten there is no later morning, but a late alarm may still say it.
  const late = reminderPlan(s, at('2026-07-02T11:00:00'));
  assert.deepEqual(late.items, []);
  assert.equal(late.keep.length, 1);
  // Overdue: nothing at all.
  const overdue = reminderPlan(s, at('2026-07-05T11:00:00'));
  assert.deepEqual([overdue.items, overdue.keep], [[], []]);
});

test('month ends and the leap day', () => {
  const ends = state(series('Sample Box Abonnement', 49, ['2025-11-30', '2025-12-31', '2026-01-31']));
  // The next charge is the last day of February; three days before is the 25th.
  assert.deepEqual(times(reminderPlan(ends, at('2026-02-01T12:00:00'))), ['soon 2026-02-25 10:00']);
  const leap = state(series('Sample Box Abonnement', 49, ['2027-12-31', '2028-01-31']));
  assert.deepEqual(times(reminderPlan(leap, at('2028-02-01T12:00:00'))), ['soon 2028-02-26 10:00']);
  const yearly = state(series('Sample Cloud Abonnement', 500, ['2027-02-28', '2028-02-29']));
  const [s] = findSubscriptions(yearly, '2028-03-10');
  assert.equal(s.cadence, 'yearly');
  assert.equal(times(reminderPlan(yearly, at('2028-03-10T12:00:00'))).length, 2);
});

test('a yearly one is announced 14 days before too', () => {
  const s = yearlyState();
  assert.equal(YEARLY_DAYS, 14);
  assert.deepEqual(times(reminderPlan(s, at('2026-06-01T12:00:00'))), ['early 2026-07-06 10:00', 'soon 2026-07-17 10:00']);
  // Inside the 14 days the early one comes the next morning.
  assert.deepEqual(times(reminderPlan(s, at('2026-07-10T12:00:00'))), ['early 2026-07-11 10:00', 'soon 2026-07-17 10:00']);
  // Once the ordinary time has passed there is only the ordinary one.
  assert.deepEqual(times(reminderPlan(s, at('2026-07-18T08:00:00'))), ['soon 2026-07-18 10:00']);
});

test('a price rise is told once, the day after the charge, for a week', () => {
  const s = state(series('Sample Stream Abonnement', 79, ['2026-04-02', '2026-05-02']), series('Sample Stream Abonnement', 89, ['2026-06-02']));
  const plan = reminderPlan(s, at('2026-06-02T14:00:00'));
  assert.deepEqual(times(plan), ['price 2026-06-03 10:00', 'soon 2026-06-29 10:00']);
  assert.equal(plan.items[0].title, 'Sample Stream Abonnement costs more now');
  assert.match(plan.items[0].text, /79\.00.*89\.00.*2 Jun/);
  assert.deepEqual(times(reminderPlan(s, at('2026-06-09T12:00:00'))), ['price 2026-06-10 10:00', 'soon 2026-06-29 10:00']);
  assert.deepEqual(times(reminderPlan(s, at('2026-06-10T12:00:00'))), ['soon 2026-06-29 10:00']);
});

test('off per subscription, the switch, ignored, cancelled and without Pro', () => {
  const now = at('2026-06-10T12:00:00');
  const s = stream();
  const [sub] = findSubscriptions(s, '2026-06-10');
  s.reminders.off = [sub.key];
  assert.deepEqual(reminderPlan(s, now).items, []);
  s.reminders.off = [];
  s.reminders.on = false;
  assert.deepEqual([reminderPlan(s, now).on, reminderPlan(s, now).items, reminderPlan(s, now).keep], [false, [], []]);
  s.reminders.on = true;
  s.settings.pro = false;
  assert.deepEqual([reminderPlan(s, now).on, reminderPlan(s, now).items], [false, []]);
  s.settings.pro = true;
  assert.equal(reminderPlan(s, at('2026-09-01T12:00:00')).items.length, 0, 'probably cancelled');
  ignoreShop(s, sub.key);
  assert.deepEqual(reminderPlan(s, now).items, []);
});

test('what has been sent is not planned again, and is noted and forgotten', () => {
  const s = stream();
  const now = at('2026-06-29T12:00:00');
  const [item] = reminderPlan(s, at('2026-06-10T12:00:00')).items;
  assert.equal(noteSent(s, { [item.id]: now.getTime() }, now.getTime()), true);
  assert.equal(noteSent(s, { [item.id]: now.getTime() }, now.getTime()), false);
  const plan = reminderPlan(s, now);
  assert.deepEqual([plan.items, plan.keep], [[], []]);
  assert.equal(noteSent(s, {}, now.getTime() + 401 * 86400000), true);
  assert.deepEqual(s.reminders.sent, {});
});

test('ten o’clock local time on both sides of a clock change', () => {
  // Summer time begins on 29 March 2026 and ends on 25 October 2026 in Copenhagen.
  const spring = state(series('Sample Box Abonnement', 49, ['2026-02-01', '2026-03-01']));
  const s = reminderPlan(spring, at('2026-03-10T12:00:00')).items[0];
  assert.equal(local(s.at), '2026-03-29 10:00');
  assert.equal(new Date(s.at).toISOString(), '2026-03-29T08:00:00.000Z');
  const autumn = state(series('Sample Box Abonnement', 49, ['2026-08-28', '2026-09-28']));
  const a = reminderPlan(autumn, at('2026-10-01T12:00:00')).items[0];
  assert.equal(new Date(a.at).toISOString(), '2026-10-25T09:00:00.000Z');
  // A missed one across the night of the change still lands at ten.
  const missed = reminderPlan(spring, at('2026-03-29T23:00:00')).items[0];
  assert.equal(local(missed.at), '2026-03-30 10:00');
});

test('Danish texts, and names are made harmless', () => {
  setLocale('da', ['da-DK']);
  const s = state(series('Sample\n\u202eStream Abonnement', 79, ['2026-05-02', '2026-06-02']));
  const [item] = reminderPlan(s, at('2026-06-10T12:00:00')).items;
  assert.equal(item.title, 'Sample Stream Abonnement fornyes 2. jul.');
  assert.match(item.text, /79,00\skr\./);
  assert.ok(item.id.length <= 160);
  setLocale('en', ['en-GB']);
});
