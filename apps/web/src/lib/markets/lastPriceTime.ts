/**
 * When the newest of these prices was seen by the feed, as "14:32", or with the
 * day when it was not today. The feed's own time, never the clock of the browser.
 */
export function lastPriceTime(quotes: ReadonlyArray<{ ltp: number | null; updatedAt: string | null }> | null, now = new Date()): string | null {
  const newest = Math.max(...(quotes ?? []).filter((q) => q.ltp != null && q.updatedAt).map((q) => Date.parse(q.updatedAt!)).filter(Number.isFinite));
  if (!Number.isFinite(newest)) return null;
  const at = new Date(newest);
  const part = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleString('en-GB', { ...options, timeZone: 'Asia/Kolkata' });
  const day = (d: Date) => part(d, { day: 'numeric', month: 'short' });
  const time = part(at, { hour: '2-digit', minute: '2-digit' });
  return day(at) === day(now) ? time : `${time}, ${day(at)}`;
}
