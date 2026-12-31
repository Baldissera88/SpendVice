// Fingerprints of notifications: how sync knows that two phones read the same one. Each is
// "<hash of app, title and text>.<the minute it was posted, base 36>"; the text can not be got back.

const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be,
  0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa,
  0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85,
  0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
  0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f,
  0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

/** The first 8 bytes of SHA-256 as hex. The browser's own only answers later, and ingest does not wait. */
export function shortHash(text) {
  const data = new TextEncoder().encode(text);
  const words = new Uint32Array((((data.length + 8) >> 6) + 1) * 16);
  for (let i = 0; i < data.length; i++) words[i >> 2] |= data[i] << (24 - (i % 4) * 8);
  words[data.length >> 2] |= 0x80 << (24 - (data.length % 4) * 8);
  words[words.length - 1] = data.length * 8;
  const H = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rot = (x, n) => (x >>> n) | (x << (32 - n));
  for (let start = 0; start < words.length; start += 16) {
    for (let i = 0; i < 64; i++) {
      w[i] = i < 16 ? words[start + i] : (rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10)) + w[i - 7]
        + (rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 16];
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const one = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const two = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + one) >>> 0, c, b, a, (one + two) >>> 0];
    }
    [a, b, c, d, e, f, g, h].forEach((x, i) => { H[i] += x; });
  }
  return [H[0], H[1]].map((x) => x.toString(16).padStart(8, '0')).join('');
}

const tidy = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

// Month names and common short forms of the app's languages; Chinese dates have their own form.
const MONTHS = '(?:january|february|march|april|may|june|july|august|september|october|november|december'
  + '|januar|februar|marts|maj|juni|juli|oktober|januari|februari|augusti|mars|desember|mai|märz|dezember'
  + '|janvier|février|avril|juin|juillet|août|septembre|octobre|novembre|décembre'
  + '|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre'
  + '|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|okt|nov|dec|dez)(?!\\p{L})';
const DAY = '(?:0?[1-9]|[12]\\d|3[01])';
const MONTH = '(?:0?[1-9]|1[0-2])';

/** A clock time or a date, in the forms banks write them. A bare "14.32" is money, not a time. */
const WHEN = [
  '(?<![\\d.,])(?<!\\d:)(?:[01]?\\d|2[0-3]):[0-5]\\d(?!\\d)',
  '(?<![\\d.,])(?:[01]?\\d|2[0-3]) ?h ?[0-5]\\d(?!\\d)',
  '(?<!\\p{L})(?:kl\\.?|klokken|klockan) ?(?:[01]?\\d|2[0-3])[.:][0-5]\\d(?!\\d)',
  '(?<![\\d.,])(?:[01]?\\d|2[0-3])\\.[0-5]\\d ?uhr',
  '\\d{1,2} ?[点點时時] ?\\d{1,2} ?分',
  `(?<![\\d.,])${DAY}([./-])${MONTH}\\1(?:20)?\\d\\d(?![\\d])`,
  `(?<!\\d)${MONTH}/${DAY}/20\\d\\d(?!\\d)`,
  `(?<!\\d)20\\d\\d-${MONTH}-${DAY}(?!\\d)`,
  `(?<!\\p{L})(?:d\\.|den|dato|date|datum|on|am|el|le) ?${DAY}(?:/${MONTH}(?!\\d)|\\.${MONTH}\\.)`,
  `(?<![\\d.,])${DAY}(?:\\.|er|st|nd|rd|th)? ?(?:de )?${MONTHS}`,
  `(?<!\\p{L})${MONTHS}\\.? ${DAY}(?![\\d\\p{L}]|[.,]\\d)`,
  '\\d{1,2} ?月 ?\\d{1,2} ?日',
].map((source) => new RegExp(source, 'iu'));

const CUR = '(?:(?<!\\p{L})(?:kr\\.?|dkk|sek|nok|eur|usd|gbp|chf|cny|rmb)(?!\\p{L})|[€$£¥元])';
const NUM = "\\d+(?:[.,' ]\\d{3})*(?:[.,]\\d{1,2}|[.,]-)?";
const MONEY = new RegExp(`${CUR} ?-?${NUM}|${NUM} ?${CUR}|\\d+(?:[.,' ]\\d{3})*[.,]\\d\\d(?!\\d)`, 'giu');
const BALANCE = /saldo|balance|kontostand|guthaben|solde|disponib|available|remaining|til rådighed|tillgänglig|verfügbar|余额|餘額|可用/giu;

/** Whether a balance is named with its figure, beside another amount. */
function statesBalance(text) {
  const money = [...text.matchAll(MONEY)].map((m) => m.index);
  if (money.length < 2) return false;
  return [...text.matchAll(BALANCE)].some((word) => {
    const from = word.index + word[0].length;
    return money.some((at) => at >= from && at - from <= 20);
  });
}

/**
 * Whether a notification text is its own: it names a time, a date or a balance, so that the next
 * payment of the same money at the same shop reads differently. When in doubt it is not.
 */
export function tellsApart(text) {
  const plain = tidy(String(text ?? '').normalize('NFKC'));
  return WHEN.some((form) => form.test(plain)) || statesBalance(plain);
}

export const isWalletApp = (label, pkg) => /wallet|pay\b/i.test(`${label || ''} ${pkg || ''}`);

const MINUTES = { wallet: 5, other: 10, own: 24 * 60 };

/**
 * Whether two fingerprints, from two phones, are of one notification: the same words, posted close
 * enough for that kind of text. A fingerprint without a mark counts as one that could repeat.
 */
export function samePrint(a, b) {
  const [one, at, mark] = a.split('.');
  const [two, then, other] = b.split('.');
  if (one !== two) return false;
  const limit = mark === 'u' && other === 'u' ? MINUTES.own : mark === 'w' || other === 'w' ? MINUTES.wallet : MINUTES.other;
  return Math.abs(parseInt(at, 36) - parseInt(then, 36)) <= limit;
}

/**
 * What a notification said, so that the same one read on another phone is known again: a hash of
 * app, title and text, after the dot the minute it was posted, and a mark: 'u' for a text that is
 * its own (tellsApart), 'w' for another one from a wallet app. Null for an item without text.
 */
export function fingerprint(item) {
  const title = tidy(item?.title);
  const text = tidy(item?.text);
  if ((!title && !text) || !(item.postedAt > 0)) return null;
  const mark = tellsApart(`${title} | ${text}`) ? '.u' : isWalletApp(item.appLabel, item.pkg) ? '.w' : '';
  return `${shortHash(`${item.pkg}\n${title}\n${text}`)}.${Math.floor(item.postedAt / 60_000).toString(36)}${mark}`;
}

/** Notes on `target` what `from` (a notification item, or another record) was made from. */
export function addPrints(target, from) {
  const own = from?.nf ?? [fingerprint(from)].filter(Boolean);
  if (own.length) target.nf = [...new Set([...(target.nf ?? []), ...own])].sort().slice(0, 40);
  return target;
}
