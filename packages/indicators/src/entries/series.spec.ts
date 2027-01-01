import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { isRefusal } from '../contract';
import { atrIndicator, emaIndicator, macdIndicator, rsiIndicator, vwapIndicator } from './series';

function bars(count: number, volume = 100): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const close = 100 + Math.sin(i / 3) * 4 + i * 0.05;
    return { timestamp: new Date(Date.UTC(2026, 0, 1) + i * 15 * 60_000), open: close, high: close + 1, low: close - 1, close, volume };
  });
}

describe('series indicators', () => {
  it('refuse when there are too few bars, and otherwise emit points on real bars', () => {
    expect(isRefusal(emaIndicator.run(bars(5)))).toBe(true);
    expect(isRefusal(rsiIndicator.run(bars(5)))).toBe(true);
    expect(isRefusal(macdIndicator.run(bars(10)))).toBe(true);
    expect(isRefusal(atrIndicator.run(bars(5)))).toBe(true);
    expect(isRefusal(vwapIndicator.run(bars(5, 0)))).toBe(true);

    for (const run of [emaIndicator.run(bars(40)), rsiIndicator.run(bars(40)), macdIndicator.run(bars(40)), atrIndicator.run(bars(40)), vwapIndicator.run(bars(40))]) {
      expect(isRefusal(run)).toBe(false);
      if (isRefusal(run)) continue;
      const series = run.measurements[0];
      expect(series?.kind).toBe('series');
      if (series?.kind !== 'series') continue;
      expect(series.points.length).toBeGreaterThan(0);
      expect(series.points.every((p) => p.bar >= 0 && p.bar < 40 && Number.isFinite(p.value))).toBe(true);
    }
  });
});
