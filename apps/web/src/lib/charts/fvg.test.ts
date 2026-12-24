import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { DETECTORS } from './detectors';
import { chooseGaps, detectFVG, isMitigated, nearestGaps, openGaps, toZoneDrawings } from './fvg';

/**
 * A fair value gap is arithmetic, so it is asserted as arithmetic.
 *
 * The cases that matter are the ones that look right on a screenshot and are
 * wrong in the numbers: a gap mitigated by the very candle that created it, a
 * bearish gap tested with the bullish rule (which silently halves detection),
 * and a zone that keeps growing after price has already come back through it.
 */

const MINUTE = 60;
const T0 = 1_700_000_000;

function candle(index: number, high: number, low: number, close = (high + low) / 2): Candle {
  return {
    timestamp: new Date((T0 + index * 15 * MINUTE) * 1000),
    open: (high + low) / 2,
    high,
    low,
    close,
    volume: 1000,
  };
}

/** Three bars with a clean bullish gap: bar 0 tops at 100, bar 2 bottoms at 110. */
const BULLISH: Candle[] = [candle(0, 100, 95), candle(1, 112, 99), candle(2, 115, 110)];

/** Mirror image: bar 0 bottoms at 110, bar 2 tops at 100. */
const BEARISH: Candle[] = [candle(0, 115, 110), candle(1, 111, 98), candle(2, 100, 95)];

describe('detectFVG', () => {
  it('finds a bullish gap between the first bar high and the third bar low', () => {
    const [gap, ...rest] = detectFVG(BULLISH);
    expect(rest).toHaveLength(0);
    expect(gap).toMatchObject({ direction: 'bullish', bottom: 100, top: 110 });
  });

  it('finds a bearish gap between the third bar high and the first bar low', () => {
    const [gap] = detectFVG(BEARISH);
    expect(gap).toMatchObject({ direction: 'bearish', bottom: 100, top: 110 });
  });

  it('finds nothing when the first and third bars overlap', () => {
    const overlapping = [candle(0, 100, 95), candle(1, 112, 99), candle(2, 115, 99)];
    expect(detectFVG(overlapping)).toHaveLength(0);
  });

  it('finds nothing when the bars merely touch', () => {
    // a.high === c.low is contiguous trade, not a skipped band. Using >= here
    // would manufacture a zero-height gap on every trending series.
    const touching = [candle(0, 100, 95), candle(1, 112, 99), candle(2, 115, 100)];
    expect(detectFVG(touching)).toHaveLength(0);
  });

  it('returns nothing for fewer than three bars', () => {
    expect(detectFVG(BULLISH.slice(0, 2))).toHaveLength(0);
    expect(detectFVG([])).toHaveLength(0);
  });

  it('reports the first bar of the three as the start time', () => {
    expect(detectFVG(BULLISH)[0].startTime).toBe(T0);
    expect(detectFVG(BULLISH)[0].formedAt).toBe(T0 + 2 * 15 * MINUTE);
  });

  it('reports every gap by default — no hidden size threshold', () => {
    const tiny = [candle(0, 100, 95), candle(1, 100.5, 99), candle(2, 101, 100.01)];
    expect(detectFVG(tiny)).toHaveLength(1);
  });

  it('applies a size filter only when one is asked for', () => {
    const tiny = [candle(0, 100, 95), candle(1, 100.5, 99), candle(2, 101, 100.01)];
    // Gap is 0.01 wide on a ~100 close — 0.0001 of price.
    expect(detectFVG(tiny, { minSizeFraction: 0.01 })).toHaveLength(0);
    expect(detectFVG(tiny, { minSizeFraction: 0.00001 })).toHaveLength(1);
  });
});

describe('isMitigated', () => {
  const gap = { direction: 'bullish' as const, top: 110, bottom: 100, formedAt: T0 + 2 * 15 * MINUTE };

  it('does not count the candle that created the gap', () => {
    // The regression that matters: bar 2's low IS the top of a bullish gap, so
    // including it marks every gap mitigated the instant it is detected.
    expect(isMitigated(gap, BULLISH).mitigatedAt).toBeNull();
  });

  it('marks mitigation when a later bar dips into the band', () => {
    const withRetest = [...BULLISH, candle(3, 114, 108)];
    expect(isMitigated(gap, withRetest).mitigatedAt).toBe(T0 + 3 * 15 * MINUTE);
  });

  it('separates touched from filled', () => {
    const poke = [...BULLISH, candle(3, 114, 108)];
    const result = isMitigated(gap, poke);
    expect(result.mitigatedAt).not.toBeNull();
    // Price entered but never traversed — reporting this as filled would
    // overstate how much of the move was retraced.
    expect(result.filledAt).toBeNull();

    const through = [...BULLISH, candle(3, 114, 99)];
    expect(isMitigated(gap, through).filledAt).toBe(T0 + 3 * 15 * MINUTE);
  });

  it('uses the high, not the low, to test a bearish gap', () => {
    const bearGap = { direction: 'bearish' as const, top: 110, bottom: 100, formedAt: T0 + 2 * 15 * MINUTE };
    // A bar rising back into a bearish gap. Tested with the bullish rule
    // (low <= top) this bar would also "match" for the wrong reason, so the
    // case that proves the rule is one where only the high enters the band.
    const retest = [...BEARISH, candle(3, 105, 101)];
    expect(isMitigated(bearGap, retest).mitigatedAt).toBe(T0 + 3 * 15 * MINUTE);

    // And a bar that stays entirely below the band must not mitigate it.
    const belowOnly = [...BEARISH, candle(3, 99, 90)];
    expect(isMitigated(bearGap, belowOnly).mitigatedAt).toBeNull();
  });

  it('reports the FIRST bar to enter, not the last', () => {
    const twice = [...BULLISH, candle(3, 114, 108), candle(4, 113, 105)];
    expect(isMitigated(gap, twice).mitigatedAt).toBe(T0 + 3 * 15 * MINUTE);
  });
});

describe('openGaps', () => {
  it('keeps only untouched gaps', () => {
    const gaps = detectFVG([...BULLISH, candle(3, 114, 108)]);
    expect(gaps).toHaveLength(1);
    expect(openGaps(gaps)).toHaveLength(0);
  });
});

describe('nearestGaps', () => {
  const gaps = detectFVG(BULLISH);

  it('measures distance to the nearest edge, and zero inside the band', () => {
    const far = { ...gaps[0], top: 200, bottom: 190 };
    const ordered = nearestGaps([far, gaps[0]], 105, 2);
    // 105 is inside 100–110, so that gap ranks first even though the other
    // band's midpoint is not much further from the price.
    expect(ordered[0].top).toBe(110);
  });

  it('caps the list without mutating the input', () => {
    const input = detectFVG(BULLISH);
    expect(nearestGaps(input, 105, 0)).toHaveLength(0);
    expect(input).toHaveLength(1);
  });
});

describe('toZoneDrawings', () => {
  it('leaves an open gap extending to the right edge', () => {
    const [zone] = toZoneDrawings(detectFVG(BULLISH));
    expect(zone.endTime).toBeNull();
    expect(zone.tag).toBe('fvg');
    expect(zone.label).toBe('FVG');
  });

  it('stops a mitigated gap at the bar that entered it', () => {
    const [zone] = toZoneDrawings(detectFVG([...BULLISH, candle(3, 114, 108)]));
    expect(zone.endTime).toBe(T0 + 3 * 15 * MINUTE);
    expect(zone.label).toBe('FVG · mitigated');
  });

  it('produces stable ids across re-runs so the chart diff does not churn', () => {
    const a = toZoneDrawings(detectFVG(BULLISH)).map((z) => z.id);
    const b = toZoneDrawings(detectFVG([...BULLISH, candle(3, 120, 118)])).map((z) => z.id);
    expect(b).toEqual(expect.arrayContaining(a));
  });
});

describe('chooseGaps', () => {
  const all = { from: -Infinity, to: Infinity };
  const gap = (n: number, height: number, mitigated = false) => ({ direction: 'bullish' as const, bottom: 100, top: 100 + height, startTime: T0 + n * 900, formedAt: T0 + (n + 2) * 900, mitigatedAt: mitigated ? T0 + (n + 3) * 900 : null, filledAt: null });
  /** Bars ten high, so a gap under 2.5 is a small one. */
  const bars = Array.from({ length: 60 }, (_, i) => candle(i, 110, 100));
  const at = (chosen: { gaps: Array<{ startTime: number }> }) => chosen.gaps.map((g) => (g.startTime - T0) / 900);
  const some = [gap(0, 9), gap(10, 3), gap(20, 30, true), gap(30, 1), gap(40, 5), gap(50, 4)];

  it('takes the open ones first, then the highest, and leaves small ones out', () => {
    expect(at(chooseGaps(some, bars, all, { count: 4, pick: 'major', exact: false }))).toEqual([0, 40, 50, 10]);
    expect(at(chooseGaps(some, bars, all, { count: 10, pick: 'major', exact: false }))).toEqual([0, 40, 50, 10, 20]);
  });

  it('counts small ones when a number is named', () => {
    expect(at(chooseGaps(some, bars, all, { count: 6, pick: 'major', exact: true }))).toEqual([0, 40, 50, 10, 30, 20]);
  });

  it('the latest are the newest, whatever their size', () => {
    expect(at(chooseGaps(some, bars, all, { count: 1, pick: 'latest', exact: true }))).toEqual([50]);
    expect(at(chooseGaps(some.slice(0, 4), bars, all, { count: 2, pick: 'latest', exact: true }))).toEqual([30, 20]);
  });

  it('takes only gaps whose three bars are all on screen', () => {
    const view = { from: T0 + 11 * 900, to: T0 + 41.5 * 900 };
    expect(chooseGaps(some, bars, view, { count: 20, pick: 'latest', exact: true })).toMatchObject({ inView: 2 });
    expect(at(chooseGaps(some, bars, view, { count: 20, pick: 'latest', exact: true }))).toEqual([30, 20]);
    expect(chooseGaps(some, bars, { from: T0 + 53 * 900, to: T0 + 60 * 900 }, { count: 4, pick: 'major', exact: false })).toEqual({ gaps: [], inView: 0 });
  });

  it('never gives more than twenty', () => {
    const many = Array.from({ length: 50 }, (_, i) => gap(i, 5));
    expect(chooseGaps(many, bars, all, { count: 99, pick: 'major', exact: true }).gaps).toHaveLength(20);
  });
});

describe('what Tara draws and says', () => {
  /** Every third bar jumps: a gap each time, all open. */
  const rising = Array.from({ length: 40 }, (_, i) => candle(i, 104 + i * 10, 100 + i * 10));
  const run = DETECTORS.fvg.run;
  const zones = (r: ReturnType<typeof run>) => r.drawings.filter((d) => d.kind === 'zone').length;

  it('without a number: four, and says how many there are', () => {
    const r = run(rising);
    expect(zones(r)).toBe(4);
    expect(r.summary).toMatch(/^The 4 major ones of 38 fair value gaps on screen: .* Say “more FVGs” to see more\.$/);
  });

  it('fewer than asked for: draws those and says so', () => {
    const r = run(rising.slice(0, 5), undefined, { count: 7, pick: 'major', exact: true });
    expect(zones(r)).toBe(3);
    expect(r.summary).toMatch(/^You asked for 7\. The part of the chart you see has 3: /);
  });

  it('none on screen: draws nothing and says so', () => {
    const r = run(rising, { from: T0 - 9000, to: T0 - 900 });
    expect(r.drawings).toEqual([]);
    expect(r.summary).toBe('There is no fair value gap on the part of the chart you see, so I drew nothing. There are some on other parts: move the chart and ask me again.');
  });
});
