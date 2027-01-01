import { describe, expect, it } from 'vitest';
import { analyse } from './backtest-analysis.service';
import type { BacktestMetrics } from './backtest-metrics';

const base = (over: Partial<BacktestMetrics> = {}): BacktestMetrics => ({
  initialCapital: 100_000,
  finalCapital: 100_000,
  totalPnl: 0,
  totalReturnPct: 0,
  cagrPct: null,
  totalTrades: 0,
  winningTrades: 0,
  losingTrades: 0,
  breakEvenTrades: 0,
  winRatePct: null,
  averageWin: null,
  averageLoss: null,
  profitFactor: null,
  expectancy: null,
  largestWin: null,
  largestLoss: null,
  riskReward: null,
  averageHoldingSeconds: null,
  maxDrawdownPct: 0,
  maxDrawdownAmount: 0,
  maxDrawdownDays: 0,
  volatilityPct: null,
  sharpe: null,
  sortino: null,
  totalFees: 0,
  totalSlippage: 0,
  averageSlippage: 0,
  rejectedSignals: 0,
  skippedSignals: 0,
  exposurePct: 0,
  exitReasons: {},
  regimePerformance: [],
  refusalReasons: {},
  suppressed: [],
  ...over,
});

describe('deterministic backtest analysis', () => {
  it('says there is nothing to characterise when no trade was made', () => {
    const out = analyse(base());
    expect(out.caveats[0]).toMatch(/no trades/);
    expect(out.strengths).toEqual([]);
  });

  it('warns when the sample is too small, and names the metrics a finding rests on', () => {
    const out = analyse(base({ totalTrades: 8, winningTrades: 5, losingTrades: 3, winRatePct: 62.5, totalReturnPct: 4, maxDrawdownPct: 3 }));
    expect(out.caveats.some((c) => /Only 8 trades/.test(c))).toBe(true);
    for (const finding of [...out.strengths, ...out.weaknesses, ...out.failurePatterns, ...out.conditions, ...out.consistency]) {
      expect(finding.basis.length).toBeGreaterThan(0);
    }
  });
});
