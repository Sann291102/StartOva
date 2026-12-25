import { describe, expect, it } from 'vitest';
import { RULEBOOK, atrBefore, biggerPicture, findInstitutionalSetups, findOrderBlocks, largerBars, planSetup, setupSteps, trendOf, type Bar } from './institutional';

const DAY = Date.UTC(2026, 11, 21, 3, 45); // Monday 09:15 IST
const at = (i: number) => DAY + i * 300_000;
type Row = [o: number, h: number, l: number, c: number];
const bars = (rows: Row[]): Bar[] => rows.map(([o, h, l, c], i) => ({ t: at(i), o, h, l, c, v: 100 }));

/** Fifteen quiet candles, so there is an ATR, then the drawn setup of the plan. */
const quiet: Row[] = Array.from({ length: 15 }, (_, i): Row => (i % 2 ? [107, 108, 106, 106.6] : [106.6, 107.9, 106.1, 107]));
const story: Row[] = [
  [106, 106.6, 104.8, 105], [105, 105.4, 102.6, 103], [103, 103.4, 100.1, 101], [101, 103.6, 100.8, 103.2], [103.2, 105, 102.8, 104.6],
  [104.6, 105.2, 103.8, 104], [104, 104.3, 102, 102.4], [102.4, 102.8, 100, 100.9], [100.9, 102.9, 100.7, 102.4], [102.4, 102.8, 101.2, 101.5],
  [101.5, 101.8, 98.2, 100.8], // 25: the sweep
  [100.8, 101.6, 100.3, 100.6], // 26: the order block
  [100.6, 103.6, 100.5, 103.4], [103.4, 106.8, 103.2, 106.5], // 28: the move breaks 105.2
  [106.5, 108, 105.9, 107.6], [107.6, 108.2, 106.4, 106.8], [106.8, 107, 104.6, 104.9], [104.9, 105.1, 102.6, 102.9],
  [102.9, 103.2, 101.2, 102.6], // 33: back in the block
  [102.6, 104.6, 102.3, 104.4], [104.4, 106.2, 104, 105.9],
];
const all = bars([...quiet, ...story]);
const main = (b: Bar[]) => findInstitutionalSetups(b, { side: 'long' }).find((s) => s.sweep.at === at(25));

describe('the seven steps, in order', () => {
  it('finds the setup of the plan with every place it is drawn at', () => {
    const s = main(all)!;
    expect(s).toMatchObject({
      state: 'returned', pool: { kind: 'equal', price: 100, at: [at(17), at(22)] }, sweep: { at: at(25), extreme: 98.2 },
      block: { top: 101.6, bottom: 100.3, at: at(26) }, structure: { price: 105.2, swingAt: at(20), at: at(28) },
      gap: { top: 105.9, bottom: 103.6 }, returnedAt: at(33), ended: null,
    });
  });

  it('refuses the breakout candle: until price comes back there is no entry', () => {
    expect(main(all.slice(0, 29))).toMatchObject({ state: 'waiting_return', returnedAt: null });
    expect(main(all.slice(0, 33))).toMatchObject({ state: 'waiting_return', returnedAt: null });
    expect(main(all.slice(0, 34))!.state).toBe('returned');
  });

  it('a close through the block ends it, and so does a new low under the sweep', () => {
    const through = bars([...quiet, ...story.slice(0, 18), [102.9, 103, 99.5, 99.8]]);
    expect(main(through)!.ended?.reason).toBe('block_broken');
    const under = bars([...quiet, ...story.slice(0, 18), [102.9, 103, 98, 101.5]]);
    expect(main(under)!.ended?.reason).toBe('sweep_low_broken');
  });

  it('a return before structure breaks is no setup', () => {
    const higher = story.map((r, i): Row => (i === 5 ? [r[0], 107.5, r[2], r[3]] : r));
    const early = bars([...quiet, ...higher.slice(0, 14), [106.5, 106.6, 101.2, 101.8], ...story.slice(14)]);
    expect(main(early)!.ended?.reason).toBe('returned_before_break');
  });

  it('a close below the lows is a break and no sweep', () => {
    const rows = [...quiet, ...story.slice(0, 10), [101.5, 101.8, 98.2, 98.9] as Row];
    expect(main(bars(rows))).toBeUndefined();
  });

  it('ends with its trading day', () => {
    const next = [...all.slice(0, 32), ...all.slice(32).map((b, i) => ({ ...b, t: DAY + 86_400_000 + i * 300_000 }))];
    expect(main(next)!.ended?.reason).toBe('session_over');
  });

  it('a short is the same picture upside down', () => {
    const turned = all.map((b) => ({ ...b, o: 200 - b.o, h: 200 - b.l, l: 200 - b.h, c: 200 - b.c }));
    const s = findInstitutionalSetups(turned, { side: 'short' }).find((x) => x.sweep.at === at(25))!;
    expect(s.state).toBe('returned');
    expect(s.sweep.extreme).toBeCloseTo(101.8);
    expect(s.block!.top).toBeCloseTo(99.7);
    expect(s.block!.bottom).toBeCloseTo(98.4);
  });
});

/** A repeatable random walk with sessions of 75 candles. */
function walk(seed: number, n: number): Bar[] {
  let x = seed, p = 1000;
  const r = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
  return Array.from({ length: n }, (_, i) => {
    const o = p, c = o + (r() - 0.5) * 6, h = Math.max(o, c) + r() * 3, l = Math.min(o, c) - r() * 3;
    p = c;
    return { t: DAY + Math.floor(i / 75) * 86_400_000 + (i % 75) * 300_000, o, h, l, c, v: 100 };
  });
}

describe('nothing repaints', () => {
  it('what was known at a candle stays true when later candles arrive', () => {
    for (const seed of [3, 11, 29]) {
      const b = walk(seed, 420), full = findInstitutionalSetups(b);
      expect(full.length).toBeGreaterThan(5);
      for (let n = 60; n < b.length; n += 7) {
        for (const early of findInstitutionalSetups(b.slice(0, n))) {
          const late = full.find((s) => s.side === early.side && s.sweep.at === early.sweep.at)!;
          expect(late.sweep).toEqual(early.sweep);
          expect(late.pool).toEqual(early.pool);
          expect(late.atr).toBe(early.atr);
          if (early.block) expect(late.block).toEqual(early.block);
          if (early.structure) expect(late.structure).toEqual(early.structure);
          if (early.returnedAt !== null) expect(late).toEqual(early);
          if (early.ended) expect(late).toEqual(early);
        }
      }
    }
  });

  it('every finished setup has its steps in the order of time', () => {
    const done = [3, 11, 29, 41, 57].flatMap((s) => findInstitutionalSetups(walk(s, 1500))).filter((s) => s.state === 'returned');
    expect(done.length).toBeGreaterThan(5);
    for (const s of done) {
      expect(Math.max(...s.pool.at)).toBeLessThan(s.sweep.at);
      expect(s.move!.from).toBeGreaterThanOrEqual(s.sweep.at);
      expect(s.block!.at).toBeLessThan(s.move!.from);
      expect(s.structure!.at).toBeGreaterThanOrEqual(s.move!.to);
      expect(s.returnedAt!).toBeGreaterThan(s.structure!.at);
      const sign = s.side === 'long' ? 1 : -1;
      expect(sign * (s.move!.toPrice - s.move!.fromPrice)).toBeGreaterThanOrEqual(RULEBOOK.moveAtr * s.atr - 1e-9);
    }
  });
});

describe('the plan', () => {
  it('puts the stop beyond the sweep and the target at 3R', () => {
    const s = main(all)!, p = planSetup(s, 101.6);
    if (!p.ok) throw new Error(p.reason);
    expect(p.plan.stop).toBeLessThan(98.2);
    expect((p.plan.target - 101.6) / (101.6 - p.plan.stop)).toBeCloseTo(3);
  });
  it('refuses, and never moves a level', () => {
    const s = main(all)!;
    expect(planSetup(s, 97)).toEqual({ ok: false, reason: 'entry_beyond_stop' });
    expect(planSetup(s, 120)).toEqual({ ok: false, reason: 'risk_too_large' });
    expect(planSetup(s, s.sweep.extreme)).toEqual({ ok: false, reason: 'risk_too_small' });
  });
});

describe('the parts', () => {
  it('ATR uses only the candles before', () => {
    const a = atrBefore(all);
    expect(a[14]).toBeNull();
    expect(a[15]).toBeGreaterThan(0);
    const louder = all.map((b, i) => (i === 20 ? { ...b, h: b.h + 50 } : b));
    expect(atrBefore(louder)[20]).toBe(a[20]);
  });
  it('the order block Tara draws is the one the setup trades', () => {
    const z = findOrderBlocks(all).find((x) => x.side === 'long' && x.at === at(26))!;
    const s = main(all)!;
    expect({ top: z.top, bottom: z.bottom, returnedAt: z.returnedAt }).toEqual({ top: s.block!.top, bottom: s.block!.bottom, returnedAt: s.returnedAt });
  });
  it('larger candles leave the unfinished one out', () => {
    expect(largerBars(all.slice(0, 7), 15)).toHaveLength(2);
    expect(largerBars(all.slice(0, 6), 15)[1]).toMatchObject({ t: at(3), o: all[3].o, c: all[5].c });
  });
  it('says it does not know a trend from a few candles', () => {
    expect(trendOf(all.slice(0, 6))).toBe('unknown');
    expect(biggerPicture(all, 'long').result).not.toBe('pass');
  });
  it('a falling chart is no longer falling once a candle closes above its last swing high', () => {
    const zig = (points: number[]): Bar[] => points.map((c, i) => ({ t: at(i), o: c, h: c + 0.5, l: c - 0.5, c, v: 1 }));
    const down = [110, 108, 106, 108, 109, 107, 105, 103, 105, 106, 104];
    expect(trendOf(zig([112, 111, 113, 111, ...down, 102, 101, 102, 103]))).toBe('falling');
    expect(trendOf(zig([112, 111, 113, 111, ...down, 102, 101, 104, 107]))).toBe('mixed');
  });
  it('writes no price into the words of a step', () => {
    for (const s of setupSteps(main(all)!, biggerPicture(all, 'long'))) expect(s.text).not.toMatch(/\d{2,}\.\d/);
  });
});
