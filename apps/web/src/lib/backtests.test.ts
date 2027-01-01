import { describe, expect, it } from 'vitest';
import { exitInWords, generatedByInWords, num, refusalInWords, requestOf, thin, within } from './backtests';

describe('a backtest', () => {
  const rule = { strategyId: 'ema-cross-bounce', symbol: 'TESTONE', timeframe: '1d', from: '2026-01-01', to: '2026-06-30', risk: 1, capital: 500_000, charges: true } as const;
  it('sends the whole last day, and no charges only when they are switched off', () => {
    expect(requestOf(rule)).toMatchObject({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-06-30T18:29:00.000Z', sizingMode: 'RISK_PCT', sizingValue: 1 });
    expect(requestOf(rule)).not.toHaveProperty('feeRate');
    expect(requestOf({ ...rule, charges: false })).toMatchObject({ feeRate: 0, slippageRate: 0 });
  });
  it('keeps the chosen days inside the stored ones', () => {
    const span = { from: '2026-01-05', to: '2026-12-24', bars: 240 };
    expect(within(span, '', '')).toEqual({ from: '2026-01-05', to: '2026-12-24' });
    expect(within(span, '2020-01-01', '2030-01-01')).toEqual({ from: '2026-01-05', to: '2026-12-24' });
    expect(within(span, '2026-03-01', '2026-02-01')).toEqual({ from: '2026-03-01', to: '2026-12-24' });
    expect(within(null, '2026-03-01', '2026-02-01')).toBeNull();
  });
  it('never loses the deepest fall when the line is thinned', () => {
    const values = Array.from({ length: 5000 }, (_, i) => (i === 3333 ? 1 : 100 + (i % 7)));
    const kept = thin(values, 300);
    expect(kept.length).toBeLessThanOrEqual(302);
    expect(kept).toEqual(expect.arrayContaining([0, 3333, 4999]));
    expect(thin([1, 2, 3], 300)).toEqual([0, 1, 2]);
  });
  it('reads figures and reasons', () => {
    expect([num('12.5'), num(null), num(undefined), num('x')]).toEqual([12.5, null, null, null]);
    expect([exitInWords('TIMEOUT'), exitInWords('SOMETHING_NEW')]).toEqual(['Held long enough', 'Something new']);
    expect([refusalInWords('Bearish signal, and short entries are disabled.'), refusalInWords('Another reason.')]).toEqual(['The rule pointed down, and this test only buys', 'Another reason.']);
  });
  it('names a deterministic reading in plain words', () => {
    expect(generatedByInWords('deterministic')).toBe('Written from the stored figures, without a language model');
    expect(generatedByInWords('llm')).toBe('llm');
  });
});
