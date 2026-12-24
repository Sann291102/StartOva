import { describe, expect, it } from 'vitest';
import { buildDays, knownCloses, largestFallPct, tradeFigures, type DayTrade } from './performance-days';

const t = (at: string, realizedPnl: number | null, charges = 1, symbol = 'A'): DayTrade => ({ executedAt: new Date(`${at}+05:30`), realizedPnl, charges, symbol });

describe('the days of an account', () => {
  const trades = [
    t('2026-12-21T10:00:00', null),
    t('2026-12-21T11:00:00', 100),
    // Half past midnight in India is the 22nd, although it is still the 21st in London.
    t('2026-12-22T00:30:00', -40, 2, 'B'),
    // A Saturday, which is on no list of trading days and still counts afterwards.
    t('2026-12-26T10:00:00', 10),
  ];

  it('adds up every trade to the end of each day', () => {
    const days = buildDays(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-28'], 1000, trades, [], null);
    expect(days.map((d) => [d.openingValue, d.closingValue])).toEqual([[1000, 1098], [1098, 1056], [1056, 1056], [1065, 1065]]);
    expect(days[0]).toMatchObject({ realizedPnl: 100, charges: 2, tradesCount: 2, winCount: 1, lossCount: 0, source: 'derived', bestPerformer: { symbol: 'A', pnl: 100 } });
    expect(days[2]).toMatchObject({ tradesCount: 0, bestPerformer: null, dailyReturnPct: 0 });
  });

  it('starts with what came before the first wanted day', () => {
    expect(buildDays(['2026-12-22'], 1000, trades, [], null)[0]).toMatchObject({ openingValue: 1098, closingValue: 1056 });
  });

  it('takes a captured close as it is, unless it is from before a reset', () => {
    const close = { dateKey: '2026-12-22', openingValue: 1090, closingValue: 1200, realizedPnl: -40, unrealizedPnl: 150, charges: 2, tradesCount: 1, winCount: 0, lossCount: 1 };
    expect(buildDays(['2026-12-22'], 1000, trades, [close], null)[0]).toMatchObject({ closingValue: 1200, unrealizedPnl: 150, source: 'snapshot', worstPerformer: { symbol: 'B', pnl: -40 } });
    expect(buildDays(['2026-12-22'], 1000, [trades[2]], [close], '2026-12-22')[0]).toMatchObject({ closingValue: 958, source: 'derived' });
  });
});

describe('the figures of all trades', () => {
  it('counts, averages and finds the longest losing run', () => {
    expect(tradeFigures([10, -5, -15, 0, -1, 30])).toEqual({ totalTrades: 6, winCount: 2, lossCount: 3, averageWin: 20, averageLoss: 7, expectancy: 3.17, longestLosingRun: 2 });
    expect(tradeFigures([])).toEqual({ totalTrades: 0, winCount: 0, lossCount: 0, averageWin: null, averageLoss: null, expectancy: null, longestLosingRun: 0 });
  });

  it('measures the deepest fall from an earlier high', () => {
    expect(largestFallPct(1000, [1100, 990, 1200, 1140])).toBe(-10);
    expect(largestFallPct(1000, [900])).toBe(-10);
    expect(largestFallPct(1000, [])).toBe(0);
  });
});

describe('the closes a fall is measured on', () => {
  it('leaves out a day that was worked out while positions were carried, and only that one', () => {
    const day = (closingValue: number, unrealizedPnl: number, source: 'snapshot' | 'derived') => ({ closingValue, unrealizedPnl, source });
    // 50,000 of open profit is missing from the day whose close was missed.
    expect(knownCloses([day(1_050_000, 50_000, 'snapshot'), day(1_000_000, 0, 'derived'), day(1_050_000, 50_000, 'snapshot')])).toEqual([1_050_000, 1_050_000]);
    expect(knownCloses([day(1_000_000, 0, 'derived'), day(990_000, 0, 'snapshot'), day(980_000, 0, 'derived')])).toEqual([1_000_000, 990_000, 980_000]);
  });
});
