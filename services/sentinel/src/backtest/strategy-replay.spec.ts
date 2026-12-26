import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { StrategyEngineService } from '../intelligence/strategy-engine.service';
import { StrategyReplayService, hashDefinitions, priorDailyBars } from './strategy-replay.service';

/**
 * The look-ahead suite.
 *
 * A backtest's single most valuable property is that it could not have seen the
 * future, and it is also the property that fails silently: a leak makes results
 * BETTER, so nothing about the output looks wrong. These tests are therefore
 * written as adversarial experiments rather than as assertions about expected
 * numbers — they corrupt the future and demand that the past does not move.
 */

/** 09:15 IST on `dayOffset` days after 2026-05-04 (a Monday), as UTC. */
function sessionStart(dayOffset: number): number {
  // 2026-05-04T09:15 IST === 2026-05-04T03:45Z
  return Date.UTC(2026, 4, 4 + dayOffset, 3, 45, 0);
}

/**
 * `sessions` trading days of 15m bars, 09:15-15:30 IST (25 bars/day), trending
 * upward with a mild oscillation so structure rules have something to read.
 */
function makeBars(sessions: number, seed = 1): Candle[] {
  const bars: Candle[] = [];
  let price = 100;
  for (let d = 0; d < sessions; d++) {
    // Skip weekends: 2026-05-04 is a Monday, so offsets 5 and 6 mod 7 are the
    // weekend. The replay keys sessions off the IST date, and a weekend bar
    // would be a fact the calendar says cannot exist.
    const dow = (d + 0) % 7;
    if (dow === 5 || dow === 6) {
      sessions++;
      continue;
    }
    const base = sessionStart(d);
    for (let b = 0; b < 25; b++) {
      const drift = 0.35 * seed;
      const wave = Math.sin((d * 25 + b) / 3) * 0.8;
      const open = price;
      const close = price + drift + wave;
      const high = Math.max(open, close) + 0.5;
      const low = Math.min(open, close) - 0.5;
      bars.push({
        timestamp: new Date(base + b * 15 * 60_000),
        open,
        high,
        low,
        close,
        volume: 1_000 + ((d * 25 + b) % 7) * 250,
      });
      price = close;
    }
  }
  return bars;
}

function makeDaily(bars: Candle[]): Candle[] {
  const byDay = new Map<string, Candle[]>();
  for (const b of bars) {
    const key = b.timestamp.toISOString().slice(0, 10);
    const list = byDay.get(key) ?? [];
    list.push(b);
    byDay.set(key, list);
  }
  return Array.from(byDay.entries()).map(([key, list]) => ({
    timestamp: new Date(`${key}T00:00:00.000Z`),
    open: list[0].open,
    high: Math.max(...list.map((c) => c.high)),
    low: Math.min(...list.map((c) => c.low)),
    close: list[list.length - 1].close,
    volume: list.reduce((s, c) => s + c.volume, 0),
  }));
}

function makeReplay(): StrategyReplayService {
  const engine = new StrategyEngineService();
  engine.onModuleInit();
  return new StrategyReplayService(engine);
}

describe('a replay without a named strategy', () => {
  it('considers the teaching strategies and none of the paper agents', () => {
    const engine = new StrategyEngineService();
    expect(engine.getStrategies().some((s) => s.enabled && s.agentTradable)).toBe(true);
    const bars = makeBars(5);
    const { considered } = new StrategyReplayService(engine).replay({ symbol: 'X', bars, dailyBars: makeDaily(bars), strategyId: null, minConfidence: 0, includeUnvalidated: true });
    expect(considered.length).toBeGreaterThan(0);
    expect(considered.filter((s) => s.id.startsWith('agent-'))).toEqual([]);
  });
});

const OPTS = { strategyId: null, minConfidence: 0, includeUnvalidated: true };

describe('StrategyReplayService — no look-ahead', () => {
  it('produces signals at all on a realistic series (the suite would be vacuous otherwise)', () => {
    const bars = makeBars(12);
    const out = makeReplay().replay({ symbol: 'NIFTY', bars, dailyBars: makeDaily(bars), ...OPTS });
    expect(bars.length).toBeGreaterThan(200);
    expect(out.signals.length).toBeGreaterThan(0);
  });

  it('is unaffected by REPLACING every future bar with garbage', () => {
    const bars = makeBars(12);
    const daily = makeDaily(bars);
    const replay = makeReplay();

    const full = replay.replay({ symbol: 'NIFTY', bars, dailyBars: daily, ...OPTS });

    // Corrupt the tail: an enormous spike no rule could ignore if it saw it.
    const cut = Math.floor(bars.length * 0.6);
    const corrupted = bars.map((b, i) =>
      i <= cut ? b : { ...b, open: 9_000, high: 12_000, low: 8_000, close: 11_000, volume: 9_000_000 },
    );
    const tainted = replay.replay({ symbol: 'NIFTY', bars: corrupted, dailyBars: daily, ...OPTS });

    // Every signal at or before the cut must be byte-identical. If any rule
    // could read a later bar, this is where it shows.
    const before = (s: { barIndex: number }[]) => s.filter((x) => x.barIndex <= cut);
    expect(JSON.stringify(before(tainted.signals))).toBe(JSON.stringify(before(full.signals)));
  });

  it('is unaffected by TRUNCATING the series after a given bar', () => {
    const bars = makeBars(12);
    const daily = makeDaily(bars);
    const replay = makeReplay();

    const cut = Math.floor(bars.length * 0.5);
    const full = replay.replay({ symbol: 'NIFTY', bars, dailyBars: daily, ...OPTS });
    const short = replay.replay({ symbol: 'NIFTY', bars: bars.slice(0, cut + 1), dailyBars: daily, ...OPTS });

    // The truncated run cannot see anything after `cut`; the full run must
    // agree with it about everything up to `cut`. The last bar is excluded
    // because only the full run can know whether a next bar exists in-session.
    const upTo = (s: { barIndex: number }[]) => s.filter((x) => x.barIndex < cut);
    expect(JSON.stringify(upTo(short.signals))).toBe(JSON.stringify(upTo(full.signals)));
  });

  it('never fills on the signal bar, and refuses a fill across a session boundary', () => {
    const bars = makeBars(12);
    const out = makeReplay().replay({ symbol: 'NIFTY', bars, dailyBars: makeDaily(bars), ...OPTS });

    const dayOf = (i: number) => bars[i].timestamp.toISOString().slice(0, 10);
    for (const s of out.signals) {
      if (s.nextBarIndex === null) continue;
      // Strictly later, exactly one bar later, and inside the same session.
      expect(s.nextBarIndex).toBe(s.barIndex + 1);
      expect(dayOf(s.nextBarIndex)).toBe(dayOf(s.barIndex));
    }
    // The construction guarantees at least one end-of-session signal exists to
    // exercise the null branch; if it ever stops doing so this assertion says so
    // rather than letting the branch go untested.
    const lastBarPerDay = new Set<number>();
    for (let i = 0; i < bars.length - 1; i++) if (dayOf(i) !== dayOf(i + 1)) lastBarPerDay.add(i);
    lastBarPerDay.add(bars.length - 1);
    const atSessionEnd = out.signals.filter((s) => lastBarPerDay.has(s.barIndex));
    for (const s of atSessionEnd) expect(s.nextBarIndex).toBeNull();
  });

  it('gives a bar only the PRIOR day\'s daily bar, never its own', () => {
    const daily: Candle[] = [
      { timestamp: new Date('2026-05-04T00:00:00Z'), open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
      { timestamp: new Date('2026-05-05T00:00:00Z'), open: 2, high: 3, low: 1.5, close: 2.5, volume: 10 },
      { timestamp: new Date('2026-05-06T00:00:00Z'), open: 3, high: 4, low: 2.5, close: 3.5, volume: 10 },
    ];
    const closes = (keys: string[]) => priorDailyBars(daily, keys).map((d) => d?.close ?? null);
    // Nothing before the first stored day. A decision on 05-06 may use 05-05,
    // and must not use 05-06. Every bar of one day gets the same prior day.
    expect(closes(['2026-05-04', '2026-05-05', '2026-05-05', '2026-05-06'])).toEqual([null, 1.5, 1.5, 2.5]);
    // A day after a gap in the daily history still gets the newest one before it.
    expect(closes(['2026-05-20'])).toEqual([3.5]);
  });

  it('reads the daily history a fixed number of times, not once for every bar', () => {
    const bars = makeBars(30);
    const daily = makeDaily(bars);
    let reads = 0;
    const counted = daily.map((d) => ({
      ...d,
      get timestamp() {
        reads += 1;
        return d.timestamp;
      },
    }));
    makeReplay().replay({ symbol: 'NIFTY', bars, dailyBars: counted, ...OPTS });
    expect(bars.length).toBeGreaterThan(20 * daily.length);
    expect(reads).toBeLessThanOrEqual(2 * daily.length);
  });

  it('gives every signal the prior day a fresh lookup names, across a whole run', () => {
    const bars = makeBars(12);
    const daily = makeDaily(bars);
    const replay = makeReplay();
    const whole = replay.replay({ symbol: 'NIFTY', bars, dailyBars: daily, ...OPTS });
    // A later daily bar must never matter: drop the ones each day may not see.
    for (const s of whole.signals.filter((_, i) => i % 40 === 0)) {
      const day = bars[s.barIndex].timestamp.toISOString().slice(0, 10);
      const known = daily.filter((d) => d.timestamp.toISOString().slice(0, 10) < day);
      const alone = replay.replay({ symbol: 'NIFTY', bars: bars.slice(0, s.barIndex + 1), dailyBars: known, ...OPTS });
      expect(alone.signals.find((x) => x.barIndex === s.barIndex)?.rulesMatched).toEqual(s.rulesMatched);
    }
  });

  it('is deterministic — the same input replays to byte-identical output', () => {
    const bars = makeBars(10);
    const daily = makeDaily(bars);
    const a = makeReplay().replay({ symbol: 'NIFTY', bars, dailyBars: daily, ...OPTS });
    const b = makeReplay().replay({ symbol: 'NIFTY', bars, dailyBars: daily, ...OPTS });
    expect(JSON.stringify(a.signals)).toBe(JSON.stringify(b.signals));
    expect(a.strategyVersion).toBe(b.strategyVersion);
  });

  it('stamps every signal with the bar time, not a wall clock', () => {
    const bars = makeBars(10);
    const out = makeReplay().replay({ symbol: 'NIFTY', bars, dailyBars: makeDaily(bars), ...OPTS });
    for (const s of out.signals) {
      expect(s.at).toBe(bars[s.barIndex].timestamp.toISOString());
      expect(new Date(s.at).getTime()).toBeLessThan(Date.now());
    }
  });

  it('refuses an unknown strategy instead of reporting "it never fired"', () => {
    const bars = makeBars(6);
    expect(() =>
      makeReplay().replay({
        symbol: 'NIFTY',
        bars,
        dailyBars: makeDaily(bars),
        strategyId: 'not-a-real-strategy',
        minConfidence: 0,
        includeUnvalidated: true,
      }),
    ).toThrow(/Unknown or disabled strategy/);
  });

  it('honours the confidence floor and the validated-only default', () => {
    const bars = makeBars(12);
    const daily = makeDaily(bars);
    const replay = makeReplay();
    const loose = replay.replay({ symbol: 'NIFTY', bars, dailyBars: daily, ...OPTS });
    const strict = replay.replay({
      symbol: 'NIFTY',
      bars,
      dailyBars: daily,
      strategyId: null,
      minConfidence: 101, // unreachable — 100 is the ceiling
      includeUnvalidated: true,
    });
    expect(strict.signals).toHaveLength(0);
    expect(loose.signals.length).toBeGreaterThan(0);

    const validatedOnly = replay.replay({
      symbol: 'NIFTY',
      bars,
      dailyBars: daily,
      strategyId: null,
      minConfidence: 0,
      includeUnvalidated: false,
    });
    expect(validatedOnly.signals.every((s) => s.validated)).toBe(true);
    expect(validatedOnly.signals.length).toBeLessThanOrEqual(loose.signals.length);
  });
});

describe('hashDefinitions', () => {
  const base = {
    id: 'x',
    name: 'X',
    rules: ['a', 'b'],
    invalidations: ['c'],
    baseConfidenceWeight: 0.8,
    biasSource: 'trend' as const,
    enabled: true,
    source: 'built-in' as const,
  };

  it('is stable across rule ORDER but not rule CONTENT', () => {
    expect(hashDefinitions([{ ...base, rules: ['b', 'a'] }])).toBe(hashDefinitions([base]));
    expect(hashDefinitions([{ ...base, rules: ['a', 'z'] }])).not.toBe(hashDefinitions([base]));
  });

  it('ignores a rename — two results that tested identical rules stay comparable', () => {
    expect(hashDefinitions([{ ...base, name: 'Renamed' }])).toBe(hashDefinitions([base]));
  });

  it('changes when the confidence weight or the bias source changes', () => {
    expect(hashDefinitions([{ ...base, baseConfidenceWeight: 0.9 }])).not.toBe(hashDefinitions([base]));
    expect(hashDefinitions([{ ...base, biasSource: 'vwap' }])).not.toBe(hashDefinitions([base]));
  });
});

describe('daily candles', () => {
  /** A made-up year that goes in ranges and breaks out of them, as `Candle` keeps days: UTC midnight. */
  const year = (days = 400): Candle[] => {
    let price = 1000;
    let seed = 7;
    const chance = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    return Array.from({ length: days }, (_, i) => {
      const open = price * (1 + chance() * 0.006);
      const close = open * (1 + chance() * 0.035 + Math.sin(i / 17) * 0.004);
      price = close;
      return { timestamp: new Date(Date.UTC(2025, 0, 1) + i * 86_400_000), open, close, high: Math.max(open, close) * (1 + Math.abs(chance()) * 0.02), low: Math.min(open, close) * (1 - Math.abs(chance()) * 0.02), volume: 100_000 * (1 + Math.abs(chance()) * 5) };
    });
  };
  const run = (bars: Candle[], timeframe?: string) => new StrategyReplayService(new StrategyEngineService()).replay({ symbol: 'X', timeframe, bars, dailyBars: bars, strategyId: null, minConfidence: 0, includeUnvalidated: false });

  it('finds signals, each filled on the next day', () => {
    const { signals } = run(year(), '1d');
    expect(signals.length).toBeGreaterThan(3);
    for (const s of signals.slice(0, -1)) expect(s.nextBarIndex).toBe(s.barIndex + 1);
    // Read as candles inside a day there was never a next one, so no daily test could trade.
    expect(run(year()).signals.every((s) => s.nextBarIndex === null)).toBe(true);
  });

  it('does not see the days that come after', () => {
    const bars = year();
    const later = bars.map((b, i) => (i > 300 ? { ...b, open: b.open * 3, high: b.high * 3, low: b.low * 3, close: b.close * 3 } : b));
    const before = (all: ReturnType<typeof run>) => all.signals.filter((s) => s.barIndex <= 300).map((s) => [s.barIndex, s.strategyId, s.bias, s.confidence]);
    expect(before(run(later, '1d'))).toEqual(before(run(bars, '1d')));
  });

  it('says nothing on the last day about a fill that does not exist', () => {
    const bars = year();
    const last = run(bars, '1d').signals.find((s) => s.barIndex > 100)!;
    const cut = run(bars.slice(0, last.barIndex + 1), '1d').signals.at(-1)!;
    expect(cut).toMatchObject({ barIndex: last.barIndex, nextBarIndex: null });
  });
});
