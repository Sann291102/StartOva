import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { candleTime } from './drawings';
import { detectFVG } from './fvg';
import { toLevelDrawings } from './levelDrawings';
import { readLevels } from './levels';
import { ruleFor } from './methods';
import { explainRecord, gapFacts, judge, levelFacts, toRecords, verdictInWords, withDrawn, withRemoved, type ChartIdentity, type DrawingRecord } from './records';
import { STUDY_WORDS, type StudyId } from './studies/catalogue';
import { runStudy } from './studies/run';
import { TEST_MARKETS, testMarket, type TestMarket } from './studies/testMarkets';

const NIFTY: ChartIdentity = { seriesKey: 'NIFTY|15m', symbol: 'NIFTY', venue: 'NSE', timeframe: '15m' };
const NOW = new Date('2026-12-24T12:00:00Z');
/** The studies that state what they stand on. */
const STATED: StudyId[] = ['structure', 'structure-change', 'swing-points', 'swing-highs', 'swing-lows', 'swing-low', 'swing-high', 'bos', 'choch', 'trading-range', 'break-retest', 'failed-retest', 'false-breakout', 'breakouts', 'order-block', 'demand', 'supply', 'liquidity', 'sweep', 'trend-line', 'rising-line', 'falling-line', 'nearest-support', 'nearest-resistance', 'explain'];

const study = (id: StudyId, candles: readonly Candle[]) => runStudy(id, { candles, lastPrice: null, drawings: [], fresh: 'closed', now: NOW });
function record(id: StudyId, candles: readonly Candle[]): DrawingRecord[] {
  const r = study(id, candles);
  return toRecords(NIFTY, id, STUDY_WORDS[id].name, r.facts, r.drawings, candles, r, NOW);
}
const bar = (candles: readonly Candle[], time: number) => candles.find((c) => candleTime(c) === time);
const all = TEST_MARKETS.flatMap((m) => STATED.map((s) => [m, s] as const));

describe('a record stands on the bars, for every study on every sample market', () => {
  it.each(TEST_MARKETS.map((m) => [m]))('%s: every price is a price of the bar it names', (market: TestMarket) => {
    const candles = testMarket(market);
    let seen = 0;
    for (const id of STATED) {
      for (const r of record(id, candles)) {
        for (const p of r.points) {
          const c = bar(candles, p.time);
          expect(c, `${id} ${p.role}`).toBeDefined();
          // The edge of a zone is the price of one of its own bars, so it may belong to a neighbour.
          const near = candles.filter((x) => Math.abs(candleTime(x) - p.time) <= 100 * 86_400).flatMap((x) => [x.open, x.high, x.low, x.close]);
          const own = [c!.open, c!.high, c!.low, c!.close], zone = /edge|top|bottom|zone|pause/i.test(p.role);
          expect(zone ? near : own, `${id} ${r.type}: ${p.role} ${p.price}`).toContain(p.price);
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('has a drawing for every record, and a rule', () => {
    for (const [market, id] of all) {
      const candles = testMarket(market), r = study(id, candles), ids = new Set(r.drawings.map((d) => d.id));
      if (!r.drawings.length) { expect(r.facts ?? []).toEqual([]); continue; }
      const made = record(id, candles);
      expect(made.length, `${market} ${id}`).toBeGreaterThan(0);
      for (const x of made) {
        expect(x.shapes.every((s) => ids.has(s)), `${market} ${id}`).toBe(true);
        expect(ruleFor(x.type), `${id}: ${x.type}`).toBeTruthy();
        expect(x.settledAt).toBeLessThanOrEqual(candleTime(candles.at(-1)!));
      }
    }
  });

  it('says why in words, without advice, a percentage or an empty price', () => {
    for (const [market, id] of all) {
      const candles = testMarket(market);
      for (const r of record(id, candles)) {
        const text = explainRecord(r, candles);
        expect(text).not.toMatch(/NaN|undefined|Infinity|%|\b(buy|sell|target|stop.?loss|entry)\b/i);
        expect(text).toContain('How I find it');
      }
    }
  });
});

describe('what later bars do to it', () => {
  const up = testMarket('up');
  const bosOf = (c: readonly Candle[]) => record('bos', c)[0]!;
  const more = (candles: readonly Candle[], ...closes: number[]): Candle[] => [...candles, ...closes.map((close, i) => ({ timestamp: new Date(candles.at(-1)!.timestamp.getTime() + (i + 1) * 900_000), open: close, high: close + 2, low: close - 2, close, volume: 100 }))];

  it('a break of structure stands until a close beyond the turn on the other side', () => {
    const r = bosOf(up), end = r.ends.find((e) => e.makes === 'over')!;
    expect(r).toMatchObject({ type: 'BOS', direction: 'bullish', confirmation: { by: 'close-beyond', status: 'confirmed' } });
    expect(judge(r, up).status).toBe('stands');
    expect(judge(r, more(up, end.price + 5)).status).toBe('stands');
    const broken = more(up, end.price - 5), verdict = judge(r, broken);
    expect(verdict).toMatchObject({ status: 'over', bar: { close: end.price - 5 } });
    expect(verdictInWords(verdict, broken)).toContain('a bar closed at');
    expect(explainRecord(r, broken)).toContain('It no longer counts');
  });

  it('a wick beyond the price is not a close beyond it', () => {
    const r = bosOf(up), end = r.ends[0]!, [last] = more(up, end.price + 5).slice(-1);
    expect(judge(r, [...up, { ...last!, low: end.price - 50 }]).status).toBe('stands');
  });

  it('a close through a level that is taken back within three bars does not end it', () => {
    const candles = testMarket('range'), read = readLevels(candles);
    if (!('zones' in read)) throw new Error('no levels on the sample market');
    const zone = read.zones.find((z) => z.side === 'support' && z.turns.length > 1)!, [shape] = toLevelDrawings([zone], candles);
    const [r] = toRecords(NIFTY, 'support-resistance@support', 'support', [levelFacts(zone, [shape!.id], candles)], [shape!], candles, { say: '', steps: [] }, NOW);
    expect(r).toMatchObject({ type: 'Support', evidence: zone.strength });
    expect(judge(r!, more(candles, zone.bottom - 20, zone.bottom + 20)).status).toBe('stands');
    expect(judge(r!, more(candles, zone.bottom - 20, zone.bottom - 30, zone.bottom - 40, zone.bottom - 45)).status).toBe('over');
  });

  it('a gap is used when price is back in it, and over when price came through', () => {
    const candles = testMarket('up', { candles: { at: 40, rows: [[0, 1, -1, 0.5], [0.5, 7, 0.5, 6.8], [6.8, 8, 4, 7.5]] } }), gap = detectFVG(candles).find((g) => g.direction === 'bullish')!;
    const facts = gapFacts(gap, ['x']), after = candles.filter((c) => candleTime(c) <= gap.formedAt);
    const at = { ends: facts.ends, settledAt: facts.settledAt };
    expect(judge(at, after).status).toBe('stands');
    expect(judge(at, more(after, gap.top - 0.5)).status).toMatch(/used|over/);
    expect(judge(at, more(after, gap.bottom - 10)).status).toBe('over');
  });
});

describe('the list of records', () => {
  const candles = testMarket('up');

  it('keeps the moment of the first drawing when the same thing is found again', () => {
    const first = withDrawn([], NIFTY, 'bos', record('bos', candles), candles, NOW);
    const again = withDrawn(first, NIFTY, 'bos', record('bos', candles).map((r) => ({ ...r, detectedAt: '2027-01-01T00:00:00.000Z' })), candles, new Date('2027-01-01'));
    expect(again).toHaveLength(first.length);
    expect(again[0]!.detectedAt).toBe(NOW.toISOString());
  });

  it('tells why an older one went, by the bar that ended it', () => {
    const first = withDrawn([], NIFTY, 'bos', record('bos', candles), candles, NOW), end = first[0]!.ends[0]!;
    const close = end.price - 10, later = [...candles, { timestamp: new Date(candles.at(-1)!.timestamp.getTime() + 900_000), open: close, high: close, low: close, close, volume: 1 }];
    const next = withDrawn(first, NIFTY, 'bos', [], later, NOW);
    expect(next[0]!.gone?.why).toContain('a bar closed at');
    expect(withDrawn(first, { ...NIFTY, seriesKey: 'RELIANCE|15m' }, 'bos', [], later, NOW)[0]!.gone).toBeUndefined();
  });

  it('closes only what was taken off', () => {
    const both = withDrawn(withDrawn([], NIFTY, 'bos', record('bos', candles), candles, NOW), NIFTY, 'trend-line', record('trend-line', candles), candles, NOW);
    const next = withRemoved(both, NIFTY.seriesKey, ['bos'], 'You asked me to take it off', NOW);
    expect(next.filter((r) => r.gone).map((r) => r.source)).toEqual(['bos']);
  });

  it('gives a drawing without stated facts the prices of its own shapes', () => {
    const [r] = record('fibonacci', candles);
    expect(r!.points.length).toBeGreaterThan(0);
    expect(r!.ends).toEqual([]);
  });
});
