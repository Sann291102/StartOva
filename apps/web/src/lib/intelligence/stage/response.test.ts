import { describe, expect, it } from 'vitest';
import { mergeStage, missingHistory, type StageResponse, type StageResponseStock } from './response';

const setup = (state: string) => ({ state, held: 6, assessed: 8, total: 10, stale: false });
const stock = (symbol: string, over: Partial<StageResponseStock> = {}): StageResponseStock => ({
  symbol, name: symbol, previousClose: 100, open: 100, high: 102, low: 99, ltp: 101, changePct: 1, sector: null,
  history: { status: 'ok', lastClosedAt: '2026-12-22T08:40:00.000Z', behind: false, path: [0.5, 1], profile: { rising: [1000], falling: [0] } },
  setup: { bull: setup('Waiting for retest'), bear: setup('Watching') }, ...over,
});
const res = (stocks: StageResponseStock[]) => ({ status: 'ok', session: '2026-12-22', scan: { enabled: true, paused: false }, stocks }) as unknown as Extract<StageResponse, { status: 'ok' }>;
const quote = (symbol: string, ltp: number, session = '2026-12-22') => ({ symbol, ltp, session, high: 103, low: 97 }) as never;

describe('stage merge', () => {
  it('lays a live price over the snapshot only within the same session, and follows the side', () => {
    const r = res([stock('AAA'), stock('BBB'), stock('CCC')]);
    const [a, b, c] = mergeStage(r, undefined, [quote('AAA', 98), quote('BBB', 98, '2026-12-23')]);
    expect(a).toMatchObject({ ltp: 98, pct: -2, low: 97, state: 'Watching', checks: { held: 6, of: 8 } });
    expect(b).toMatchObject({ ltp: 101, pct: 1, state: 'Waiting for retest' });
    expect(c.bars).toBeNull();
  });

  it('keeps the same path and profile objects across ticks, so nothing redraws needlessly', () => {
    const r = res([stock('AAA')]);
    const [a] = mergeStage(r, undefined, [quote('AAA', 98)]);
    const [b] = mergeStage(r, undefined, [quote('AAA', 99)]);
    expect(b.path).toBe(a.path);
    expect(b.profile).toBe(a.profile);
  });

  it('turns slots back into candle times and ignores candles of another session', () => {
    const r = res([stock('AAA')]);
    const at = (session: string) => mergeStage(r, { status: 'ok', stocks: [{ symbol: 'AAA', session, lastClosedAt: 'x', bars: [[2, 1, 2, 0.5, 1.5, 9]] }] }, null)[0].bars;
    expect(at('2026-12-22')).toEqual([{ t: Date.parse('2026-12-22T09:25:00+05:30'), o: 1, h: 2, l: 0.5, c: 1.5, v: 9 }]);
    expect(at('2026-12-21')).toBeNull();
  });

  it('says why paths are missing', () => {
    const none = stock('AAA', { history: { status: 'unavailable', reason: 'not_scanned' } });
    expect(missingHistory(res([stock('BBB')]))).toBeNull();
    expect(missingHistory(res([none]))).toMatch(/^No stock has a path .*not read by the scan yet/);
    const paused = { ...res([none]), scan: { enabled: true, paused: true } } as never;
    expect(missingHistory(paused)).toMatch(/^The scan is paused until the market-data login is renewed\. No stock has a path/);
    const late = stock('BBB', { history: { ...stock('BBB').history, behind: true } as never });
    expect(missingHistory(res([late, stock('CCC')]))).toMatch(/^1 of 2 paths stop early, the latest at 14:15 IST/);
    expect(missingHistory(res([none, stock('BBB')]))).toMatch(/^1 of 2 stocks have no path/);
  });
});
