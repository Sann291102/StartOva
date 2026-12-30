/**
 * How old the bar behind a signal may be when an order is placed, counted from its open.
 *
 * A 15-minute bar is finished after 15 minutes and is the newest finished one for 15 more.
 * One minute is left for the pass itself. The age of the feed says nothing about this: on
 * 24 December 2026 at 09:15 the ticks were fresh, the newest finished bar was the last one
 * of the day before, and a plan made on it was carried out the next morning.
 */
export const MAX_SIGNAL_AGE_MS = 31 * 60_000;

export function signalAge(signalBarAt: Date | null | undefined, now: Date): { ok: boolean; detail: string } {
  if (!signalBarAt) return { ok: false, detail: 'The bar this plan was made on is not known.' };
  const minutes = Math.round((now.getTime() - signalBarAt.getTime()) / 60_000);
  const ok = minutes >= 0 && now.getTime() - signalBarAt.getTime() <= MAX_SIGNAL_AGE_MS;
  return { ok, detail: `The plan was made on a bar that opened ${minutes} minutes ago, ${MAX_SIGNAL_AGE_MS / 60_000} at most are allowed.` };
}
