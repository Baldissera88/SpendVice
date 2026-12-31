// CSV export, and handing a file to Android's share sheet or the browser.

import { categoryName } from './categories.js';
import { isoDate, timeOfDay } from './dates.js';
import { t, decimalSeparator } from './i18n/index.js';
import { net } from './refunds.js';
import { ME, memberIds, peopleOf, tripSplits, shareMinors, fromMinor } from './split.js';

/** By purchase id: who paid, and the owner's share in the home currency (none without a rate). */
function splitColumns(state, home) {
  const out = new Map();
  if (!Object.keys(state.splits).length) return out;
  for (const trip of state.trips) {
    const members = memberIds(state, trip.id);
    const names = new Map(peopleOf(state, trip.id).map((x) => [x.id, x.name]));
    for (const { split, purchase } of tripSplits(state, trip)) {
      const shares = shareMinors(split, purchase, home, members);
      out.set(purchase.id, {
        paidBy: split.payer === ME ? t('export.me') : names.get(split.payer) ?? '',
        share: shares ? fromMinor(shares[ME] ?? 0, home) : null,
      });
    }
  }
  return out;
}

/**
 * A spreadsheet file the locale's Excel opens directly: a BOM, the locale's decimal
 * separator, and `;` between fields where the decimal separator is a comma.
 */
export function toCsv(purchases, trips, home, state) {
  const decimal = decimalSeparator() === ',' ? ',' : '.';
  const separator = decimal === ',' ? ';' : ',';
  const number = (n, digits = 2) => (Number.isFinite(n) ? n.toFixed(digits).replace('.', decimal) : '');
  const field = (value) => {
    let text = String(value ?? '');
    // Notification text must not run as a formula when the file is opened in a spreadsheet.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = [t('export.date'), t('export.time'), t('export.shop'), t('export.category'), t('export.amount'),
    t('export.currency'), t('export.rate'), t('export.homeAmount', { currency: home }), t('export.source'),
    t('export.trip'), t('export.note')];
  // Who paid and the owner's share, last and only where something is split: a sheet made to read
  // the columns before them keeps working.
  const splits = state ? splitColumns(state, home) : new Map();
  const split = purchases.some((p) => splits.has(p.id));
  if (split) header.push(t('export.paidBy'), t('export.myShare', { currency: home }));
  const rows = [...purchases].sort((a, b) => a.at.localeCompare(b.at)).map((p) => {
    const date = isoDate(p.at);
    return [
      date, timeOfDay(p.at), field(p.merchant), field(categoryName(p.category)), number(p.amount), p.currency,
      // Home currency paid per unit of the currency.
      Number.isFinite(p.home) && p.amount ? number(p.home / p.amount, 4) : '',
      number(net(p)), field(p.source ? p.source.label : t('export.manual')),
      field(trips.filter((x) => date >= x.from && date <= x.to).map((x) => x.name).join(', ')), field(p.note),
      ...(split ? [field(splits.get(p.id)?.paidBy), number(splits.get(p.id)?.share)] : []),
    ].join(separator);
  });
  return `\uFEFF${[header.map(field).join(separator), ...rows].join('\r\n')}\r\n`;
}

/** Removes the exported files that are still in the app's cache. */
export async function clearExports() {
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.()) return;
  const { Filesystem } = cap.Plugins;
  const { files } = await Filesystem.readdir({ path: '', directory: 'CACHE' });
  for (const file of files) {
    if (file.type === 'file' && file.name.startsWith('spendvice-')) {
      await Filesystem.deleteFile({ path: file.name, directory: 'CACHE' });
    }
  }
}

export async function shareFile(name, data, type) {
  const cap = window.Capacitor;
  if (cap?.isNativePlatform?.()) {
    const { Filesystem, Share } = cap.Plugins;
    // Only the latest export stays in the cache.
    await clearExports().catch((error) => console.error(error));
    const result = await Filesystem.writeFile({ path: name, data, directory: 'CACHE', encoding: 'utf8' });
    try {
      await Share.share({ title: name, url: result.uri });
    } catch (error) {
      if (!/cancel/i.test(error?.message || '')) throw error;
    }
    return name;
  }
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return name;
}
