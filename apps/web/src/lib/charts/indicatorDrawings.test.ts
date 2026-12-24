import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import type { IndicatorRun } from '@startova/indicators';
import { summarizeIndicator, toIndicatorDrawings } from './indicatorDrawings';

/**
 * The sentence Tara says, and the drawings beside it.
 *
 * The summary is tested as carefully as the geometry because it is the only
 * part of a run most users will read. On real BTCUSDT bars the trace said
 * "No candidate cleared the 0 floor" while this sentence said "Grouped at the
 * standard tolerance" — both true, and the pair read as an ordinary result.
 */

function candles(count: number): Candle[] {
  return Array.from({ length: count }, (_, i) => ({
    timestamp: new Date(Date.UTC(2026, 0, 1) + i * 15 * 60_000),
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 10,
  }));
}

function run(over: Partial<IndicatorRun> = {}): IndicatorRun {
  return {
    id: 'support-resistance',
    source: 'support-resistance',
    measurements: [
      { kind: 'level', price: 101, touches: [2, 8], role: 'resistance' },
      { kind: 'level', price: 99, touches: [3, 9], role: 'support' },
    ],
    settings: {
      tolerance: { value: 0.25, origin: 'convention', conclusive: true, because: 'because' },
    },
    readout: { construct: 'c', anchoring: 'a', validity: 'v', readingFrame: 'r' },
    steps: [],
    ...over,
  };
}

describe('summarizeIndicator', () => {
  it('counts the levels either side of price', () => {
    expect(summarizeIndicator(run())).toMatch(/^2 levels — 1 below price, 1 above\./);
  });

  it('says a tolerance was measured when one was', () => {
    const out = summarizeIndicator(
      run({ settings: { tolerance: { value: 0.4, origin: 'fitted', conclusive: true, because: 'b' } } }),
    );
    expect(out).toMatch(/measured on these bars/i);
    expect(out).not.toMatch(/nothing here showed/i);
  });

  it('says the standard won a comparison when it actually had one', () => {
    expect(summarizeIndicator(run())).toMatch(/no worse here than any alternative/i);
  });

  /**
   * The case this test file exists for. 'convention' covers both "the
   * standard won" and "nothing was concluded", and on real crypto bars the
   * second is the common one — 31 of 35 symbol/timeframe combinations when
   * this was measured. Reporting it the same way as a result is the whole
   * failure.
   */
  it('says plainly when nothing was concluded, rather than reading as a result', () => {
    const out = summarizeIndicator(
      run({ settings: { tolerance: { value: 0.25, origin: 'convention', conclusive: false, because: 'b' } } }),
    );
    expect(out).toMatch(/nothing here showed price respecting these levels/i);
    expect(out).toMatch(/not as levels proven to be holding/i);
  });
});

describe('toIndicatorDrawings', () => {
  it('anchors each level at the bar of its first touch, not the left edge', () => {
    const bars = candles(20);
    const all = toIndicatorDrawings(run(), bars);
    // Each level comes right after the dots of the bars that prove it.
    expect(all.map((d) => d.kind)).toEqual(['dots', 'level', 'dots', 'level']);
    expect(all[0]).toMatchObject({ id: `${all[1]!.id}:touches`, source: all[1]!.source, direction: all[1]!.direction });
    const drawings = all.filter((d) => d.kind === 'level');
    expect(drawings[0]).toMatchObject({ kind: 'level', price: 101, direction: 'bearish' });
    expect(drawings[1]).toMatchObject({ kind: 'level', price: 99, direction: 'bullish' });
  });

  it('throws rather than drawing a level whose evidence is not in these bars', () => {
    // A programming error — the run and the series have come apart — so it
    // must not render something plausible at the wrong bar.
    expect(() => toIndicatorDrawings(run(), candles(3))).toThrow(/do not match/i);
  });
});
