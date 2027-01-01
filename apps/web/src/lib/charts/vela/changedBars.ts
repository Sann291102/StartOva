import type { OHLCV } from '@luxalgo/vela';

const same = (a: OHLCV, b: OHLCV) => a.close === b.close && a.high === b.high && a.low === b.low && a.open === b.open && a.volume === b.volume;

/**
 * What a chart that shows `shown` has to be told so that it shows `next`: the candles that
 * changed or are new, the oldest first. Null when that is not enough and it has to load
 * them all: older candles came, one in between is missing or extra, or it is another history.
 *
 * The chart library reloads only for another stock or candle time. Asked for the same ones
 * again it does nothing, so a chart that is not told stands still.
 */
export function changedBars(shown: readonly OHLCV[], next: readonly OHLCV[]): OHLCV[] | null {
  if (!shown.length && !next.length) return [];
  if (!shown.length || !next.length || next[0]!.time < shown[0]!.time) return null;
  let at = 0;
  // The source sends a fixed number of days; the oldest ones may stay on the chart.
  while (at < shown.length && shown[at]!.time < next[0]!.time) at += 1;
  if (at === shown.length) return null;
  const out: OHLCV[] = [];
  for (const bar of next) {
    const old = shown[at];
    if (!old) out.push(bar);
    else if (old.time !== bar.time) return null;
    else if (!same(old, bar)) out.push(bar);
    at += 1;
  }
  return at < shown.length ? null : out;
}
