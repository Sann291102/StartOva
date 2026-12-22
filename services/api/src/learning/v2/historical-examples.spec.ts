import { describe, expect, it } from 'vitest';
import { seededRng } from '../curriculum/rng';
import type { Candle } from '../../workstation/structure-engine';
import {
  closedBars,
  exampleFromSeries,
  exampleProblems,
  examplesForLesson,
  exampleTexts,
  LESSON_EXAMPLE_KIND,
  type ExampleKind,
  type HistoricalSeries,
} from './historical-examples';

/**
 * Learning v2 historical examples (Task 4D). The rules under test:
 *   - only real sources reach a lesson, never simulated bars;
 *   - only completed sessions are shown, never today's;
 *   - every candle shown is one of the stored candles, unchanged (no bar is
 *     invented, smoothed or moved);
 *   - every annotation points at a candle that is shown;
 *   - every visible sentence passes the compliance gate and describes the
 *     past, never what to do or what comes next;
 *   - with nothing to show, the answer says why instead of drawing anything.
 *
 * All series here are TEST DATA built in this file: fixed shapes for the
 * detectors and seeded random walks for the properties. No API is stubbed.
 */

const DAY = 86_400_000;
/** 20 Nov 2026 00:00 UTC: a daily bar's stored time (UTC midnight of its IST date). */
const T0 = Date.UTC(2026, 10, 20);
/** "Now": mid-session on a later day, so every fixture bar is from a completed session. */
const NOW = Date.UTC(2027, 1, 1, 6, 0);

function series(bars: Candle[], over: Partial<HistoricalSeries> = {}): HistoricalSeries {
  return { symbol: 'TESTSYM', name: 'TEST DATA index', exchange: 'NSE', timeframe: '1d', source: 'dhan', bars, ...over };
}

/** Candles from closes; a turning close gets a slightly longer wick so its bar is the strict swing. */
function fromCloses(closes: number[], wick = 0.6): Candle[] {
  return closes.map((c, i) => {
    const o = i === 0 ? c : closes[i - 1];
    const prev = closes[i - 1] ?? c;
    const next = closes[i + 1] ?? c;
    const low = c < prev && c < next ? 0.4 : 0;
    const high = c > prev && c > next ? 0.4 : 0;
    return { t: T0 + i * DAY, o, h: Math.max(o, c) + wick + high, l: Math.min(o, c) - wick - low, c, v: 1000 };
  });
}

function walk(seed: number, n = 160): Candle[] {
  const rng = seededRng(seed);
  const out: Candle[] = [];
  let c = 1000;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = Math.max(50, o + (rng.next() - 0.5) * 24 + Math.sin(i / 7) * 6);
    const h = Math.max(o, c) + rng.next() * 8;
    const l = Math.min(o, c) - rng.next() * 8;
    out.push({ t: T0 + i * DAY, o: +o.toFixed(2), h: +h.toFixed(2), l: +l.toFixed(2), c: +c.toFixed(2), v: 1000 });
  }
  return out;
}

/** Turns at ~100 four times (support), then a close below and straight back: a false breakout. */
const supportShape = fromCloses([
  112, 110, 107, 104, 101, 100.2, 103, 107, 110, 108, 105, 102, 100.1, 102.5, 106, 109, 111, 108, 104, 101, 100.3, 103, 106, 108, 105, 102, 100.2, 103,
  106, 104, 101, 96, 101.5, 104, 106,
]);

describe('closedBars', () => {
  it('keeps only well-formed bars from completed sessions, oldest first, de-duplicated', () => {
    const today = Date.UTC(2027, 1, 1); // the session in progress at NOW
    const bars: Candle[] = [
      { t: T0 + DAY, o: 10, h: 11, l: 9, c: 10.5, v: 1 },
      { t: T0, o: 10, h: 11, l: 9, c: 10.2, v: 1 },
      { t: T0, o: 10, h: 11, l: 9, c: 10.2, v: 1 },
      { t: T0 + 2 * DAY, o: 10, h: 9, l: 11, c: 10, v: 1 }, // high below low
      { t: T0 + 3 * DAY, o: 10, h: 10.5, l: 9, c: 11, v: 1 }, // close above high
      { t: T0 + 4 * DAY, o: 0, h: 1, l: 0, c: 1, v: 1 }, // non-positive price
      { t: T0 + 5 * DAY, o: NaN, h: 1, l: 0.5, c: 1, v: 1 },
      { t: today, o: 10, h: 11, l: 9, c: 10, v: 1 }, // today's daily bar
      { t: NOW - 30 * 60_000, o: 10, h: 11, l: 9, c: 10, v: 1 }, // a finished 15m bar from today
    ];
    expect(closedBars(bars, NOW).map((b) => b.t)).toEqual([T0, T0 + DAY]);
  });
});

describe('examplesForLesson', () => {
  it('says "not applicable" for lessons without a chart idea', () => {
    expect(examplesForLesson('risk-basics', [series(walk(1))], NOW)).toEqual({ examples: [], unavailable: 'not_applicable' });
    expect(examplesForLesson('options-basics', [series(walk(1))], NOW).unavailable).toBe('not_applicable');
  });

  it('never uses simulated or unknown sources', () => {
    for (const source of ['simulated', 'yahoo', '']) {
      expect(examplesForLesson('support-resistance', [series(supportShape, { source })], NOW)).toEqual({ examples: [], unavailable: 'no_stored_candles' });
      expect(exampleFromSeries('levels', series(supportShape, { source }), NOW)).toBeNull();
    }
  });

  it('says "no stored candles" when there are none or too few', () => {
    expect(examplesForLesson('support-resistance', [], NOW).unavailable).toBe('no_stored_candles');
    expect(examplesForLesson('support-resistance', [series(supportShape.slice(0, 10))], NOW).unavailable).toBe('no_stored_candles');
  });

  it('says "nothing detected" rather than drawing something when the candles hold no example', () => {
    const flat = fromCloses(Array.from({ length: 40 }, (_, i) => 100 + i * 2), 0.2); // a steady climb: no turns
    expect(examplesForLesson('support-resistance', [series(flat)], NOW)).toEqual({ examples: [], unavailable: 'nothing_detected' });
  });

  it('gives at most one example per timeframe, daily first, and is deterministic', () => {
    const all = [series(walk(3)), series(walk(4), { symbol: 'TESTB' }), series(walk(5), { timeframe: '15m' })];
    const a = examplesForLesson('trend-basics', all, NOW);
    const b = examplesForLesson('trend-basics', all, NOW);
    expect(a).toEqual(b);
    expect(a.examples.map((e) => e.timeframe)).toEqual(['1d', '15m']);
  });
});

describe('support and resistance on a known shape', () => {
  const found = exampleFromSeries('levels', series(supportShape), NOW);

  it('finds the support band, numbers its turns and marks the false breakout', () => {
    expect(found).not.toBeNull();
    const e = found!.example;
    const zone = e.annotations.find((a) => a.kind === 'zone');
    expect(zone && zone.kind === 'zone' && zone.tone).toBe('support');
    expect(zone && zone.kind === 'zone' && zone.bottom < 100.1 && zone.top > 100.1).toBe(true);
    const labels = e.annotations.map((a) => a.label);
    expect(labels.filter((l) => /^Turn \d$/.test(l)).length).toBeGreaterThanOrEqual(3);
    expect(labels).toContain('Close beyond');
    expect(labels).toContain('Back inside: false breakout');
    expect(e.caption).toMatch(/turned in the same band \d times/);
  });
});

describe('every example, on many real-shaped series', () => {
  const kinds = [...new Set(Object.values(LESSON_EXAMPLE_KIND))] as ExampleKind[];
  const inputs = Array.from({ length: 30 }, (_, i) => walk(100 + i));
  const produced: Array<{ kind: ExampleKind; input: Candle[]; e: NonNullable<ReturnType<typeof exampleFromSeries>>['example'] }> = [];
  for (const kind of kinds) {
    for (const input of inputs) {
      const r = exampleFromSeries(kind, series(input), NOW);
      if (r) produced.push({ kind, input, e: r.example });
    }
  }

  it('finds every kind somewhere', () => {
    expect(new Set(produced.map((p) => p.kind))).toEqual(new Set(kinds));
  });

  it('shows only stored candles, unchanged and contiguous', () => {
    for (const { input, e } of produced) {
      const start = input.findIndex((b) => b.t === e.candles[0].t);
      expect(start).toBeGreaterThanOrEqual(0);
      e.candles.forEach((c, k) => {
        const b = input[start + k];
        expect(c).toEqual({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c });
      });
      expect(e.candles.length).toBeLessThanOrEqual(48);
      expect(e.from).toBe(new Date(e.candles[0].t).toISOString());
      expect(e.to).toBe(new Date(e.candles[e.candles.length - 1].t).toISOString());
      expect(e.synthetic).toBe(false);
    }
  });

  it('points every annotation at a shown candle and passes the quality checks', () => {
    for (const { e } of produced) {
      expect(exampleProblems(e)).toEqual([]);
    }
  });

  it('describes the past only: no instructions and no forecasts', () => {
    const FORWARD = /\b(will|should|expect|target|stop[- ]?loss|entry|buy|sell|go long|go short|next move|likely to)\b/i;
    for (const { e } of produced) {
      for (const text of exampleTexts(e)) expect(text, text).not.toMatch(FORWARD);
    }
  });
});

describe('exampleProblems', () => {
  it('rejects an example whose annotation points past the candles, or whose source is not real', () => {
    const r = exampleFromSeries('levels', series(supportShape), NOW)!;
    const broken = { ...r.example, annotations: [...r.example.annotations, { kind: 'marker' as const, index: 999, label: 'Lost', position: 'above' as const }] };
    expect(exampleProblems(broken).join(' ')).toMatch(/points outside the candles/);
    expect(exampleProblems({ ...r.example, source: 'simulated' }).join(' ')).toMatch(/not a real market-data source/);
  });

  it('rejects wording the compliance gate blocks', () => {
    const r = exampleFromSeries('levels', series(supportShape), NOW)!;
    expect(exampleProblems({ ...r.example, caption: 'You should buy RELIANCE now.' }).join(' ')).toMatch(/compliance blocked/);
  });
});
