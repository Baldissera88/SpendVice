// Subscription renewal reminders: what is due when. The screens are in views/reminders.js and the
// phone side in native/reminders.js. The phone only keeps the list it is given: what is in it, when
// it is said and in which words is decided here.

import { Reminders } from './native/reminders.js';
import { findSubscriptions } from './subscriptions.js';
import { can } from './pro.js';
import { saveState, REMINDER_DAYS } from './store.js';
import { isoDate, daysBetween, startOfDay, endOfDay } from './dates.js';
import { onBoot, onChanged } from './hooks.js';
import { t, fmtMoney, fmtDate } from './i18n/index.js';
import { hasUnsavedInput } from './ui.js';

export { Reminders };

// The time of day a reminder is planned for, local time.
export const HOUR = 10;
// A yearly charge is also announced this many days ahead.
export const YEARLY_DAYS = 14;
// A price rise is news for this long after the charge that showed it.
const PRICE_NEWS_DAYS = 7;
// What has been said is remembered longer than a yearly charge is ahead.
const REMEMBER_MS = 400 * 24 * 60 * 60 * 1000;
const MAX_ITEMS = 200;

/** HOUR o'clock local time, `days` days before the date 'yyyy-mm-dd'. */
function morning(iso, days = 0) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d - days, HOUR).getTime();
}

/** The next HOUR o'clock after `now`. */
function nextMorning(now) {
  const today = morning(isoDate(now));
  return today > now ? today : morning(isoDate(now), -1);
}

// A shop name comes from another app's notification: one line and not too long.
const clean = (name) => [...name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim()].slice(0, 60).join('');

/**
 * The list for the phone: { on, channel, items: [{ id, at, until, title, text }], keep }.
 * `items` never holds a time that has passed. `keep` names the reminders whose planned time has
 * passed but which are still worth saying: the phone keeps one it already has, in case its alarm
 * is late, and posts it then.
 */
export function reminderPlan(state, now = new Date()) {
  const moment = now.getTime();
  const on = state.reminders.on === true && can(state, 'reminders');
  const plan = { on, channel: t('reminder.channel'), items: [], keep: [] };
  if (!on) return plan;
  const today = isoDate(now);
  const days = REMINDER_DAYS.includes(state.reminders.daysBefore) ? state.reminders.daysBefore : 3;
  const off = new Set(state.reminders.off);
  const sent = state.reminders.sent;

  const add = (id, planned, until, title, text) => {
    if (Object.hasOwn(sent, id)) return;
    // Missed, but the news still holds: the next morning, never in the past.
    const at = planned > moment ? planned : nextMorning(moment);
    if (planned <= moment && until >= moment) plan.keep.push(id);
    if (at <= until) plan.items.push({ id, at, until, title, text });
  };

  for (const s of findSubscriptions(state, today)) {
    if (s.cancelled || off.has(s.key)) continue;
    const name = clean(s.name);
    const base = `${s.key.slice(0, 80)}|${s.currency}|${s.amount}`;
    if (s.next >= today) {
      const title = t('reminder.renews', { name, date: fmtDate(s.next, { day: 'numeric', month: 'short' }) });
      const text = t('reminder.renewsText', { amount: fmtMoney(s.amount, s.currency) });
      const until = endOfDay(s.next);
      // The early one is only for the time before the ordinary one.
      if (s.cadence === 'yearly' && morning(s.next, days) > moment) {
        add(`${base}|${s.next}|early`, morning(s.next, YEARLY_DAYS), until, title, text);
      }
      add(`${base}|${s.next}|soon`, morning(s.next, days), until, title, text);
    }
    if (s.increase && daysBetween(s.lastDate, today) <= PRICE_NEWS_DAYS) {
      add(`${base}|${s.lastDate}|price`, morning(s.lastDate, -1), startOfDay(s.lastDate) + (PRICE_NEWS_DAYS + 4) * 86400000,
        t('reminder.priceTitle', { name }),
        t('reminder.priceText', {
          from: fmtMoney(s.increase.from, s.currency), to: fmtMoney(s.increase.to, s.currency),
          date: fmtDate(s.lastDate, { day: 'numeric', month: 'short' }),
        }));
    }
  }
  plan.items.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  plan.items.length = Math.min(plan.items.length, MAX_ITEMS);
  return plan;
}

/** Notes in the state what the phone has posted, so that a restored backup does not say it again. */
export function noteSent(state, posted, now = Date.now()) {
  const sent = state.reminders.sent;
  let changed = false;
  for (const [id, at] of Object.entries(posted ?? {})) {
    if (Object.hasOwn(sent, id) || !Number.isFinite(at) || now - at > REMEMBER_MS) continue;
    sent[id] = at;
    changed = true;
  }
  for (const [id, at] of Object.entries(sent)) {
    if (now - new Date(at).getTime() > REMEMBER_MS) {
      delete sent[id];
      changed = true;
    }
  }
  return changed;
}

/** Whether the reminders' channel is turned off in Android, as of the last sync. */
let blocked = false;
export const channelBlocked = () => blocked;

let pushed = null;
let pushedFor = null;

onChanged.push(async (ctx) => {
  const status = await Reminders.status();
  const was = blocked;
  blocked = status.blocked === true;
  if (noteSent(ctx.state, status.sent)) await saveState(ctx.state);
  const plan = reminderPlan(ctx.state);
  const json = JSON.stringify(plan);
  // The phone is only told when something differs from what it was told last. A replaced state
  // (delete all data, a restored backup) is always sent: the phone's list may have been emptied.
  if (json !== pushed || ctx.state !== pushedFor) {
    await Reminders.schedule(plan);
    pushed = json;
    pushedFor = ctx.state;
  }
  if (was !== blocked && ctx.route() === 'subscriptions') await ctx.render();
});

/** Goes to the subscriptions after a tap on a reminder, if one is waiting. */
async function follow() {
  const { route } = await Reminders.takeLink();
  if (route === 'subscriptions' && !hasUnsavedInput()) location.hash = route;
}

onBoot.push(async () => {
  const open = () => follow().catch((error) => console.error(error));
  Reminders.addListener('link', open);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') open();
  });
  await follow();
});
