import { describe, expect, it } from 'vitest';
import { readChart } from './reading';
import { toRecords } from './records';
import { runStudy } from './studies/run';
import { TEST_MARKETS, testMarket, type TestMarket } from './studies/testMarkets';

const NOW = new Date('2026-12-24T12:00:00Z');
const read = (market: TestMarket) => readChart({ symbol: 'NIFTY', venue: 'NSE', timeframe: '15m', fresh: 'closed', candles: testMarket(market), lastPrice: null })!;

describe('what the chart says, for the server', () => {
  it('names the direction the sample market was made with', () => {
    expect(read('up').order).toBe('up');
    expect(read('down').order).toBe('down');
    expect(read('range').range).not.toBeNull();
  });

  it.each(TEST_MARKETS.map((m) => [m]))('%s: small, complete, and every price is on the chart', (market) => {
    const r = read(market), candles = testMarket(market), top = Math.max(...candles.map((c) => c.high)), low = Math.min(...candles.map((c) => c.low));
    for (const p of [...r.swings.map((s) => s.price), ...r.breaks.flatMap((b) => [b.level, b.close]), ...r.levels.flatMap((l) => [l.top])]) { expect(p).toBeGreaterThanOrEqual(low - r.usualBar); expect(p).toBeLessThanOrEqual(top + r.usualBar); }
    expect(r.dataAsOf).toBe(candles.at(-1)!.timestamp.toISOString());
    expect(JSON.stringify(r).length).toBeLessThan(6_000);
  });

  it('carries what she drew with its state, and never a trade of the person', () => {
    const candles = testMarket('up'), chart = { seriesKey: 'NIFTY|15m', symbol: 'NIFTY', venue: 'NSE', timeframe: '15m' };
    const bos = runStudy('bos', { candles, lastPrice: null, drawings: [], fresh: 'closed', now: NOW });
    const here = toRecords(chart, 'bos', 'BOS', bos.facts, bos.drawings, candles, bos, NOW);
    const r = readChart({ ...chart, fresh: 'closed', candles, lastPrice: null, records: { here: [...here, { ...here[0]!, source: 'my-trades' }], gone: [] } })!;
    expect(r.drawings).toHaveLength(1);
    expect(r.drawings[0]).toMatchObject({ type: 'BOS', status: 'stands' });
    expect(r.drawings[0]!.rule).toContain('close beyond');
  });

  it('says nothing about a chart without bars', () => {
    expect(readChart({ symbol: 'NIFTY', venue: 'NSE', timeframe: '15m', candles: [], lastPrice: 1 })).toBeNull();
  });
});
