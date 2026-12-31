// The cash wallet: withdrawals and top-ups put money in, purchases paid with cash take it out.
// Pure logic; the screens are in views/cash.js. A withdrawal is never a purchase.
//
// The balance of a currency is the sum of its entries (state.cash.entries, signed) minus the
// purchases paid with cash, plus refunds the user has entered by hand on those (handed back over
// the counter). Sums are made in minor units (cents, øre), so that they come out exactly.

import { convert, estimateRatesFor, latestRates, rateLookup, ratesFor, toHome, round2 } from './money.js';
import { categorize } from './categories.js';
import { isoDate, daysBetween, daysAgo, endOfDay } from './dates.js';
import { localCurrency } from './travel.js';
import { settle } from './refunds.js';
import { addPrints } from './prints.js';
import { t } from './i18n/index.js';

// Two apps telling about one withdrawal, and one app telling about it again.
const EQUAL_MS = 3 * 60 * 60 * 1000;
const CHARGED_MS = 10 * 60 * 1000;
const REPEAT_MS = 2 * 60 * 1000;
const TOLERANCE = 0.06;
// How long after a trip the app still asks about the cash that is left.
export const LEFTOVER_DAYS = 30;
// Money is often taken out on the way, just before a trip starts.
const BEFORE_TRIP_DAYS = 2;
// A bank books a withdrawal on the day or up to this many days later.
const BOOKED_DAYS = 4;
// Money from a lot covers a purchase dated shortly before it: booked late, or typed in first.
const COVER_DAYS = 7;
// Statement rows older than this are not put in the wallet unless the user ticks them.
export const OLD_ROW_DAYS = 30;
const DAY_MS = 86_400_000;

const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const cents = (n) => Math.round(n * 100);
const same = (a, b) => Math.abs(a - b) < 0.005;
const isCurrency = (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v);

export const tripOn = (state, at) => {
  const date = isoDate(at);
  return state.trips.find((x) => date >= x.from && date <= x.to) ?? null;
};

// ---------- Values in the home currency ----------

/** Sets `home` of one entry from the bank's word or the rate of its day. True when it changed. */
function value(state, entry) {
  const { home, feePct } = state.settings;
  const set = (amount, homeSource) => {
    if (entry.home === amount && entry.homeSource === homeSource) return false;
    Object.assign(entry, { home: amount, homeSource });
    return true;
  };
  if (entry.homeSource === 'manual' && entry.home !== null) return false;
  if (entry.currency === home) return set(entry.amount, 'same');
  if (entry.homeSource === 'bank' && entry.home !== null) return false;
  // The card's currency fee belongs to money taken out by card, not to notes added by hand.
  const byCard = entry.source === 'atm' || entry.source === 'import';
  const estimate = toHome(entry.amount, entry.currency, home, estimateRatesFor(state)[isoDate(entry.at)], byCard ? feePct : 0);
  return estimate === null ? false : set(estimate, 'rate');
}

/** Fills in the home amount of cash entries from the cached rates. Returns how many changed. */
export function convertCash(state) {
  return state.cash.entries.filter((entry) => value(state, entry)).length;
}

/** The dates ('yyyy-mm-dd') whose rates the cash entries still need. */
export function cashRateDates(state) {
  return [...new Set(state.cash.entries
    .filter((e) => e.home === null && e.currency !== state.settings.home)
    .map((e) => isoDate(e.at)))];
}

function newEntry(state, fields) {
  const entry = { home: null, tripId: tripOn(state, fields.at)?.id ?? null, note: '', ...fields };
  if (entry.home === null) value(state, entry);
  state.cash.entries.push(entry);
  return entry;
}

// ---------- Withdrawals ----------

const FEE_NAME = /(?<!\p{L})(?:fees?|surcharge|frais)(?!\p{L})|gebyr|avgift|gebühr|entgelt|comisi[oó]n|手续费/iu;

/**
 * Whether a purchase is a bank's own notice about an ATM fee: a fee by name or with no shop at all.
 * A shop that happens to take the same amount is not one.
 */
export const isFeeNotice = (p) => !p.merchant.trim() || FEE_NAME.test(p.merchant);

/** A bank's separate "ATM fee" notification that is this fee already. */
const feeAlready = (state, fee, currency, at) => state.purchases.find((p) => p.source && p.kind !== 'refund'
  && !p.id.startsWith('fee-') && p.currency === currency && same(p.amount, fee) && isFeeNotice(p)
  && Math.abs(Date.parse(p.at) - Date.parse(at)) <= CHARGED_MS
  && !state.cash.entries.some((e) => e.feeId === p.id));

/** The machine's fee is money spent, though not in cash: a purchase of its own. */
function recordFee(state, entry, fee, item) {
  const told = feeAlready(state, round2(fee), entry.currency, entry.at);
  if (told) {
    Object.assign(told, { category: 'fees', catManual: true });
    Object.assign(entry, { fee: told.amount, feeId: told.id });
    return;
  }
  const source = item.pkg && item.source !== 'import' ? { pkg: String(item.pkg), label: String(item.appLabel || item.pkg) } : null;
  const p = {
    id: `fee-${entry.id}`, at: entry.at, amount: round2(fee), currency: entry.currency, home: null, rate: null, rateDate: null,
    homeSource: 'rate', merchant: t('cash.feeName'), category: 'fees', catManual: true, source, pkgs: source ? [source.pkg] : [],
    note: entry.place ?? '', mergedFrom: [`${entry.id}:fee`], pending: true,
  };
  // The bank's own rate for the withdrawal also says what the fee cost.
  if (entry.homeSource === 'bank' && entry.home > 0 && entry.amount > 0) {
    const home = round2((p.amount * entry.home) / entry.amount);
    Object.assign(p, { home, rate: p.amount / home, rateDate: isoDate(p.at), homeSource: 'bank', pending: false });
  } else convert(p, state, isoDate(p.at));
  if (!state.purchases.some((x) => x.id === p.id)) state.purchases.push(p);
  Object.assign(entry, { fee: p.amount, feeId: p.id });
}

/** Calendar days from the day of `from` to the day of `to` (both times in ms). */
const dayGap = (from, to) => daysBetween(isoDate(from), isoDate(to));
const booked = (gap) => gap >= -1 && gap <= BOOKED_DAYS;
const fromPhone = (e) => e.source === 'atm';

/**
 * Whether a bank statement row is the withdrawal of entry `e`: null, or {score, included} where
 * a lower score fits better and `included` says that the row holds the fee too. `charged` is the
 * row's amount in the home currency, or 0.
 */
function statementFit(state, e, item, charged) {
  const { home, feePct } = state.settings;
  const fee = e.fee > 0 ? e.fee : 0;
  if (e.currency === item.currency) {
    if (same(e.amount, item.amount)) return { score: 0, included: false };
    if (fee && same(e.amount + fee, item.amount)) return { score: 1, included: true };
    return null;
  }
  if (!(charged > 0)) return null;
  // The notification gave only what left the account; the statement also names the notes.
  if (e.currency === home) {
    if (same(e.amount, charged)) return { score: 0, included: false };
    return fee && same(e.amount + fee, charged) ? { score: 1, included: true } : null;
  }
  // Notes of another currency, and a row in the home currency only.
  if (item.currency !== home) return null;
  const feeHome = fee ? state.purchases.find((p) => p.id === e.feeId)?.home ?? null : null;
  if (e.homeSource === 'bank' && e.home > 0) {
    if (same(e.home, charged)) return { score: 0, included: false };
    return feeHome !== null && same(e.home + feeHome, charged) ? { score: 1, included: true } : null;
  }
  const cache = estimateRatesFor(state);
  const rates = { ...latestRates(cache, '9999-12-31'), ...latestRates(cache, isoDate(e.at)) };
  const off = (amount) => {
    const estimate = toHome(amount, e.currency, home, rates, feePct);
    return estimate > 0 ? Math.abs(charged - estimate) / estimate : Infinity;
  };
  const without = off(e.amount);
  const withFee = fee ? off(e.amount + fee) : Infinity;
  const best = Math.min(without, withFee);
  return best <= TOLERANCE ? { score: 2 + best, included: withFee < without } : null;
}

const statementRow = (id) => String(id).startsWith('stmt-');

/** The entry from the phone that a statement row tells about again, or null: {entry, included}. */
function phoneTwin(state, item, at, charged) {
  let best = null;
  for (const e of state.cash.entries) {
    if (!(e.amount > 0) || !fromPhone(e) || e.mergedFrom?.some(statementRow) || !booked(dayGap(e.at, at))) continue;
    const fit = statementFit(state, e, item, charged);
    // Among equals the oldest: rows are taken oldest first, so that each finds its own.
    if (fit && (!best || Math.floor(fit.score) < Math.floor(best.score)
      || (Math.floor(fit.score) === Math.floor(best.score) && e.at < best.entry.at))) best = { entry: e, ...fit };
  }
  return best;
}

/** The entry that is this notification's withdrawal already: told by another app, again, or by a statement. */
function findTwin(state, item, at, charged) {
  const { home, feePct } = state.settings;
  return state.cash.entries.find((e) => {
    if (!(e.amount > 0)) return false;
    // Imported first and told by the phone afterwards.
    if (e.source === 'import') {
      return e.mergedFrom?.every(statementRow) === true && booked(dayGap(at, e.at))
        && statementFit(state, e, item, charged) !== null;
    }
    if (!fromPhone(e)) return false;
    const gap = Math.abs(Date.parse(e.at) - at);
    const equal = (e.currency === item.currency && same(e.amount, item.amount))
      || (item.currency === home && e.homeSource === 'bank' && same(e.home, item.amount))
      || (charged > 0 && e.currency === home && same(e.amount, charged));
    if (e.pkg === item.pkg) return gap <= REPEAT_MS && e.currency === item.currency && same(e.amount, item.amount);
    if (equal) return gap <= EQUAL_MS;
    // One app says what left the account, the other what came out of the machine.
    if (gap > CHARGED_MS || (e.currency === home) === (item.currency === home) || e.homeSource === 'bank') return false;
    const [own, foreign] = e.currency === home ? [e, item] : [item, e];
    const estimate = toHome(foreign.amount, foreign.currency, home, latestRates(estimateRatesFor(state), isoDate(at)), feePct);
    return estimate !== null && Math.abs(own.amount - estimate) <= estimate * TOLERANCE;
  });
}

/** The bank's statement has the last word on what the notes cost. */
function bookedCost(state, entry, item, amount, charged, included) {
  const { home } = state.settings;
  if (entry.currency === home && item.currency !== home) {
    const cost = charged || entry.amount;
    const notes = included && entry.fee ? round2(amount - entry.fee) : amount;
    // The machine's own currency is what is in the wallet; the home amount is what it cost.
    Object.assign(entry, {
      amount: notes, currency: item.currency, home: included && entry.fee ? round2((cost * notes) / amount) : cost, homeSource: 'bank',
    });
    return;
  }
  if (entry.currency === home || !(charged > 0) || entry.homeSource === 'manual') return;
  const fee = state.purchases.find((p) => p.id === entry.feeId);
  let cost = charged;
  if (included && entry.fee) {
    cost = item.currency === home && entry.homeSource === 'bank' && fee?.home > 0 ? round2(charged - fee.home)
      : round2((charged * entry.amount) / (entry.amount + entry.fee));
    if (fee) {
      const paid = round2(charged - cost);
      Object.assign(fee, { home: paid, rate: paid > 0 ? fee.amount / paid : null, rateDate: isoDate(fee.at), homeSource: 'bank', pending: false });
    }
  }
  Object.assign(entry, { home: cost, homeSource: 'bank' });
}

/**
 * Takes a recognised withdrawal from the inbox (item.kind === 'cash') into state.cash.entries.
 * Synchronous, does not save, and idempotent per item.id: an item comes again if saving failed.
 */
export function applyCash(state, item) {
  if (!item?.id || !(item.amount > 0) || !isCurrency(item.currency)) return { entry: null };
  const { entries } = state.cash;
  const seen = entries.find((e) => e.id === item.id || e.mergedFrom?.includes(item.id));
  if (seen) return { entry: seen };
  const posted = new Date(item.postedAt);
  const at = Number.isNaN(posted.getTime()) ? new Date().toISOString() : posted.toISOString();
  const { home } = state.settings;
  const amount = round2(item.amount);
  const charged = item.home > 0 && (item.homeCurrency ?? home) === home ? round2(item.home) : 0;
  const fee = item.fee > 0 && Number.isFinite(item.fee) ? round2(item.fee) : 0;

  const statement = item.source === 'import';
  const found = statement ? phoneTwin(state, item, Date.parse(at), charged) : null;
  const twin = statement ? found?.entry : findTwin(state, item, Date.parse(at), charged);
  if (twin) {
    twin.mergedFrom = [...(twin.mergedFrom ?? []), item.id];
    if (!statement) addPrints(twin, item);
    if (statement) bookedCost(state, twin, item, amount, charged, found.included);
    else {
      // The phone's notification is the moment the notes came out.
      if (twin.source === 'import') Object.assign(twin, { source: 'atm', at, ...(item.pkg ? { pkg: String(item.pkg) } : {}) });
      if (twin.currency === home && item.currency !== home) {
        // The machine's own currency is what is in the wallet; the home amount is what it cost.
        Object.assign(twin, { amount, currency: item.currency, home: charged || twin.amount, homeSource: 'bank' });
      } else if (twin.currency !== home && (item.currency === home || charged > 0) && !['bank', 'manual'].includes(twin.homeSource)) {
        Object.assign(twin, { home: charged || amount, homeSource: 'bank' });
      }
      if (!twin.place && item.place) twin.place = String(item.place);
      if (fee && !twin.fee && item.currency === twin.currency) recordFee(state, twin, fee, item);
    }
    priceCash(state);
    return { entry: twin };
  }

  const bank = charged > 0 && item.currency !== home;
  const entry = newEntry(state, {
    id: String(item.id), at, amount, currency: item.currency,
    source: statement ? 'import' : 'atm',
    ...(bank ? { home: charged, homeSource: 'bank' } : {}),
    ...(item.place ? { place: String(item.place) } : {}),
    ...(item.pkg ? { pkg: String(item.pkg) } : {}),
    mergedFrom: [String(item.id)],
  });
  if (!statement) addPrints(entry, item);
  if (fee) recordFee(state, entry, fee, item);
  priceCash(state);
  return { entry };
}

// ---------- Bank statements ----------

const NOT_A_ROW = /cash ?back|cash & carry|deposit|indbetal|indsat|insättning|innskudd|einzahlung|dépôt|ingreso en|存款|refund|reversal|refunder|tilbageført|tilbagebetal|overførsel|transfer|(?<!\p{L})limit(?!\p{L})/iu;
// Refused, undone or given back: no notes came out.
const FAILED = /not completed|could not|unsuccessful|declined|failed|returned|reversed|nicht möglich|fehlgeschlagen|abgelehnt|no completad|rechazad|refusé|échoué|afvist|mislykke|nekad|misslyck|avvist|未成功|失败|拒绝|退款|退回|冲正|撤销/iu;
// Talk about withdrawals rather than one.
const OFFER = /(?<!\p{L})(?:free|fee-free|your next|next (?:cash |atm )|save on|you can|can withdraw|available|allowance|reminder|gratis|kostenlos|gratuit|abroad costs|try|prøv|nu kan|neu)(?!\p{L})|免费|i kass(?:en|an)|an der kasse|at checkout/iu;
const ROW_FEE = /(?<!\p{L})(?:fees?|surcharge)(?!\p{L})|gebyr|avgift|gebühr|entgelt|(?<!\p{L})frais(?!\p{L})|comisi[oó]n|手续费/iu;
const WITH_FEE = /(?:incl|inkl)/iu;
// Cash handed out along with a purchase: the purchase is what counts.
const CASH_BACK = /(?<!\p{L})(?:with|includ(?:es|ing)|incl\.?|inkl\.?|inklusive?|of which|plus|varav|herav|heraf|med|mit|davon|avec|dont|con|incluye|含)\s*(?:(?:a|an|en|et|ett|ein|eine|un|una|une)\s+)?(?:cash(?!\p{L})|cash (?:withdrawal|withdrawn)|kontant|bargeld|retrait|retirada|retiro|efectivo|取现|取款)/iu;
// A purchase, unless the place of it is a cash machine.
const PURCHASE_WORD = /(?<!\p{L})(?:card (?:payment|purchase)|you (?:paid|spent)|paid|spent|payment|purchase|køb|kortkøb|köp|kortköp|kjøp|varekjøp|kartenzahlung|kartenkauf|zahlung|paiement|achat|compra|pago)(?!\p{L})|消费|支付|付款/iu;
const ROW_STRONG = /(?<!\p{L})(?:cash withdrawal|atm (?:cash )?withdrawal|atm cash|cash at atm|cash withdrawn|withdrawal (?:at|from) (?:an )?atm|kontant(?: ?hævning|uttag|uttak)|hævet kontante?r?|hævning (?:i|fra) (?:en )?(?:hæve|penge|kontant)?automat(?:en)?|hævet i (?:hæve|penge|kontant)?automat(?:en)?|dankort-?hævning|bargeld ?(?:abhebung|auszahlung|bezug)|geldautomat(?:en)? ?(?:abhebung|verfügung|auszahlung)|retrait (?:dab|gab|distributeur|au distributeur|d['’]esp[eè]ces|esp[eè]ces)|(?:retirada|retiro|reintegro|disposici[oó]n)(?: de| en)? (?:efectivo|cajero))(?!\p{L})|取现|取款(?!码)/iu;
// A statement often names only the machine. The same word in a shop's name does not count.
const MACHINE = 'atm|cash machine|bankomat(?:en)?|hæveautomat(?:en)?|pengeautomat(?:en)?|kontantautomat|uttagsautomat(?:en)?|minibank(?:en)?|geldautomat(?:en)?|bankautomat(?:en)?|cajero(?: autom[aá]tico)?';
const MACHINE_FIRST = new RegExp(`^(?:\\d{1,2}[./-]\\d{1,2}(?:[./-]\\d{2,4})? )?(?:${MACHINE})(?!\\p{L})`, 'iu');
// What may follow the machine: nothing, a number, or words that say where it stands.
const WHERE = /^[^\p{L}]*$|\d|(?<!\p{L})(?:bank|banken|sparekasse|sparkasse|station|stationen|lufthavn|airport|flughafen|flygplats|hbf|bahnhof|gare|aéroport|aeropuerto|centr\p{L}*|sentrum|town|city|mall|main|high|street|road|square|avenue|rue|calle|plaza|plads|platz|gade|vej|gata|gatan|veien)(?!\p{L})|\p{L}(?:banken|bank|gade|vej|gatan|gata|straße|strasse|platz|plads)(?!\p{L})|torv|torg/iu;
const SHOP_WORD = /(?<!\p{L})(?:pizza|pizzeria|pizzaria|caf[eé]|kaffe|coffee|bar|pub|bistro|bistrot|brasserie|restaurant|restaurante|restaurang|ristorante|grill|burger|kebab|sushi|bakery|bageri|bäckerei|konditorei|boulangerie|panadería|shop|store|butik|boutique|tienda|market|marked|markt|supermarked|supermarket|deli|diner|fashion|records|studio|clothing|kiosk|hotel)(?!\p{L})|咖啡|餐|饭店|酒店|超市|面包|[便利商书分门]店|\d\s*号店/iu;
const AT_MACHINE = /(?<!\p{L})(?:at|hos|bei|i|på|en) (?:an? |en |ett |et |einem |un )?(?:atm|bankomat|minibank|hæveautomat|pengeautomat|geldautomat)(?:en)?(?= ?$|[.,;·|]| [-–]| ?\d| (?:\p{L}+ )?(?:bank|banken|sparekasse|sparkasse)(?!\p{L}))/iu;
// A first cell that is the bank or the card, not a shop's name.
const NOT_A_NAME = /bank|sparekasse|sparkasse|dankort|visa|mastercard|hævning|^[^\p{L}]*$/iu;

/** Whether a bank statement row is a cash withdrawal rather than a purchase. */
export function looksLikeWithdrawal(text) {
  const all = String(text ?? '').slice(0, 500).replace(/\s+/g, ' ').trim();
  if (!all || NOT_A_ROW.test(all) || FAILED.test(all) || OFFER.test(all) || CASH_BACK.test(all)
    || (ROW_FEE.test(all) && !WITH_FEE.test(all))) return false;
  // The row's cells are joined with " · " (import.js).
  const parts = all.split(' · ');
  if (parts.some((part) => AT_MACHINE.test(part) && !SHOP_WORD.test(part))) return true;
  if (PURCHASE_WORD.test(all)) return false;
  const first = parts[0];
  // "Netto · Kontanthævning 200": a shop, and cash given along with what was bought there.
  if (parts.length > 1 && !NOT_A_NAME.test(first) && !ROW_STRONG.test(first) && !MACHINE_FIRST.test(first)
    && parts.slice(1).some((part) => ROW_STRONG.test(part) && /\d/.test(part))) return false;
  return parts.some((part) => {
    if (SHOP_WORD.test(part)) return false;
    if (ROW_STRONG.test(part)) return true;
    const machine = MACHINE_FIRST.exec(part);
    return !!machine && WHERE.test(part.slice(machine[0].length));
  });
}

/** What a statement row would be given to applyCash. */
function statementItem(state, row) {
  const { home } = state.settings;
  const money = row.orig ?? row;
  return {
    id: row.id, source: 'import', pkg: 'statement', postedAt: Date.parse(`${row.bought}T12:00:00`),
    amount: money.amount, currency: money.currency,
    ...(row.currency === home ? { home: row.amount, homeCurrency: home } : {}),
  };
}

const oldestFirst = (a, b) => a.bought.localeCompare(b.bought) || a.id.localeCompare(b.id);

/**
 * The ids of the rows that are withdrawals the wallet has already, from a notification.
 * Nothing is changed.
 */
export function knownStatementRows(state, rows) {
  const copy = { ...state, cash: structuredClone(state.cash), purchases: structuredClone(state.purchases) };
  const known = new Set();
  for (const row of [...rows].sort(oldestFirst)) {
    const before = copy.cash.entries.length;
    const { entry } = applyCash(copy, statementItem(state, row));
    if (entry && copy.cash.entries.length === before) known.add(row.id);
  }
  return known;
}

/** Whether a row is so old that it is left out of the wallet unless ticked. */
export const oldRow = (row, now = Date.now()) => daysBetween(row.bought, isoDate(now)) > OLD_ROW_DAYS;

/**
 * For import.js: the money-out lines of a plan that are withdrawals go into the wallet. Lines the
 * user ticked as purchases, or left out, are not taken. Returns the ids of the new entries;
 * `matched` is filled with what was changed on entries that were there, for undo.
 */
export function takeStatementWithdrawals(state, plan, matched = []) {
  const made = [];
  const rows = plan.items
    .filter(({ row, action, include }) => action === 'skip' && include !== false && !row.problem && row.out
      && (row.withdrawal ?? looksLikeWithdrawal(row.text)))
    .map((item) => item.row).sort(oldestFirst);
  for (const row of rows) {
    const before = new Map(state.cash.entries.map((e) => [e.id, {
      amount: e.amount, currency: e.currency, home: e.home, ...(e.homeSource ? { homeSource: e.homeSource } : {}),
    }]));
    // A line that was noted before changes nothing, and undoing this import must not take it off.
    const noted = state.cash.entries.some((e) => e.mergedFrom?.includes(row.id));
    const { entry } = applyCash(state, statementItem(state, row));
    if (!entry) continue;
    if (!before.has(entry.id)) made.push(entry.id);
    else if (!noted && entry.mergedFrom.at(-1) === row.id) matched.push({ id: entry.id, row: row.id, before: before.get(entry.id) });
  }
  return made;
}

/** For import.js: takes back what takeStatementWithdrawals added and changed. */
export function undoStatementWithdrawals(state, ids, matched = []) {
  const gone = new Set(Array.isArray(ids) ? ids : []);
  state.cash.entries = state.cash.entries.filter((e) => {
    if (!gone.has(e.id)) return true;
    // The phone has told of it since: it stays, without the statement's line.
    const others = (e.mergedFrom ?? []).filter((id) => !statementRow(id));
    if (!others.length) return false;
    e.mergedFrom = others;
    return true;
  });
  for (const change of Array.isArray(matched) ? matched : []) {
    const entry = state.cash.entries.find((e) => e.id === change?.id);
    if (!entry || !change.before) continue;
    entry.mergedFrom = (entry.mergedFrom ?? []).filter((id) => id !== change.row);
    // A cost the user has typed since stays.
    if (entry.homeSource === 'manual') continue;
    const { amount, currency, home, homeSource } = change.before;
    Object.assign(entry, { amount, currency, home });
    if (homeSource) entry.homeSource = homeSource;
    else delete entry.homeSource;
  }
  priceCash(state);
}

// ---------- The wallet ----------

/** What "Count my cash" wrote down: one estimate for money gone over some time. */
export const isUntracked = (p) => p.id.startsWith('untracked-');

/** Under a shop's name: not the app's own entries, and not a bank's fee. */
export const isShop = (p) => !isUntracked(p) && !p.id.startsWith('fee-') && !(p.category === 'fees' && isFeeNotice(p));

export const cashPurchases = (state) => state.purchases.filter((p) => p.paidWith === 'cash' && p.kind !== 'refund');

/** What was handed back in cash for a cash purchase, in its currency. */
const handedBack = (p) => (p.refunds ?? []).filter((r) => r.source === 'manual')
  .reduce((sum, r) => sum + (r.of > 0 ? r.of : r.currency === p.currency ? r.amount : 0), 0);

/** Map of currency → balance, for every currency the wallet has seen. */
export function balances(state) {
  const sums = new Map();
  const add = (currency, amount) => sums.set(currency, (sums.get(currency) ?? 0) + cents(amount));
  for (const e of state.cash.entries) add(e.currency, e.amount);
  for (const p of cashPurchases(state)) add(p.currency, Math.min(p.amount, handedBack(p)) - p.amount);
  return new Map([...sums].map(([currency, sum]) => [currency, sum / 100]));
}

export const balance = (state, currency) => balances(state).get(currency) ?? 0;

export const hasCash = (state) => state.cash.entries.length > 0 || cashPurchases(state).length > 0;

// ---------- What cash costs ----------

/**
 * Goes through one currency in the order things happened: money in forms lots with their cost,
 * and what leaves the wallet takes from the oldest lot first. A lot's cost is shared out by
 * running totals, so that using it up gives exactly what it cost, however it is divided.
 * Returns {used, lots}: `used` maps each cash purchase to {cost (cents), units (cents) without a lot}.
 */
function walk(state, currency) {
  const events = [
    ...state.cash.entries.filter((e) => e.currency === currency && cents(e.amount)).map((entry) => ({
      at: Date.parse(entry.at), id: entry.id, units: cents(entry.amount), entry,
    })),
    ...cashPurchases(state).filter((p) => p.currency === currency).map((purchase) => {
      const gross = cents(purchase.amount);
      return { at: Date.parse(purchase.at), id: purchase.id, units: -Math.max(0, gross - cents(handedBack(purchase))), purchase };
    }),
  ].sort((a, b) => a.at - b.at || Math.sign(b.units) - Math.sign(a.units) || a.id.localeCompare(b.id));

  const lots = [];
  const owing = [];
  const used = new Map();
  let lastRate = null;
  let first = 0;
  const take = (lot, units, into) => {
    const share = (n) => Math.round(lot.cost * (n / lot.units));
    const cost = share(lot.taken + units) - share(lot.taken);
    lot.taken += units;
    if (into) into.cost += cost;
  };
  for (const event of events) {
    if (event.units > 0) {
      const { entry } = event;
      // Money found when counting has no price of its own: it is worth what the money before it was.
      const counted = entry.source === 'count' && entry.homeSource === 'rate' && lastRate !== null;
      const cost = counted ? Math.round(event.units * lastRate) : entry.home > 0 ? cents(entry.home) : null;
      if (cost === null) continue;
      const lot = { units: event.units, cost, taken: 0, at: event.at, estimate: entry.homeSource === 'rate' };
      lastRate = cost / event.units;
      lots.push(lot);
      for (const debt of owing) {
        const units = Math.min(debt.units, lot.units - lot.taken);
        if (units > 0 && event.at - debt.at <= COVER_DAYS * DAY_MS) {
          take(lot, units, debt.into);
          debt.units -= units;
          debt.into.units -= units;
        }
      }
      continue;
    }
    let units = -event.units;
    // What was only taken out of the wallet is not spending, but it is gone all the same.
    const into = event.purchase ? { cost: 0, units: 0 } : null;
    if (into) used.set(event.purchase, into);
    while (units > 0 && first < lots.length) {
      const lot = lots[first];
      const part = Math.min(units, lot.units - lot.taken);
      if (part > 0) take(lot, part, into);
      units -= part;
      if (lot.taken >= lot.units) first++;
    }
    if (into && units > 0) {
      into.units += units;
      owing.push({ at: event.at, units, into });
    }
  }
  return { used, lots, lastRate };
}

/**
 * Values the cash purchases in other currencies at what the notes used for them cost, or for money
 * the app never saw come in at the day's rate without a card fee. An amount typed by the user
 * stays. Returns how many purchases changed.
 */
export function priceCash(state) {
  const { home } = state.settings;
  let changed = 0;
  // No longer paid in cash: back to the ordinary way of converting.
  for (const p of state.purchases) {
    if (p.homeSource !== 'cash' || (p.paidWith === 'cash' && p.currency !== home && p.kind !== 'refund')) continue;
    p.homeSource = 'rate';
    settle(convert(p, state, isoDate(p.at)));
    changed++;
  }
  const currencies = new Set(cashPurchases(state).map((p) => p.currency).filter((c) => c !== home));
  for (const currency of currencies) {
    const { used, lastRate } = walk(state, currency);
    const perHomeOn = rateLookup(estimateRatesFor(state), currency);
    for (const [p, { cost, units }] of used) {
      if (p.homeSource === 'manual') continue;
      const date = isoDate(p.at);
      const perHome = perHomeOn(date);
      const fallback = perHome > 0 ? 1 / perHome : lastRate;
      const gross = cents(p.amount);
      const net = Math.max(0, gross - cents(handedBack(p)));
      const paidFor = net || gross;
      const unknown = net ? units : gross;
      // The part of the purchase that stays, then scaled up to the whole of it.
      const value = unknown && fallback === null ? null
        : Math.round((((net ? cost : 0) + unknown * (fallback ?? 0)) * gross) / paidFor) / 100;
      const next = {
        home: value, rate: value > 0 ? p.amount / value : null, rateDate: date, homeSource: 'cash', pending: value === null,
      };
      if (Object.keys(next).every((key) => p[key] === next[key])) continue;
      settle(Object.assign(p, next));
      changed++;
    }
  }
  return changed;
}

/**
 * What one unit of `currency` in the wallet is worth at home: what the notes still there cost,
 * or else what the latest money put in cost, or else the newest reference rate. {rate, estimate} or null.
 */
export function cashRate(state, currency, today = isoDate()) {
  if (currency === state.settings.home) return { rate: 1, estimate: false };
  const left = walk(state, currency).lots.filter((lot) => lot.taken < lot.units);
  if (left.length) {
    const share = (lot) => lot.cost - Math.round(lot.cost * (lot.taken / lot.units));
    return {
      rate: left.reduce((s, lot) => s + share(lot), 0) / left.reduce((s, lot) => s + lot.units - lot.taken, 0),
      estimate: left.some((lot) => lot.estimate),
    };
  }
  const priced = state.cash.entries.filter((e) => e.currency === currency && e.amount > 0 && e.home > 0 && e.source !== 'count')
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3);
  if (priced.length) {
    const amount = priced.reduce((s, e) => s + e.amount, 0);
    return { rate: priced.reduce((s, e) => s + e.home, 0) / amount, estimate: priced.some((e) => e.homeSource === 'rate') };
  }
  const found = latestRates(ratesFor(state), today)[currency];
  return found > 0 ? { rate: 1 / found, estimate: true } : null;
}

/** The currencies to choose from, the likeliest first: the trip's, then those in the wallet, then home. */
export function walletCurrencies(state, today = isoDate()) {
  const trip = state.trips.find((x) => today >= x.from && today <= x.to);
  const held = [...balances(state)].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).filter(([, n]) => n !== 0).map(([c]) => c);
  return [...new Set([...(trip ? [tripCurrency(state, trip)] : []), ...held, state.settings.home])];
}

// ---------- Trips ----------

/** The currency cash is counted in on this trip. */
export function tripCurrency(state, trip) {
  const chosen = localCurrency(state, trip);
  if (chosen) return chosen;
  const { home } = state.settings;
  if (trip.currency === home) return home;
  const taken = [...state.cash.entries].reverse().find((e) => e.tripId === trip.id && e.currency !== home);
  return taken?.currency ?? home;
}

/** The money that came into the wallet for this trip, and what it cost. */
export function tripCash(state, trip) {
  const currency = tripCurrency(state, trip);
  const early = daysAgo(BEFORE_TRIP_DAYS, new Date(`${trip.from}T12:00:00`));
  const taken = state.cash.entries.filter((e) => e.currency === currency && e.amount > 0 && e.source !== 'count'
    && (e.tripId === trip.id || (isoDate(e.at) >= early && isoDate(e.at) <= trip.to)));
  const priced = taken.filter((e) => e.home > 0);
  const total = (list, of) => list.reduce((s, e) => s + cents(of(e)), 0) / 100;
  const amount = total(priced, (e) => e.amount);
  const cost = total(priced, (e) => e.home);
  const fees = total(priced, (e) => (e.fee ? (e.fee * e.home) / e.amount : 0));
  return {
    currency,
    left: balance(state, currency),
    withdrawn: total(taken, (e) => e.amount),
    priced: amount,
    cost, fees,
    // Home per unit, the fees included.
    rate: amount > 0 ? (cost + fees) / amount : null,
    estimate: priced.some((e) => e.homeSource === 'rate'),
    unpriced: taken.length - priced.length,
    active: taken.length > 0 || cashPurchases(state).some((p) => p.currency === currency
      && isoDate(p.at) >= trip.from && isoDate(p.at) <= trip.to),
  };
}

export const keptCash = (state, trip, currency) => state.cash.entries
  .some((e) => e.source === 'kept' && e.tripId === trip.id && e.currency === currency);

/** What is left to decide after a trip: {currency, left}, or null. */
export function leftover(state, trip, today = isoDate()) {
  if (!(trip.to < today) || daysBetween(trip.to, today) > LEFTOVER_DAYS) return null;
  const found = tripCash(state, trip);
  if (found.currency === state.settings.home || !(found.left > 0) || !found.active || keptCash(state, trip, found.currency)) return null;
  // The same money on a later trip is that trip's business.
  if (state.trips.some((x) => x.to > trip.to && x.from <= today && tripCurrency(state, x) === found.currency)) return null;
  return { currency: found.currency, left: found.left };
}

// ---------- What the user does ----------

/**
 * Money added or taken out by hand; `amount` is negative when it left the wallet without being
 * spent. `paid` is what it cost in the home currency, if the user says.
 */
export function addMoney(state, { amount, currency, paid = null, note = '', at = new Date().toISOString() }) {
  const own = paid > 0 && currency !== state.settings.home && amount > 0;
  const entry = newEntry(state, {
    id: newId('cash'), at, amount: round2(amount), currency, source: 'manual', note: note.trim(),
    ...(own ? { home: round2(paid), homeSource: 'manual' } : {}),
  });
  priceCash(state);
  return entry;
}

/** A purchase made in cash, for money that is gone without having been written down. */
function untracked(state, amount, currency, at, counted) {
  const p = {
    id: newId('untracked'), at, amount, currency, home: null, rate: null, rateDate: null, homeSource: 'rate',
    merchant: t('cash.untrackedName'), category: 'other', catManual: true, source: null, pkgs: [],
    note: t('cash.untrackedNote'), mergedFrom: [], pending: true, paidWith: 'cash',
    ...(counted === undefined ? {} : { counted }),
  };
  state.purchases.push(settle(convert(p, state, isoDate(at))));
  priceCash(state);
  return p;
}

/**
 * "Count my cash". The difference to the recorded balance is written down: as one estimated
 * purchase ('spending', only when money is missing) or as a correction that is not spending.
 * Returns {difference, purchase?, entry?}; nothing is changed when the count matches.
 */
export function countCash(state, currency, counted, mode, at = new Date().toISOString()) {
  const difference = (cents(counted) - cents(balance(state, currency))) / 100;
  if (!difference) return { difference: 0 };
  if (difference < 0 && mode === 'spending') return { difference, purchase: untracked(state, -difference, currency, at, counted) };
  const entry = newEntry(state, { id: newId('cash'), at, amount: difference, currency, source: 'count', counted });
  priceCash(state);
  return { difference, entry };
}

/**
 * A count says what was in the wallet, so what it wrote down as the difference is worked out again
 * from everything dated before it: after a sync another phone's entries may be among that. Nothing
 * left of a difference takes it away. Changes the state it is given.
 */
export function settleCounts(state) {
  const counts = (x) => x.counted !== undefined;
  const events = [
    ...state.cash.entries.map((entry) => ({ x: entry, units: cents(entry.amount), count: counts(entry), entry })),
    ...cashPurchases(state).map((p) => ({ x: p, units: cents(Math.min(p.amount, handedBack(p)) - p.amount), count: counts(p) })),
  ];
  if (!events.some((e) => e.count)) return;
  events.sort((a, b) => a.x.currency.localeCompare(b.x.currency) || Date.parse(a.x.at) - Date.parse(b.x.at)
    || a.count - b.count || a.x.id.localeCompare(b.x.id));
  const gone = new Set();
  const found = [];
  let currency = null;
  let sum = 0;
  for (const { x, units, count, entry } of events) {
    if (x.currency !== currency) [currency, sum] = [x.currency, 0];
    if (!count) {
      sum += units;
      continue;
    }
    const difference = cents(x.counted) - sum;
    sum = cents(x.counted);
    if (difference === units) continue;
    if (!difference || (!entry && difference > 0)) {
      gone.add(x);
      // More in the wallet than was written down: not spending, but a correction.
      if (difference) {
        found.push({
          id: `cnt-${x.id}`, at: x.at, amount: difference / 100, currency, home: null, tripId: null, source: 'count', note: '', counted: x.counted,
        });
      }
      continue;
    }
    x.amount = (entry ? difference : -difference) / 100;
    x.home = null;
    if (entry) delete x.homeSource;
    else Object.assign(x, { rate: null, homeSource: 'rate', pending: true });
  }
  state.cash.entries = [...state.cash.entries.filter((e) => !gone.has(e)), ...found];
  state.purchases = state.purchases.filter((p) => !gone.has(p));
}

/**
 * Whether counting this much as spending looks wrong: more is missing than was put in the wallet in
 * the last 30 days, as after old withdrawals have been taken in.
 */
export function implausibleEstimate(state, currency, missing, today = isoDate()) {
  const recent = state.cash.entries
    .filter((e) => e.currency === currency && e.amount > 0 && e.source !== 'count' && daysBetween(isoDate(e.at), today) <= OLD_ROW_DAYS)
    .reduce((sum, e) => sum + cents(e.amount), 0);
  return cents(missing) > recent;
}

/**
 * "This was a shop, not a withdrawal": the entry, with its fee, becomes a card purchase.
 * Returns the purchase, or null for an entry that is not a withdrawal.
 */
export function entryToPurchase(state, id) {
  const entry = state.cash.entries.find((e) => e.id === id);
  if (!entry || !(entry.amount > 0) || (entry.source !== 'atm' && entry.source !== 'import')) return null;
  const fee = state.purchases.find((p) => p.id === entry.feeId);
  const amount = round2(entry.amount + (fee ? fee.amount : 0));
  const stated = ['bank', 'manual'].includes(entry.homeSource) && entry.home > 0 && entry.currency !== state.settings.home;
  const merchant = entry.place ?? '';
  const source = entry.pkg ? { pkg: entry.pkg, label: entry.pkg } : null;
  const p = {
    id: `was-${entry.id}`, at: entry.at, amount, currency: entry.currency, home: null, rate: null, rateDate: null,
    homeSource: 'rate', merchant, category: categorize(merchant, source, state.merchantCategory), catManual: false,
    source, pkgs: source ? [source.pkg] : [], note: '', mergedFrom: [...(entry.mergedFrom ?? [entry.id])], pending: true,
  };
  if (stated) {
    const home = round2(entry.home + (fee?.home ?? 0));
    Object.assign(p, { home, rate: amount / home, rateDate: isoDate(p.at), homeSource: entry.homeSource, pending: false });
  } else convert(p, state, isoDate(p.at));
  removeEntry(state, id);
  state.purchases.push(p);
  return p;
}

/** After a trip: the money stays in the wallet and the app stops asking. */
export function keepCash(state, trip, currency, at = new Date().toISOString()) {
  if (keptCash(state, trip, currency)) return null;
  return newEntry(state, { id: newId('cash'), at, amount: 0, currency, source: 'kept', tripId: trip.id });
}

/** After a trip: what is left was spent along the way. One estimated purchase on the trip's last day. */
export function spendRest(state, trip, currency, now = Date.now()) {
  const left = balance(state, currency);
  if (!(left > 0)) return null;
  return untracked(state, left, currency, new Date(Math.min(endOfDay(trip.to), now)).toISOString());
}

/** Removes an entry, and with a withdrawal the fee it brought. */
export function removeEntry(state, id) {
  const entry = state.cash.entries.find((e) => e.id === id);
  if (!entry) return false;
  state.cash.entries = state.cash.entries.filter((e) => e !== entry);
  if (entry.feeId) state.purchases = state.purchases.filter((p) => p.id !== entry.feeId);
  priceCash(state);
  return true;
}

/** Entries and cash purchases together, newest first: [{at, entry} | {at, purchase}]. */
export const history = (state) => [
  ...state.cash.entries.map((entry) => ({ at: entry.at, entry })),
  ...cashPurchases(state).map((purchase) => ({ at: purchase.at, purchase })),
].sort((a, b) => b.at.localeCompare(a.at));
