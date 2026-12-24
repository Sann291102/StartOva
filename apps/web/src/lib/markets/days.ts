/** Days as `YYYY-MM-DD`, without a clock or a time zone in between. */
const at = (day: string) => new Date(`${day}T00:00:00Z`);
const text = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(day: string, n: number): string {
  const d = at(day);
  d.setUTCDate(d.getUTCDate() + n);
  return text(d);
}
export const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(at(v).getTime()) && text(at(v)) === v;
export const monday = (day: string) => addDays(day, -((at(day).getUTCDay() + 6) % 7));

/** The next or last day, week or month. A month keeps its first day, so 31 January never skips February. */
export function move(day: string, by: 'day' | 'week' | 'month', n: number): string {
  if (by !== 'month') return addDays(day, by === 'week' ? 7 * n : n);
  const d = at(`${day.slice(0, 7)}-01`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return text(d);
}

/** Weeks from Monday that the view covers. Companies also meet on Saturdays and Sundays. */
export function weeks(day: string, by: 'day' | 'week' | 'month'): string[][] {
  if (by === 'day') return [[day]];
  const week = (from: string) => [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(from, n));
  if (by === 'week') return [week(monday(day))];
  const month = day.slice(0, 7);
  const all: string[][] = [];
  for (let from = monday(`${month}-01`); from.slice(0, 7) <= month; from = addDays(from, 7)) {
    const days = week(from);
    if (days.some((d) => d.startsWith(month))) all.push(days);
  }
  return all;
}

/** "24-Dec-2026", as the exchange writes it. */
export function exchangeDay(date: string | null): string | null {
  const [, d, m, y] = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(date ?? '') ?? [];
  const month = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf((m ?? '?').toLowerCase());
  return month >= 0 && month % 3 === 0 ? `${y}-${String(month / 3 + 1).padStart(2, '0')}-${d!.padStart(2, '0')}` : null;
}
