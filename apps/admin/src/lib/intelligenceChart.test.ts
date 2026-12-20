import { describe, expect, it } from 'vitest';
import type { IntelligenceChartOk, IntelligenceChartTrade } from './api';
import { DEFAULT_LAYERS, LAYERS, barAt, chartShapes, tradesOffChart, vwapSessions, type ChartLayer } from './intelligenceChart';

const only = (...l: ChartLayer[]) => new Set<ChartLayer>(l);

// Unit fixtures, hand-built. Not market data.
const M = 5 * 60_000;
const T0 = Date.parse('2026-12-18T03:45:00Z'); // 09:15 IST

function chart(over: Partial<IntelligenceChartOk> = {}): IntelligenceChartOk {
  const candles = Array.from({ length: 20 }, (_, i) => ({ t: T0 + i * M, o: 100, h: 101, l: 99, c: 100.5, v: 1000 }));
  return {
    status: 'ok',
    symbol: 'TESTSYM',
    at: '2026-12-18T05:30:00.000Z',
    paperOnly: true,
    candleMs: M,
    rulesVersion: 'structure-v1',
    lastClosedAt: candles[19].t,
    atr: 1.5,
    candles,
    vwap: candles.map((c) => ({ t: c.t, v: 100.2 })),
    zones: [{ kind: 'demand', top: 100.5, bottom: 99.5, formedAt: T0 + 2 * M, status: 'touched', brokenAt: null, touchedAt: [T0 + 9 * M], departureAtr: 1.8 }],
    gaps: [{ bullish: false, top: 102, bottom: 101.5, at: T0 + 4 * M, filledAt: T0 + 7 * M }],
    breaks: [{ side: 'bull', at: T0 + 6 * M, from: T0 + 3 * M, level: 101.25 }],
    sweeps: [{ bullish: true, pool: 99.1, at: T0 + 12 * M }],
    trades: [],
    ...over,
  };
}

function trade(over: Partial<IntelligenceChartTrade> = {}): IntelligenceChartTrade {
  return {
    intentId: 'i1', profile: 'Zone', side: 'long', status: 'FILLED', decidedAt: new Date(T0 + 10 * M).toISOString(),
    entryAt: new Date(T0 + 10 * M + 42_000).toISOString(), entryPrice: 100.1, stopPrice: 99.4, targetPrice: 101.9,
    exitAt: null, exitPrice: null, result: null, realizedPnl: null, exitReason: null, open: true, ...over,
  };
}

const sec = (ms: number) => Math.floor(ms / 1000);

describe('admin Intelligence chart geometry', () => {
  it('snaps a time to the bar that contains it, clamped to the window', () => {
    const c = chart().candles;
    expect(barAt(c, T0 + 3 * M + 61_000)).toBe(T0 + 3 * M);
    expect(barAt(c, T0 - 10 * M)).toBe(T0);
    expect(barAt(c, T0 + 99 * M)).toBe(T0 + 19 * M);
    expect(barAt([], T0)).toBeNull();
  });

  it('draws zones to the last candle while unbroken, with prices in the label', () => {
    const s = chartShapes(chart(), only('zones'));
    expect(s.boxes).toHaveLength(1);
    expect(s.boxes[0]).toMatchObject({ t1: sec(T0 + 2 * M), t2: sec(T0 + 19 * M), top: 100.5, bottom: 99.5, faded: false });
    expect(s.boxes[0].label).toContain('99.50');
    expect(s.markers.map((m) => m.text)).toEqual(['Retest']);
  });

  it('ends a filled gap at its fill and fades it', () => {
    const s = chartShapes(chart(), only('gaps'));
    expect(s.boxes[0]).toMatchObject({ t1: sec(T0 + 4 * M), t2: sec(T0 + 7 * M), faded: true });
  });

  it('draws a break from the broken swing to the breaking candle at the swing price', () => {
    const s = chartShapes(chart(), only('breaks'));
    expect(s.segments).toEqual([expect.objectContaining({ t1: sec(T0 + 3 * M), t2: sec(T0 + 6 * M), price: 101.25, label: 'BOS 101.25' })]);
  });

  it('draws an open paper trade from its entry bar to the last candle with entry, stop and target', () => {
    const s = chartShapes(chart({ trades: [trade()] }), only('trades'));
    expect(s.segments.map((x) => [x.price, x.t1, x.t2])).toEqual([
      [100.1, sec(T0 + 10 * M), sec(T0 + 19 * M)],
      [99.4, sec(T0 + 10 * M), sec(T0 + 19 * M)],
      [101.9, sec(T0 + 10 * M), sec(T0 + 19 * M)],
    ]);
    expect(s.markers.map((m) => m.text)).toEqual(['Long paper in']);
  });

  it('never draws a level the API did not send', () => {
    const s = chartShapes(chart({ trades: [trade({ stopPrice: null, targetPrice: null })] }), only('trades'));
    expect(s.segments.map((x) => x.price)).toEqual([100.1]);
  });

  it('lists a trade outside the candle window instead of drawing it', () => {
    const old = trade({ intentId: 'old', entryAt: new Date(T0 - 3 * 86_400_000).toISOString() });
    const c = chart({ trades: [old, trade()] });
    expect(chartShapes(c, only('trades')).markers).toHaveLength(1);
    expect(tradesOffChart(c).map((t) => t.intentId)).toEqual(['old']);
  });

  it('marks a closed trade\'s exit, and keeps markers in time order', () => {
    const closed = trade({ open: false, exitAt: new Date(T0 + 14 * M + 5_000).toISOString(), exitPrice: 101.9, result: 'WIN' });
    const s = chartShapes(chart({ trades: [closed] }), new Set<ChartLayer>(LAYERS));
    expect(s.markers.map((m) => m.text)).toEqual(['Retest', 'Long paper in', 'Sweep 99.10', 'Paper out win']);
    const times = s.markers.map((m) => m.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('starts with gaps hidden and the VWAP line drawn', () => {
    expect(DEFAULT_LAYERS.has('gaps')).toBe(false);
    expect(chartShapes(chart(), DEFAULT_LAYERS).vwap).toEqual([expect.any(Array)]);
    expect(chartShapes(chart(), DEFAULT_LAYERS).vwap[0]).toHaveLength(20);
    expect(chartShapes(chart(), only()).vwap).toEqual([]);
  });

  it('never joins two sessions with one VWAP line', () => {
    const day = 86_400_000;
    const runs = vwapSessions([
      { t: T0, v: 100 },
      { t: T0 + M, v: 100.5 },
      { t: T0 + day, v: 103 },
    ]);
    expect(runs.map((r) => r.length)).toEqual([2, 1]);
  });
});
