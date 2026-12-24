import type { Candle } from '@startova/types';

/** TEST DATA: bars that go straight from one price to the next. A corner is a clean turning point. */
export function barsThrough(corners: ReadonlyArray<readonly [bar: number, price: number]>, options: { minutes?: number; start?: Date; volume?: number } = {}): Candle[] {
  const { minutes = 15, start = new Date('2026-12-21T03:45:00Z'), volume = 1000 } = options;
  const out: Candle[] = [];
  const last = corners.at(-1)![0];
  const at = (bar: number) => {
    const k = Math.max(1, corners.findIndex(([b]) => b >= bar));
    const [b0, p0] = corners[k - 1]!, [b1, p1] = corners[k]!;
    return p0 + ((p1 - p0) * (bar - b0)) / (b1 - b0);
  };
  for (let i = 0; i <= last; i++) {
    const open = i === 0 ? at(0) : out[i - 1]!.close, close = at(i);
    out.push({ timestamp: new Date(start.getTime() + i * minutes * 60_000), open, close, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, volume });
  }
  return out;
}

/** The same bars turned upside down: every top becomes a bottom. */
export const mirrored = (bars: readonly Candle[], around = 200): Candle[] => bars.map((c) => ({ ...c, open: around - c.open, close: around - c.close, high: around - c.low, low: around - c.high }));
