import { REGULAR_CLOSE_MIN, REGULAR_OPEN_MIN, isHoliday, isTradingDay, istClockParts, istDateKey } from '@startova/market-data';

/**
 * A line on a chart is straight in candles, not in hours: a night or a weekend takes no
 * room on it. So an alert on a line counts the candles since the line was read, by the
 * calendar of the exchange. Pure. An evening Muhurat session is not counted.
 */

const DAY = 86_400_000;
const dayOf = (key: string) => Date.parse(`${key}T00:00:00Z`);

/** Alerts live for months and are looked at every five seconds, so a count is made once. Of this process alone, safe to lose. */
const counted = new Map<string, number>();

/** Trading days after `from`, up to and including `to`. Both are days of India, YYYY-MM-DD. */
export function sessionsBetween(from: string, to: string): number {
  const key = `${from}|${to}`;
  const known = counted.get(key);
  if (known !== undefined) return known;
  let n = 0;
  for (let t = dayOf(from) + DAY; t <= dayOf(to); t += DAY) {
    const weekday = new Date(t).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !isHoliday(new Date(t).toISOString().slice(0, 10))) n += 1;
  }
  if (counted.size >= 2_000) counted.clear();
  counted.set(key, n);
  return n;
}

/** The candle that stands at this moment. Before the opening it is still the last one of the day before. */
function candleAt(at: Date, minutes: number | null): { day: string; index: number } {
  const clock = istClockParts(at);
  let minute = clock.hour * 60 + clock.minute;
  let day = at;
  if (!isTradingDay(day) || minute < REGULAR_OPEN_MIN) {
    do day = new Date(day.getTime() - DAY); while (!isTradingDay(day));
    minute = REGULAR_CLOSE_MIN;
  }
  return { day: istDateKey(day), index: minutes === null ? 0 : Math.floor((Math.min(minute, REGULAR_CLOSE_MIN - 1) - REGULAR_OPEN_MIN) / minutes) };
}

/** How many candles of this length (null: daily ones) stand between the candle that began at `from` and now. */
export function candlesSince(from: Date, now: Date, minutes: number | null): number {
  const last = candleAt(now, minutes);
  // A daily candle carries the time 00:00, which is no time of a session.
  const first = minutes === null ? { day: istDateKey(from), index: 0 } : candleAt(from, minutes);
  const perDay = minutes === null ? 1 : Math.ceil((REGULAR_CLOSE_MIN - REGULAR_OPEN_MIN) / minutes);
  return Math.max(0, sessionsBetween(first.day, last.day) * perDay + last.index - first.index);
}
