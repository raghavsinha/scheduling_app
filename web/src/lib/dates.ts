/**
 * Calendar dates from the API are plain YYYY-MM-DD strings (a store's local day, no time zone).
 * These read and format them in UTC so the browser's own zone can't shift a day.
 */
const parse = (date: string) => new Date(`${date}T00:00:00Z`);
const fmt = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
const dayMonth = fmt({ day: 'numeric', month: 'short' });
const dayMonthYear = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
const weekdayDayMonth = fmt({ weekday: 'short', day: 'numeric', month: 'short' });

/** "5 Jan – 1 Feb", with years only when the range crosses one ("29 Dec 2026 – 4 Jan 2027"). */
export function formatRange(start: string, end: string): string {
  const f = start.slice(0, 4) === end.slice(0, 4) ? dayMonth : dayMonthYear;
  return `${f.format(parse(start))} – ${f.format(parse(end))}`;
}

/** "Mon 5 Jan". */
export const formatDay = (date: string) => weekdayDayMonth.format(parse(date)).replace(',', '');

/** Every date from start to end, inclusive. */
export function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = parse(start); d <= parse(end); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

/** The API's weekday name for a date (MONDAY…SUNDAY). */
export const weekdayOf = (date: string) =>
  (['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'] as const)[parse(date).getUTCDay()];

/** The date n days later (or earlier, for negative n). */
export function addDays(date: string, n: number): string {
  const d = parse(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Today's date in the browser's own zone, as YYYY-MM-DD. */
export function today(): string {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10);
}
