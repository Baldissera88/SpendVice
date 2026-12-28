// CSV export, and handing a file to Android's share sheet or the browser.

import { categoryName } from './categories.js';
import { isoDate, timeOfDay } from './dates.js';

const HEADER = ['Dato', 'Tid', 'Butik', 'Kategori', 'Beløb', 'Valuta', 'Kurs', 'Beløb i kr', 'Kilde', 'Rejse', 'Note'];

const number = (n, digits = 2) => (Number.isFinite(n) ? n.toFixed(digits).replace('.', ',') : '');

function field(value) {
  let text = String(value ?? '');
  // Notification text must not run as a formula when the file is opened in a spreadsheet.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** `;` separated with a BOM and decimal commas, which Danish Excel opens directly. */
export function toCsv(purchases, trips = []) {
  const rows = [...purchases].sort((a, b) => a.at.localeCompare(b.at)).map((p) => {
    const date = isoDate(p.at);
    return [
      date.split('-').reverse().join('-'), timeOfDay(p.at), field(p.merchant), field(categoryName(p.category)),
      number(p.amount), p.currency,
      // Kroner paid per unit of the currency.
      Number.isFinite(p.dkk) && p.amount ? number(p.dkk / p.amount, 4) : '',
      number(p.dkk), field(p.source ? p.source.label : 'Manuel'),
      field(trips.filter((t) => date >= t.from && date <= t.to).map((t) => t.name).join(', ')), field(p.note),
    ].join(';');
  });
  return `\uFEFF${[HEADER.join(';'), ...rows].join('\r\n')}\r\n`;
}

export async function shareFile(name, data, type) {
  const cap = window.Capacitor;
  if (cap?.isNativePlatform?.()) {
    const { Filesystem, Share } = cap.Plugins;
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
