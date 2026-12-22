import { describe, expect, it } from 'vitest';
import { exampleProvenance, formatCandleTime } from './history-format';
import type { HistoricalExample } from './types';

/**
 * Historical example labels (Task 4D). A real-candle chart must say which
 * instrument, exchange, timeframe, dates and source it shows, in IST, so it
 * can never be mistaken for a live chart or an illustration. TEST DATA below.
 */

const base: HistoricalExample = {
  synthetic: false,
  kind: 'levels',
  symbol: 'TESTSYM',
  name: 'TEST DATA index',
  exchange: 'NSE',
  timeframe: '1d',
  source: 'dhan',
  // Daily candles are stored at UTC midnight of their IST date.
  from: '2026-11-23T00:00:00.000Z',
  to: '2026-12-21T00:00:00.000Z',
  title: 'Support zone on real candles',
  caption: 'TEST DATA',
  working: [],
  candles: [],
  annotations: [],
  rule: 'learning-examples-v1',
};

describe('formatCandleTime', () => {
  it('shows the IST date for daily candles and date plus IST time for intraday ones', () => {
    expect(formatCandleTime('2026-11-23T00:00:00.000Z', '1d')).toBe('23 Nov 2026');
    expect(formatCandleTime('2026-12-18T05:30:00.000Z', '15m')).toBe('18 Dec 2026, 11:00 IST');
  });

  it('shows a dash for an unreadable time instead of guessing', () => {
    expect(formatCandleTime('not a date', '1d')).toBe('—');
  });
});

describe('exampleProvenance', () => {
  it('names instrument, exchange, timeframe, dates and source', () => {
    expect(exampleProvenance(base)).toBe('TEST DATA index · NSE · Daily candles · 23 Nov 2026 to 21 Dec 2026 · Source: Dhan market data');
  });

  it('shows an unknown source by its raw name rather than hiding it', () => {
    expect(exampleProvenance({ ...base, source: 'other' })).toMatch(/Source: other$/);
  });
});
