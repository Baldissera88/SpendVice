// Local calendar dates as 'yyyy-mm-dd' strings.

import { fmtDate, forgetFormats } from './i18n/index.js';

const pad = (n) => String(n).padStart(2, '0');

// What the app takes as a date from a file: anything else is damage or mischief.
export const FIRST_YEAR = 2000;
export const LAST_YEAR = 2100;
export const MAX_TRIP_DAYS = 732;

/** Whether 'yyyy-mm-dd' is a day of the calendar in the years the app works with. */
export function realDate(value) {
  const m = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return y >= FIRST_YEAR && y <= LAST_YEAR && month >= 1 && month <= 12 && day >= 1
    && day <= new Date(Date.UTC(y, month, 0)).getUTCDate();
}

/** A date-time text moved into those years, or null when it is no date at all. */
export function clampTime(value) {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  const low = Date.UTC(FIRST_YEAR, 0, 2);
  const high = Date.UTC(LAST_YEAR, 11, 30);
  return ms >= low && ms <= high ? value : new Date(Math.min(high, Math.max(low, ms))).toISOString();
}

const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Every screen asks for the day of every purchase, several times over. Reading the text of a time is
// the slow part, so the answer is kept by that text. It holds for one time zone: see forgetDates.
const days = new Map();
const MAX_DAYS = 200_000;

/** To be called when the phone's time zone has changed. */
export function forgetDates() {
  days.clear();
  noons.clear();
  times.clear();
  forgetFormats();
}

const noons = new Map();

/** Noon of 'yyyy-mm-dd' in ms, local time, kept as above. */
function noon(day) {
  let ms = noons.get(day);
  if (ms === undefined) {
    ms = new Date(`${day}T12:00:00`).getTime();
    if (noons.size >= MAX_DAYS) noons.clear();
    noons.set(day, ms);
  }
  return ms;
}

export function isoDate(date = new Date()) {
  if (date instanceof Date) return localDay(date);
  if (typeof date !== 'string') return localDay(new Date(date));
  let day = days.get(date);
  if (day === undefined) {
    day = localDay(new Date(date));
    if (days.size >= MAX_DAYS) days.clear();
    days.set(date, day);
  }
  return day;
}

const times = new Map();

/** `Date.parse`, remembered, for loops over every purchase. */
export function timeOf(at) {
  let ms = times.get(at);
  if (ms === undefined) {
    ms = Date.parse(at);
    if (times.size >= MAX_DAYS) times.clear();
    times.set(at, ms);
  }
  return ms;
}

export const timeOfDay = (date) => {
  const d = new Date(date);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const monthOf = (date) => isoDate(date).slice(0, 7);

/** Whole days from a to b, both 'yyyy-mm-dd'. */
export const daysBetween = (a, b) => Math.round((noon(b) - noon(a)) / 86400000);

export const startOfDay = (iso) => new Date(`${iso}T00:00:00`).getTime();
export const endOfDay = (iso) => new Date(`${iso}T23:59:59.999`).getTime();

export function monthRange(month) {
  const [year, m] = month.split('-').map(Number);
  return { from: `${month}-01`, to: `${month}-${pad(new Date(year, m, 0).getDate())}` };
}

export const monthName = (month, opts = { month: 'long', year: 'numeric' }) => fmtDate(`${month}-15`, opts);

/** The date 'yyyy-mm-dd' a number of days before today. */
export function daysAgo(days, now = new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() - days);
  return isoDate(d);
}
