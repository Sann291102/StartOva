import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { CHART_UNAVAILABLE_TEXT, DEFAULT_HIDDEN, EVENT_KINDS, closedOnly, eventCounts, eventMarkers, type ChartEvent } from './chart';

// Unit fixtures, not market data.
const T0 = Date.parse('2026-12-18T03:45:00Z'); // 09:15 IST
const FIVE = 5 * 60_000;
const candle = (i: number): Candle => ({ timestamp: new Date(T0 + i * FIVE), open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }) as Candle;
const ev = (i: number, kind: ChartEvent['kind'], side: ChartEvent['side'] = 'bull'): ChartEvent => ({ at: new Date(T0 + i * FIVE).toISOString(), kind, side, label: 'x' });

describe('intelligence chart markers (milestone 5)', () => {
  it('drops the forming candle', () => {
    const cs = [candle(0), candle(1), candle(2)];
    expect(closedOnly(cs, T0 + 2 * FIVE + 60_000).length).toBe(2);
    expect(closedOnly(null, T0)).toEqual([]);
  });

  it('pins each event to its own candle, in time order, and leaves off events with no candle', () => {
    const cs = [candle(0), candle(1), candle(2)];
    const m = eventMarkers([ev(2, 'bos'), ev(0, 'zone_formed'), ev(9, 'sweep')], cs, new Set());
    expect(m.map((x) => [x.time, x.text])).toEqual([
      [Math.floor((T0) / 1000), 'Zone'],
      [Math.floor((T0 + 2 * FIVE) / 1000), 'BOS'],
    ]);
    expect(m[1]).toMatchObject({ position: 'belowBar', shape: 'arrowUp', colorToken: '--green' });
    const bear = eventMarkers([ev(1, 'bos', 'bear')], cs, new Set());
    expect(bear[0]).toMatchObject({ position: 'aboveBar', shape: 'arrowDown', colorToken: '--red' });
  });

  it('hides the kinds the legend switched off; gaps start hidden', () => {
    const cs = [candle(0), candle(1)];
    expect(eventMarkers([ev(0, 'fvg'), ev(1, 'sweep')], cs, DEFAULT_HIDDEN).map((x) => x.text)).toEqual(['Sweep']);
    expect(eventCounts([ev(0, 'fvg'), ev(1, 'fvg'), ev(1, 'bos')])).toMatchObject({ fvg: 2, bos: 1, sweep: 0 });
  });

  it('on-chart text and legend words carry no price or instruction', () => {
    const words = [...EVENT_KINDS.flatMap((k) => [k.name, k.short]), ...Object.values(CHART_UNAVAILABLE_TEXT)].join(' | ');
    expect(words).not.toMatch(/\d[\d,]*\.\d{2}|₹|\b(buy|sell|entry|stop|target|signal|order)\b/i);
  });
});
