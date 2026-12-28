// Local calendar dates as 'yyyy-mm-dd' strings.

const pad = (n) => String(n).padStart(2, '0');

export function isoDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const timeOfDay = (date) => {
  const d = new Date(date);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const monthOf = (date) => isoDate(date).slice(0, 7);

/** Whole days from a to b, both 'yyyy-mm-dd'. */
export const daysBetween = (a, b) => Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000);

export const startOfDay = (iso) => new Date(`${iso}T00:00:00`).getTime();
export const endOfDay = (iso) => new Date(`${iso}T23:59:59.999`).getTime();

export function monthRange(month) {
  const [year, m] = month.split('-').map(Number);
  return { from: `${month}-01`, to: `${month}-${pad(new Date(year, m, 0).getDate())}` };
}

export const monthName = (month, opts = { month: 'long', year: 'numeric' }) =>
  new Intl.DateTimeFormat('da-DK', opts).format(new Date(`${month}-15T12:00:00`));

/** The date 'yyyy-mm-dd' a number of days before today. */
export function daysAgo(days, now = new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() - days);
  return isoDate(d);
}
