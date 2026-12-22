import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { buildTechnicalsReport, MIN_BARS, SR_LEVELS_PER_SIDE } from './technicals';
import { dropFormingBar, marketFor } from './research-technicals.service';

/**
 * The Research technicals report (Task 3, 2026-12-22): known inputs give known
 * outputs, every item carries its evidence kind, nothing is invented when the
 * history is short, and no reading tells anyone what to trade.
 */

const DAY = 86_400_000;
const START = Date.UTC(2025, 0, 1);

/** Deterministic daily bars: a slow rise with a regular wave, real volume. */
function bars(n: number, opts: { volume?: number } = {}): Candle[] {
  return Array.from({ length: n }, (_, i) => {
    const mid = 100 + i * 0.2 + 5 * Math.sin(i / 6);
    return {
      timestamp: new Date(START + i * DAY),
      open: mid - 0.3,
      high: mid + 1,
      low: mid - 1,
      close: mid + 0.3,
      volume: opts.volume ?? 1000 + (i % 10) * 100,
    };
  });
}

const meta = { symbol: 'TESTSYM', market: 'INDIA' as const, source: 'TEST DATA', formingBarExcluded: false, now: new Date(START + 400 * DAY) };

const FORBIDDEN = /\b(bullish|bearish|buy|sell|strong buy|strong sell|go long|go short|enter|exit)\b/i;

describe('buildTechnicalsReport', () => {
  it('reports unavailable, with no values, when the history is too short', () => {
    const r = buildTechnicalsReport(bars(MIN_BARS - 1), meta);
    expect(r.status).toBe('unavailable');
    expect(r.reason).toContain(`${MIN_BARS - 1} complete daily bars`);
    expect(r.verified).toEqual([]);
    expect(r.indicators).toEqual([]);
    expect(r.supportResistance.kind).toBe('unavailable');
    expect(r.floorPivots.values).toBeNull();
    expect(r.series).toEqual([]);
  });

  it('says no candles were returned for an empty series', () => {
    const r = buildTechnicalsReport([], meta);
    expect(r.status).toBe('unavailable');
    expect(r.asOf).toBeNull();
    expect(r.reason).toMatch(/No complete daily candles/);
  });

  it('computes the averages and the close from the bars themselves', () => {
    const candles = bars(260);
    const r = buildTechnicalsReport(candles, meta);
    expect(r.status).toBe('ok');
    expect(r.bars).toBe(260);
    const close = r.verified.find((v) => v.id === 'close')!;
    expect(close.kind).toBe('verified');
    expect(close.value).toBe(candles[259].close);
    const sma20 = r.indicators.find((v) => v.id === 'sma-20')!;
    const expected = candles.slice(-20).reduce((s, c) => s + c.close, 0) / 20;
    expect(sma20.kind).toBe('calculated');
    expect(sma20.value).toBeCloseTo(expected, 10);
    expect(r.asOf).toBe(candles[259].timestamp.toISOString());
    expect(r.series).toHaveLength(60);
  });

  it('labels an average it cannot compute as unavailable, with the reason', () => {
    const r = buildTechnicalsReport(bars(120), meta);
    const sma200 = r.indicators.find((v) => v.id === 'sma-200')!;
    expect(sma200.kind).toBe('unavailable');
    expect(sma200.value).toBeNull();
    expect(sma200.reason).toBe('Needs 200 complete daily bars; 120 are available.');
    const run = r.observations.find((v) => v.id === 'sma-200-run')!;
    expect(run.kind).toBe('unavailable');
    // Shorter history is named for what it is, not called 52-week.
    expect(r.observations.find((v) => v.id === 'period-high')!.label).toBe('120-session high');
  });

  it('computes floor pivots for the next session from the last complete bar', () => {
    const candles = bars(60);
    const last = candles[59];
    const r = buildTechnicalsReport(candles, meta);
    const p = (last.high + last.low + last.close) / 3;
    expect(r.floorPivots.kind).toBe('calculated');
    expect(r.floorPivots.basedOn).toBe(last.timestamp.toISOString());
    expect(r.floorPivots.values!.pivot).toBeCloseTo(p, 10);
    expect(r.floorPivots.values!.r1).toBeCloseTo(2 * p - last.low, 10);
    expect(r.floorPivots.values!.s1).toBeCloseTo(2 * p - last.high, 10);
  });

  it('shows volume as unavailable, never zero, when the source reports none', () => {
    const r = buildTechnicalsReport(bars(60, { volume: 0 }), meta);
    const volume = r.verified.find((v) => v.id === 'volume')!;
    expect(volume.kind).toBe('unavailable');
    expect(volume.value).toBeNull();
    expect(r.observations.find((v) => v.id === 'relative-volume')!.kind).toBe('unavailable');
  });

  it('gives support and resistance as observed levels with touch counts, or a reason', () => {
    const r = buildTechnicalsReport(bars(260), meta);
    const sr = r.supportResistance;
    if (sr.kind === 'unavailable') {
      expect(sr.reason).toBeTruthy();
      expect(sr.levels).toEqual([]);
    } else {
      expect(sr.kind).toBe('observation');
      for (const level of sr.levels) {
        expect(level.touches).toBeGreaterThanOrEqual(2);
        expect(['support', 'resistance']).toContain(level.role);
      }
      const close = r.verified.find((v) => v.id === 'close')!.value!;
      expect(sr.levels.filter((l) => l.price >= close).length).toBeLessThanOrEqual(SR_LEVELS_PER_SIDE);
      expect(sr.levels.filter((l) => l.price < close).length).toBeLessThanOrEqual(SR_LEVELS_PER_SIDE);
      const prices = sr.levels.map((l) => l.price);
      expect([...prices].sort((a, b) => b - a)).toEqual(prices);
    }
  });

  it('never says bullish, bearish, buy or sell, and never produces an AI item', () => {
    for (const n of [MIN_BARS, 120, 260]) {
      const r = buildTechnicalsReport(bars(n), meta);
      const text = JSON.stringify([r.verified, r.indicators, r.observations, r.note, r.supportResistance.method, r.floorPivots.method]);
      expect(text).not.toMatch(FORBIDDEN);
      for (const item of [...r.verified, ...r.indicators, ...r.observations]) {
        expect(item.kind).not.toBe('ai');
        expect(item.method.length).toBeGreaterThan(10);
        if (item.kind === 'unavailable') expect(item.value).toBeNull();
        else expect(item.reading).toBeTruthy();
      }
    }
  });
});

describe('dropFormingBar', () => {
  const istBar = (isoDate: string) => ({ timestamp: new Date(`${isoDate}T00:00:00+05:30`), open: 1, high: 1, low: 1, close: 1, volume: 1 });
  const usBar = (isoDate: string) => ({ timestamp: new Date(`${isoDate}T00:00:00Z`), open: 1, high: 1, low: 1, close: 1, volume: 1 });

  it('drops an Indian bar for today before 15:30 IST and keeps it after', () => {
    const series = [istBar('2026-12-21'), istBar('2026-12-22')];
    expect(dropFormingBar(series, 'INDIA', new Date('2026-12-22T11:00:00+05:30')).dropped).toBe(true);
    expect(dropFormingBar(series, 'INDIA', new Date('2026-12-22T11:00:00+05:30')).candles).toHaveLength(1);
    expect(dropFormingBar(series, 'INDIA', new Date('2026-12-22T15:45:00+05:30')).dropped).toBe(false);
    expect(dropFormingBar(series, 'INDIA', new Date('2026-12-23T09:30:00+05:30')).dropped).toBe(false);
  });

  it('drops a US bar for today before 16:00 ET and keeps it after', () => {
    const series = [usBar('2026-12-21'), usBar('2026-12-22')];
    expect(dropFormingBar(series, 'US', new Date('2026-12-22T15:00:00-05:00')).dropped).toBe(true);
    expect(dropFormingBar(series, 'US', new Date('2026-12-22T16:30:00-05:00')).dropped).toBe(false);
  });

  it('picks the US source only for US exchanges', () => {
    expect(marketFor('NASDAQ')).toBe('US');
    expect(marketFor('nyse')).toBe('US');
    expect(marketFor('NSE')).toBe('INDIA');
    expect(marketFor(undefined)).toBe('INDIA');
    // An explicit market wins over the exchange name.
    expect(marketFor('NSE', 'crypto')).toBe('CRYPTO');
    expect(marketFor('NASDAQ', 'india')).toBe('INDIA');
  });

  it('always drops a crypto bar for the current UTC day', () => {
    const series = [usBar('2026-12-21'), usBar('2026-12-22')];
    expect(dropFormingBar(series, 'CRYPTO', new Date('2026-12-22T23:59:00Z')).dropped).toBe(true);
    expect(dropFormingBar(series, 'CRYPTO', new Date('2026-12-23T00:01:00Z')).dropped).toBe(false);
  });
});
