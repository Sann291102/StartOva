import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CANDLE_MS, analyseStructure, closedCandles, type Candle, type SideEvidence } from '../../src/workstation/structure-engine';
import { lastIstDays } from '../../src/workstation/structure-scan.service';
import { buildEngine, readHistory, type SideRead, type StructureRead } from './engine';

/**
 * The C++ copy of the rules against the TypeScript engine, which is the
 * authority: every field, on every candle, exactly equal. Not close: equal.
 */

/** The live scan's window (STRUCTURE_DAYS). */
const DAYS = 5;

const side = (e: SideEvidence): SideRead => ({
  vwap: e.vwap,
  ob: e.ob,
  bos: e.bos,
  fvg: e.fvg,
  sweep: e.sweep,
  retest: e.retest,
  state: e.state.key,
  zoneFormedAt: e.zoneFormedAt,
});

function reference(candles: Candle[]): StructureRead[] {
  return candles.map((c, i) => {
    const now = c.t + CANDLE_MS;
    const out = analyseStructure(lastIstDays(candles.slice(Math.max(0, i - 400), i + 1), now, DAYS), now);
    return out.ok ? { atr: out.result.atr!, bull: side(out.result.bull), bear: side(out.result.bear) } : null;
  });
}

/** Weekday sessions of made-up candles. TEST DATA. `tick` rounds prices, so equal highs and lows happen often. */
function madeUp(seed: number, sessions: number, over: { tick?: number; swing?: number; volume?: number } = {}): Candle[] {
  const { tick = 0.05, swing = 0.004, volume = 5_000 } = over;
  let s = seed;
  const rnd = () => (s = (s * 48_271) % 2_147_483_647) / 2_147_483_647;
  const round = (p: number) => Math.round(p / tick) * tick;
  const out: Candle[] = [];
  let price = 1_000;
  for (let day = Date.UTC(2026, 9, 1, 3, 45), made = 0; made < sessions; day += 86_400_000) {
    const weekday = new Date(day).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    made += 1;
    for (let b = 0; b < 75; b++) {
      const o = round(price);
      // Mostly quiet, with bursts: bases and departures, so zones form.
      const c = round(o * (1 + (rnd() - 0.5) * swing * (rnd() < 0.15 ? 4 : 0.6)));
      const h = round(Math.max(o, c) * (1 + rnd() * swing * 0.3));
      const l = round(Math.min(o, c) * (1 - rnd() * swing * 0.3));
      out.push({ t: day + b * CANDLE_MS, o, h: Math.max(o, h, c), l: Math.min(o, l, c), c, v: Math.floor(rnd() * volume) });
      price = c;
    }
  }
  return out;
}

const fixture = JSON.parse(
  readFileSync(resolve(__dirname, '../../../sentinel-py/tests/fixtures/structure_parity.json'), 'utf8'),
) as { candles: Candle[] };

beforeAll(() => void buildEngine(), 120_000);

describe('the C++ structure engine', () => {
  const series: Array<[string, Candle[]]> = [
    ['the shared parity fixture', closedCandles(fixture.candles, Number.POSITIVE_INFINITY)],
    ['a normal stock', madeUp(7, 12)],
    ['coarse prices, so highs and lows repeat', madeUp(11, 12, { tick: 2 })],
    ['a wild stock', madeUp(23, 12, { swing: 0.02 })],
    ['a stock with no volume, so no VWAP', madeUp(31, 6, { volume: 0 })],
    ['a stock that never moves', madeUp(5, 3, { swing: 0 })],
    ['missing candles', madeUp(41, 12).filter((_, i) => i % 7 !== 3 && i % 90 > 20)],
    ['fewer candles than an ATR needs', madeUp(3, 1).slice(0, 10)],
    ['no candles', []],
  ];

  it('reads every candle of every series exactly as the live engine would', async () => {
    const got = await readHistory(series.map(([, candles]) => candles));
    series.forEach(([name, candles], i) => {
      const want = reference(candles);
      expect(got[i].length, name).toBe(want.length);
      want.forEach((w, k) => expect(got[i][k], `${name}, candle ${k}`).toEqual(w));
    });
  }, 120_000);

  it('was compared on every value each field can take', async () => {
    const reads = (await readHistory(series.map(([, c]) => c))).flat().filter((r) => r !== null);
    const seen = (pick: (s: SideRead) => unknown) => new Set(reads.flatMap((r) => [pick(r.bull), pick(r.bear)]));
    expect(seen((s) => s.vwap)).toEqual(new Set([null, true, false]));
    expect(seen((s) => s.ob).size).toBe(3);
    expect(seen((s) => s.fvg).size).toBe(3);
    expect(seen((s) => s.state).size).toBe(5);
    expect(seen((s) => s.retest).size).toBe(3);
    expect(seen((s) => s.bos).size).toBe(2);
    expect(seen((s) => s.sweep).size).toBe(2);
  }, 60_000);
});
