// ECB reference rates from frankfurter.dev. Only a date and the home currency code are sent.
//
// cache[home][date]          units of each currency per 1 home currency
// cache._latest[home][date]  {answered, at}: the entry is provisional. The service answered with
//                            the rates of the earlier day `answered`, asked at `at` (ms), and may
//                            have a later answer for `date` afterwards.

import { isoDate } from './dates.js';
import { hasRates } from './money.js';

export const API = 'https://api.frankfurter.dev/v1';

const HOUR = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR;
// The ECB publishes about 16:00 Central European time, never before this hour UTC.
const PUBLISHED_UTC = 14;

const midnightUtc = (date) => Date.parse(`${date}T00:00:00Z`);

/** A signal that gives up after `ms`; `done` stops the clock. WebViews before 103 lack AbortSignal.timeout. */
export function timeLimit(ms) {
  if (AbortSignal.timeout) return { signal: AbortSignal.timeout(ms), done: () => {} };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

async function fetchAnswer(date, home, fetcher, now) {
  const day = date >= isoDate(new Date(now)) ? 'latest' : date;
  const limit = timeLimit(8000);
  let data;
  try {
    const response = await fetcher(`${API}/${day}?base=${home}`, { signal: limit.signal });
    if (!response.ok) throw new Error(`rates ${response.status}`);
    data = await response.json();
  } finally {
    limit.done();
  }
  if (data?.base !== home || !data.rates || typeof data.rates !== 'object') throw new Error('rates: unexpected answer');
  return { rates: data.rates, date: /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : null };
}

export const fetchRates = async (date, home, fetcher = fetch) => (await fetchAnswer(date, home, fetcher, Date.now())).rates;

/** True when no later answer for `date` can come than the one of the day `answered`. */
function isFinal(date, answered, now) {
  if (!answered || answered >= date || now >= midnightUtc(date) + DAY_MS) return true;
  // Nothing is published on a Saturday or Sunday, so Friday's rates are the answer.
  const weekday = new Date(midnightUtc(date)).getUTCDay();
  const sinceFriday = weekday === 6 ? 1 : weekday === 0 ? 2 : 0;
  return sinceFriday > 0 && midnightUtc(date) - midnightUtc(answered) <= sinceFriday * DAY_MS;
}

/** Whether a provisional entry is worth asking for again. */
const isDue = (date, entry, now) => now >= midnightUtc(date) + DAY_MS
  || (now >= midnightUtc(date) + PUBLISHED_UTC * HOUR && now - entry.at >= HOUR);

function store(cache, home, date, answer, now) {
  const days = (cache[home] ??= {});
  days[date] = answer.rates;
  const open = cache._latest?.[home] ?? {};
  if (isFinal(date, answer.date, now)) {
    delete open[date];
  } else {
    open[date] = { answered: answer.date, at: now };
    // The answer is final for its own day, which keeps that day usable for comparisons.
    days[answer.date] = answer.rates;
    delete open[answer.date];
    ((cache._latest ??= {})[home] = open);
  }
  if (cache._latest && !Object.keys(open).length) delete cache._latest[home];
  if (cache._latest && !Object.keys(cache._latest).length) delete cache._latest;
}

/**
 * Fills `cache[home]` for the given dates, and asks again for provisional entries once a
 * later answer can exist. A weekend gets the previous banking day's rates, stored under
 * the date asked for. Failures are skipped and retried later.
 */
export async function ensureRates(cache, home, dates, fetcher = fetch, now = Date.now()) {
  let changed = false;
  if (!hasRates(home)) return changed;
  for (const date of new Set([...dates, ...Object.keys(cache._latest?.[home] ?? {})])) {
    const open = cache._latest?.[home]?.[date];
    if (cache[home]?.[date] && !(open && isDue(date, open, now))) continue;
    try {
      store(cache, home, date, await fetchAnswer(date, home, fetcher, now), now);
      changed = true;
    } catch (error) {
      console.info('No rates for', date, error.message);
      // Offline: asking for more dates would only take longer.
      if (!/^rates/.test(error.message)) break;
    }
  }
  return changed;
}
