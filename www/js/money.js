// Currency conversion and formatting. Rates are units of a currency per 1 DKK.

export const CURRENCIES = ['DKK', 'SEK', 'NOK', 'EUR', 'USD', 'GBP', 'THB', 'CHF', 'PLN', 'CZK', 'HUF', 'ISK', 'JPY', 'CAD', 'AUD',
  'TRY', 'AED', 'BGN', 'RON', 'CNY', 'HKD', 'SGD', 'NZD', 'ZAR', 'MXN', 'BRL', 'INR', 'IDR', 'MYR', 'PHP', 'KRW', 'VND', 'ILS', 'EGP', 'MAD'];

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** The kroner value, including the card's currency fee, or null without a usable rate. */
export function toDkk(amount, currency, ratesPerDkk, feePct = 0) {
  if (!Number.isFinite(amount)) return null;
  if (currency === 'DKK') return round2(amount);
  const rate = ratesPerDkk?.[currency];
  if (!(rate > 0)) return null;
  return round2((amount / rate) * (1 + (Number(feePct) || 0) / 100));
}

/** The cached rate for a date, falling back to the nearest earlier date: {rate, date} or null. */
export function rateFor(cache, date, currency) {
  const dates = Object.keys(cache || {}).filter((d) => d <= date && cache[d]?.[currency] > 0).sort();
  const hit = dates.at(-1);
  return hit ? { rate: cache[hit][currency], date: hit } : null;
}

/** The newest known rate of every currency on or before `date`. */
export function latestRates(cache, date) {
  const out = {};
  for (const d of Object.keys(cache || {}).filter((x) => x <= date).sort()) Object.assign(out, cache[d]);
  return out;
}

/**
 * Sets the kroner amount of a purchase from the rate of its own day. Amounts from the
 * bank or typed by hand are left alone. Without a rate the purchase stays pending.
 */
export function convert(purchase, cache, date, feePct = 0) {
  const p = purchase;
  if (p.currency === 'DKK' && p.dkkSource !== 'manual') {
    Object.assign(p, { dkk: round2(p.amount), rate: 1, rateDate: date, dkkSource: 'same', pending: false });
  } else if (p.dkkSource === 'manual' || p.dkkSource === 'bank') {
    p.pending = false;
  } else {
    const rates = cache?.[date];
    const dkk = toDkk(p.amount, p.currency, rates, feePct);
    Object.assign(p, {
      dkk, rate: dkk === null ? null : rates[p.currency], rateDate: date, dkkSource: 'rate', pending: dkk === null,
    });
  }
  return p;
}

const format = new Intl.NumberFormat('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const decimal = (n) => format.format(n);
export const kr = (n) => (Number.isFinite(n) ? `${format.format(n)} kr.` : '– kr.');
export const money = (amount, currency) => (currency === 'DKK' ? kr(amount) : `${format.format(amount)} ${currency}`);
