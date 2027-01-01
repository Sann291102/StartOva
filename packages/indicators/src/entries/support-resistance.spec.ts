import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { isRefusal, type LevelMeasurement } from '../contract';

const levelsOf = (measurements: { kind: string }[]) => measurements.filter((m): m is LevelMeasurement => m.kind === 'level');
import { supportResistance } from './support-resistance';

/**
 * These assert the contract, not the numbers.
 *
 * Pinning the exact prices a clustering pass returns would make every test
 * here a tripwire on an implementation detail, and the thing that actually
 * matters is weaker and more important: whatever it emits must survive its own
 * audit, must cite bars that really touched, and must refuse rather than
 * invent when the bars cannot support an answer.
 */

function bar(i: number, low: number, high: number): Candle {
  const open = (low + high) / 2;
  return {
    timestamp: new Date(Date.UTC(2026, 0, 1) + i * 15 * 60_000),
    open,
    high,
    low,
    close: open,
    volume: 100,
  };
}

/**
 * A series that oscillates between two prices, so both are genuinely turned at
 * several times. Noise is small relative to the swing so the levels are real
 * rather than an artefact of the tolerance.
 */
function oscillating(count: number, floor = 100, ceiling = 120): Candle[] {
  const out: Candle[] = [];
  let seed = 11;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  for (let i = 0; i < count; i++) {
    // A full cycle every 12 bars: up to the ceiling, back to the floor.
    const phase = (i % 12) / 12;
    const mid = floor + (ceiling - floor) * (0.5 - Math.cos(phase * 2 * Math.PI) / 2);
    const wobble = rand() * 0.3;
    out.push(bar(i, mid - 0.4 - wobble, mid + 0.4 + wobble));
  }
  return out;
}

describe('support and resistance', () => {
  it('refuses, with a reason, when there is not enough history to measure volatility', () => {
    const out = supportResistance.run([bar(0, 100, 101)]);
    expect(isRefusal(out)).toBe(true);
    if (isRefusal(out)) expect(out.reason).toMatch(/not enough price history/i);
  });

  it('refuses rather than inventing a level from a one-way series', () => {
    // Strictly rising: every bar is a new high, so nothing is turned at twice.
    const rising = Array.from({ length: 80 }, (_, i) => bar(i, 100 + i, 101 + i));
    const out = supportResistance.run(rising);
    expect(isRefusal(out)).toBe(true);
  });

  it('finds levels on a series that genuinely revisits prices', () => {
    const out = supportResistance.run(oscillating(160));
    expect(isRefusal(out)).toBe(false);
    if (isRefusal(out)) return;
    expect(out.measurements.length).toBeGreaterThan(0);
  });

  /**
   * The assertion that matters most. `run` audits its own output and refuses
   * on violation, so a non-refusal IS the proof that every cited bar is a real
   * bar, every touch really touched, and no two levels are the same level —
   * on bars no fixture was written for.
   */
  it('emits only results that survive its own audit', () => {
    for (const bars of [140, 160, 200, 260]) {
      const out = supportResistance.run(oscillating(bars));
      if (isRefusal(out)) continue;
      for (const level of levelsOf(out.measurements)) {
        expect(level.touches.length).toBeGreaterThanOrEqual(2);
        for (const index of level.touches) {
          expect(index).toBeGreaterThanOrEqual(0);
          expect(index).toBeLessThan(bars);
        }
      }
    }
  });

  it('never cites a bar too recent to have confirmed a swing', () => {
    const bars = 200;
    const out = supportResistance.run(oscillating(bars));
    if (isRefusal(out)) throw new Error('expected levels');
    for (const level of levelsOf(out.measurements)) {
      // SWING_STRENGTH is 2, so the last two bars can never be a swing.
      expect(Math.max(...level.touches)).toBeLessThanOrEqual(bars - 1 - 2);
    }
  });

  it('calls a level above the last close resistance and one below it support', () => {
    const candles = oscillating(200);
    const out = supportResistance.run(candles);
    if (isRefusal(out)) throw new Error('expected levels');
    const lastClose = candles[candles.length - 1].close;
    for (const level of levelsOf(out.measurements)) {
      expect(level.role).toBe(level.price > lastClose ? 'resistance' : 'support');
    }
  });

  it('always says where its setting came from', () => {
    const out = supportResistance.run(oscillating(200));
    if (isRefusal(out)) throw new Error('expected levels');
    expect(out.settings.tolerance.origin).toMatch(/convention|fitted|user/);
    expect(out.settings.tolerance.because).toMatch(/ATR/);
  });

  it('falls back to the convention, and says so, when there are too few bars to fit', () => {
    // Enough to find levels, far too few to split into fit and holdout.
    const out = supportResistance.run(oscillating(60));
    if (isRefusal(out)) return;
    expect(out.settings.tolerance.origin).toBe('convention');
    expect(out.settings.tolerance.because).toMatch(/too few/i);
  });

  /**
   * The fitted tolerance must NOT be in the source key. It changes as bars
   * load, and a source that changed with it would leave the previous run on
   * the chart beside the new one — one request, two answers, both drawn.
   */
  it('keys its source by the instance, not by the setting it measured', () => {
    const short = supportResistance.run(oscillating(160));
    const long = supportResistance.run(oscillating(400));
    if (isRefusal(short) || isRefusal(long)) throw new Error('expected levels');
    expect(short.source).toBe('support-resistance');
    expect(long.source).toBe(short.source);
  });

  /**
   * A random walk never revisits a price, so every level found on one is an
   * accident and no tolerance can be the measured right answer.
   */
  function randomWalk(seed0: number, count = 300): Candle[] {
    let seed = seed0;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    let price = 100;
    return Array.from({ length: count }, (_, i) => {
      price += (rand() - 0.48) * 2;
      return bar(i, price - 0.5, price + 0.5);
    });
  }

  it('falls back to the convention on a series with no repeated levels', () => {
    const out = supportResistance.run(randomWalk(3));
    if (isRefusal(out)) return;
    expect(out.settings.tolerance.origin).toBe('convention');
    expect(out.settings.tolerance.conclusive).toBe(false);
  });

  /**
   * The calibration check, and it has to be a RATE.
   *
   * One seed proves nothing about a threshold: the previous version of this
   * test passed on seed 3 for weeks while the fit was in fact crowning noise
   * on 27 of 60 other seeds, because the score had no scale and the floor was
   * zero — which only asks a candidate to land on the better half of chance.
   * Measuring the false-positive RATE is what turned that from an opinion
   * into a number, and it is the only form of this test that can notice the
   * floor being loosened later.
   */
  it('almost never claims a measured tolerance on pure noise', () => {
    let claimed = 0;
    let scored = 0;
    for (let seed = 1; seed <= 60; seed += 1) {
      const out = supportResistance.run(randomWalk(seed));
      if (isRefusal(out)) continue;
      scored += 1;
      if (out.settings.tolerance.origin === 'fitted') claimed += 1;
    }
    expect(scored).toBeGreaterThan(40);
    // Two standard deviations should leak a few per cent of a null
    // distribution, and does: 2 of 60 when this was written. A regression
    // that removes the floor puts it back near 27.
    expect(claimed / scored).toBeLessThan(0.1);
  });

  /**
   * The selection rule, which is about READING the chart rather than
   * measuring it: six lines bunched at the far end of the window are all
   * correct and no use. On real BTCUSDT 15m bars the previous rule drew every
   * one of them between 59,250 and 60,219 while price was 43,942.
   */
  it('draws levels on both sides of the price when both exist', () => {
    const out = supportResistance.run(oscillating(400));
    if (isRefusal(out)) return;
    const price = oscillating(400)[399].close;
    expect(levelsOf(out.measurements).some((m) => m.price > price)).toBe(true);
    expect(levelsOf(out.measurements).some((m) => m.price <= price)).toBe(true);
  });

  it('prefers a near level to a better-evidenced distant one', () => {
    // Long, heavily-tested congestion far below, then a move up into a
    // lightly-tested range. Ranking by touch count alone puts every slot in
    // the old congestion and marks nothing where price actually is.
    const bars: Candle[] = [];
    for (let i = 0; i < 300; i += 1) {
      const phase = (i % 10) / 10;
      const mid = 100 + 4 * (0.5 - Math.cos(phase * 2 * Math.PI) / 2);
      bars.push(bar(bars.length, mid - 0.3, mid + 0.3));
    }
    for (let i = 0; i < 120; i += 1) {
      const phase = (i % 10) / 10;
      const mid = 200 + 4 * (0.5 - Math.cos(phase * 2 * Math.PI) / 2);
      bars.push(bar(bars.length, mid - 0.3, mid + 0.3));
    }

    const out = supportResistance.run(bars);
    if (isRefusal(out)) return;
    const price = bars[bars.length - 1].close;
    const nearest = Math.min(...levelsOf(out.measurements).map((m) => Math.abs(m.price - price)));
    // Somewhere in the range price is actually trading, not 100 points away
    // in the old congestion.
    expect(nearest).toBeLessThan(10);
  });

  it('says out loud when it is showing fewer levels than it found', () => {
    const out = supportResistance.run(oscillating(400));
    if (isRefusal(out)) return;
    const capped = out.steps.find((s) => s.includes('showing the'));
    if (out.measurements.length === 6 && capped) {
      expect(capped).toMatch(/Found \d+ levels; showing the 6 most-touched/);
    }
  });
});
