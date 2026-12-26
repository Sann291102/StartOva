import { mergeCandles, type FootprintCandleBar, type FootprintSeriesBar } from '../footprint/rows';
import { istDay, slotOf, type StageBar } from './model';

/** The small chart that opens beside a stock of the stage: its candles, in one length. Pure. */
export type PeekMinutes = 5 | 15;

/** 5-minute candles put together. A length that is not over yet has only its finished part. */
export function joinBars(bars: readonly StageBar[], minutes: PeekMinutes): FootprintCandleBar[] {
  const size = minutes * 60_000;
  const out: FootprintCandleBar[] = [];
  for (const b of bars) {
    const time = Math.floor(b.t / size) * size;
    const last = out[out.length - 1];
    if (last?.time !== time) { out.push({ time, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }); continue; }
    last.high = Math.max(last.high, b.h);
    last.low = Math.min(last.low, b.l);
    last.close = b.c;
    last.volume = (last.volume ?? 0) + b.v;
  }
  return out;
}

/**
 * The candles of the newest session there is, with what was sold and bought where it was
 * recorded. Nothing is made up: a candle without a recording has no rows.
 */
export function peekBars(bars: readonly StageBar[], recorded: readonly FootprintSeriesBar[], minutes: PeekMinutes): FootprintSeriesBar[] {
  const days = [bars[bars.length - 1]?.t, recorded[recorded.length - 1]?.time].flatMap((t) => (t === undefined ? [] : [istDay(t)])).sort();
  const day = days[days.length - 1];
  const of = (t: number) => istDay(t) === day && slotOf(t) !== null;
  return mergeCandles(joinBars(bars.filter((b) => of(b.t)), minutes), recorded.filter((b) => of(b.time)));
}

/** The place of a candle in the session, in its own length. */
export const peekSlot = (time: number, minutes: PeekMinutes): number => Math.floor((slotOf(time) ?? 0) / (minutes / 5));
