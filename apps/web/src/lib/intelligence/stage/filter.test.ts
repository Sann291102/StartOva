import { describe, expect, it } from 'vitest';
import { NO_FILTER, matchStocks, sectorMoves, setupCounts, sortStocks } from './filter';
import type { StageStock } from './model';

const s = (symbol: string, pct: number, over: Partial<StageStock> = {}) => ({ symbol, name: `${symbol} Limited`, pct, ltp: 100, sector: null, state: null, checks: null, ...over }) as StageStock;
const all = [
  s('AAA', 2, { sector: 'Energy', state: 'Watching', checks: { held: 5, of: 10 } }),
  s('AAB', -1, { sector: 'Energy', state: 'Watching (older scan)', checks: { held: 4, of: 5 } }),
  s('CCC', 0),
  s('DDD', 3, { sector: 'Healthcare' }),
  s('EEE', 1, { sector: 'Energy' }),
];
const match = (f: Partial<typeof NO_FILTER>) => { const m = matchStocks(all, { ...NO_FILTER, ...f }); return m && Array.from(m); };

describe('stage filters', () => {
  it('keeps everyone until something is chosen, and combines what is', () => {
    expect(match({ query: '  ' })).toBeNull();
    expect(match({ query: 'aa' })).toEqual(['AAA', 'AAB']);
    expect(match({ query: 'ddd lim' })).toEqual(['DDD']);
    expect(match({ side: 'bull', sector: 'Energy' })).toEqual(['AAA', 'EEE']);
    expect(match({ setup: 'Watching' })).toEqual(['AAA', 'AAB']);
    expect(match({ query: 'zzz' })).toEqual([]);
  });

  it('ranks sectors by the median move of their own stocks', () => {
    expect(sectorMoves(all)).toEqual([{ sector: 'Healthcare', count: 1, median: 3 }, { sector: 'Energy', count: 3, median: 1 }]);
    expect(setupCounts(all)).toEqual([{ setup: 'Watching', count: 2 }]);
  });

  it('sorts with unknown values last in both directions', () => {
    const order = (k: 'move' | 'checks', d: boolean) => sortStocks(all, k, d).map((x) => x.symbol);
    expect(order('move', true)).toEqual(['DDD', 'AAA', 'EEE', 'CCC', 'AAB']);
    expect(order('checks', true)).toEqual(['AAB', 'AAA', 'CCC', 'DDD', 'EEE']);
    expect(order('checks', false)).toEqual(['AAA', 'AAB', 'CCC', 'DDD', 'EEE']);
  });
});
