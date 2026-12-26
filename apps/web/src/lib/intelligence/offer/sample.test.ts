import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildCells } from '../footprint/rows';
import { CHECK_ORDER } from '../stage/checks';
import { dayOf } from '../stage/day';
import { BLOCK, BLOCK_STEPS, FAST, FOOTPRINT, IDEAS, LISTED, MORNING, MORNING_MARKS, PASS, SAMPLE_COUNT, SAMPLE_MARKET, SAMPLE_SYMBOL, footprintTime, orderBlockDay, type Candle4 } from './sample';

/**
 * This page sells what the engine finds, so the engine itself is asked about every
 * picture: a sample that shows "an order block" the engine would not see is a false
 * claim about the product.
 */
interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }
interface Engine {
  atr(list: Bar[], period?: number): number | null;
  zones(list: Bar[], atr: number | null): Array<{ kind: string; top: number; bottom: number; formedAt: number; departureAtr: number; touches: number; status: string }>;
  breaks(list: Bar[]): Array<{ side: string; index: number; pivot: number }>;
  fairValueGaps(list: Bar[]): Array<{ bullish: boolean; at: number; filled: boolean }>;
  sweeps(list: Bar[], atr: number | null): Array<{ bullish: boolean; at: number }>;
}
// By a path made here: the API is compiled for a newer target than the website, so its source stays out of this project's types.
const server = (file: string) => fileURLToPath(new URL(`../../../../../../services/api/src/workstation/${file}.ts`, import.meta.url));
let atr!: Engine['atr'];
let breaks!: Engine['breaks'];
let fairValueGaps!: Engine['fairValueGaps'];
let sweeps!: Engine['sweeps'];
let zones!: Engine['zones'];
let words!: Record<string, string>;
beforeAll(async () => {
  ({ atr, breaks, fairValueGaps, sweeps, zones } = (await import(/* @vite-ignore */ server('structure-engine'))) as Engine);
  words = ((await import(/* @vite-ignore */ server('evidence-record'))) as { RECORD_STATE_LABEL: Record<string, string> }).RECORD_STATE_LABEL;
});

const START = Date.parse('2026-01-05T09:15:00+05:30');
const FIVE = 300_000;
const real = (list: readonly Candle4[]): Bar[] => list.map(([o, h, l, c], i) => ({ t: START + i * FIVE, o: 100 + o, h: 100 + h, l: 100 + l, c: 100 + c, v: 1_000 }));
const slot = (t: number) => (t - START) / FIVE;
const size = (list: Bar[]) => atr(list) ?? atr(list, list.length - 1);

describe('the order block of the page', () => {
  it('is the one the engine finds, from its highest to its lowest price', () => {
    const day = real(orderBlockDay('holds'));
    const found = zones(day, size(day));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'demand', status: 'touched', touches: 1 });
    expect([found[0]!.top - 100, found[0]!.bottom - 100].map((n) => +n.toFixed(2))).toEqual([BLOCK.top, BLOCK.bottom]);
    expect(found[0]!.departureAtr).toBeGreaterThanOrEqual(1.5);
  });

  it('is fresh before the return, and broken only by the last ending', () => {
    const before = real(orderBlockDay('holds')).slice(0, BLOCK_STEPS[1]!.candles);
    expect(zones(before, size(before))[0]).toMatchObject({ status: 'fresh', touches: 0 });
    const day = real(orderBlockDay('breaks'));
    expect(zones(day, size(day))[0]).toMatchObject({ status: 'broken' });
  });

  it('shows the words the app has for a record', () => {
    const known = [...Object.values(words), 'No setup now'];
    for (const s of BLOCK_STEPS) expect(known, s.key).toContain(s.state);
  });
});

describe('the four ideas', () => {
  const of = (key: string) => real(IDEAS.find((i) => i.key === key)!.candles);
  it('a break, a gap and a sweep are there', () => {
    expect(breaks(of('break'))).toMatchObject([{ side: 'bull', index: 7, pivot: 2 }]);
    expect(fairValueGaps(of('gap'))).toContainEqual(expect.objectContaining({ bullish: true, filled: false, at: START + 3 * FIVE }));
    expect(sweeps(of('sweep'), size(of('sweep'))).map((s) => [s.bullish, slot(s.at)])).toEqual([[true, 8]]);
  });
});

describe('the morning of the sample stock', () => {
  const day = real(MORNING);
  it('every mark stands where the engine sees it', () => {
    const at = (name: string) => MORNING_MARKS.find((m) => m.name === name)!.candle;
    const a = size(day);
    expect(sweeps(day, a).map((s) => slot(s.at))).toContain(at('Sweep of a swing'));
    expect(zones(day, a).filter((z) => z.kind === 'demand' && z.status === 'fresh').map((z) => slot(z.formedAt))).toEqual([at('Setup formed')]);
    expect(breaks(day).at(-1)).toMatchObject({ side: 'bull', index: at('Break of structure') });
    expect(fairValueGaps(day).filter((g) => g.bullish && !g.filled).map((g) => slot(g.at))[0]).toBe(at('Gap left'));
  });

  it('every candle is possible', () => {
    for (const [o, h, l, c] of [...MORNING, ...orderBlockDay('holds'), ...orderBlockDay('breaks'), ...IDEAS.flatMap((i) => i.candles)]) {
      expect(h).toBeGreaterThanOrEqual(Math.max(o, c));
      expect(l).toBeLessThanOrEqual(Math.min(o, c));
    }
  });
});

describe('the sample market', () => {
  const day = dayOf(SAMPLE_MARKET, false);
  it('has 160 stocks, and the counts of the pass never exceed them', () => {
    expect(SAMPLE_MARKET).toHaveLength(SAMPLE_COUNT);
    expect(new Set(SAMPLE_MARKET.map((s) => s.symbol)).size).toBe(SAMPLE_COUNT);
    for (const p of PASS) expect(p.count).toBeLessThanOrEqual(SAMPLE_COUNT);
  });

  it('the listed names are its strongest three, its weakest two and the sample stock', () => {
    const order = day.moment(day.last).order.map((i) => day.stocks[i]!.symbol);
    expect(order.slice(0, 3)).toEqual(LISTED.slice(0, 3));
    expect(order.slice(-2)).toEqual(LISTED.slice(-2));
  });

  it('a record has ten marks, and the sample stock 8 of 10', () => {
    for (const s of SAMPLE_MARKET) if (s.marks) expect(s.marks).toHaveLength(CHECK_ORDER.length);
    const own = SAMPLE_MARKET.find((s) => s.symbol === SAMPLE_SYMBOL)!;
    expect(own.checks).toEqual({ held: 8, of: 10 });
    expect(CHECK_ORDER.filter((_, i) => own.marks![i] === '0')).toEqual(['sector_agrees', 'volume_participation']);
    expect(own.pct).toBeCloseTo(MORNING.at(-1)![3], 2);
  });
});

describe('the sample footprint', () => {
  const cells = (ratio: number) => FOOTPRINT.map((b) => buildCells(b, { tick: 1, steps: 1, ratio })!);
  it('has more bought than sold in the fast candle, and the other way two candles later', () => {
    const all = cells(3);
    expect((all[FAST]!.delta / all[FAST]!.total + 1) / 2).toBeGreaterThan(0.7);
    expect(all[FAST + 2]!.delta).toBeLessThan(0);
    expect(footprintTime(FAST)).toBe('12:30');
  });
  it('a higher ratio outlines fewer cells, and the usual one outlines some', () => {
    const outlined = [2, 3, 4, 5].map((r) => cells(r).flatMap((c) => c.cells).filter((c) => c.buyImbalance || c.sellImbalance).length);
    expect([...outlined].sort((a, b) => b - a)).toEqual(outlined);
    expect(outlined[1]).toBeGreaterThan(0);
  });
});

it('only the page before buying uses the sample', () => {
  const src = fileURLToPath(new URL('../../..', import.meta.url));
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
  const users = files(src).filter((f) => /intelligence\/offer\/sample|from '\.\/sample'/.test(readFileSync(f, 'utf8'))).map((f) => relative(src, f).replaceAll('\\', '/'));
  for (const f of users) expect(f).toMatch(/^(components|lib)\/intelligence\/offer\//);
});
