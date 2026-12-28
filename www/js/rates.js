// ECB reference rates from frankfurter.dev. The only thing sent is a date.

import { isoDate } from './dates.js';

export const API = 'https://api.frankfurter.dev/v1';

export async function fetchRates(date, fetcher = fetch) {
  const day = date >= isoDate() ? 'latest' : date;
  const response = await fetcher(`${API}/${day}?base=DKK`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`rates ${response.status}`);
  const data = await response.json();
  if (data?.base !== 'DKK' || !data.rates || typeof data.rates !== 'object') throw new Error('rates: unexpected answer');
  return data.rates;
}

/**
 * Fills the cache for the given dates. A weekend gets the previous banking day's
 * rates, stored under the date asked for. Failures are skipped and retried later.
 */
export async function ensureRates(cache, dates, fetcher = fetch) {
  let changed = false;
  for (const date of [...new Set(dates)]) {
    if (cache[date]) continue;
    try {
      cache[date] = await fetchRates(date, fetcher);
      changed = true;
    } catch (error) {
      console.info('No rates for', date, error.message);
      // Offline: asking for more dates would only take longer.
      if (!/^rates/.test(error.message)) break;
    }
  }
  return changed;
}
