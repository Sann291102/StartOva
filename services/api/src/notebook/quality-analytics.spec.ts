import { describe, expect, it, vi } from 'vitest';
import { QualityAnalyticsService } from './quality-analytics.service';

describe('QualityAnalyticsService (Phase 9)', () => {
  it('computes precision, false-positive rate, missed opportunities, avoided losses, strategy attribution, and Brier calibration score', async () => {
    const prisma = {
      traderCeoDecision: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'd1', symbol: 'NIFTY', setupId: 'orb', setupName: 'ORB', verdict: 'TRADE', contributors: [], decidedAt: new Date(), candidateId: 'c1' },
          { id: 'd2', symbol: 'NIFTY', setupId: 'orb', setupName: 'ORB', verdict: 'WAIT', contributors: [], decidedAt: new Date(), candidateId: 'c2' },
          { id: 'd3', symbol: 'BANKNIFTY', setupId: 'vwap', setupName: 'VWAP', verdict: 'REJECT', contributors: [], decidedAt: new Date(), candidateId: 'c3' },
        ]),
      },
      autonomousOutcome: {
        findMany: vi.fn().mockResolvedValue([
          { candidateId: 'c2', status: 'TARGET_HIT', wouldHaveHitTarget: true, candidate: { symbol: 'NIFTY', setupId: 'orb', accepted: false } },
          { candidateId: 'c3', status: 'STOP_HIT', wouldHaveHitTarget: false, candidate: { symbol: 'BANKNIFTY', setupId: 'vwap', accepted: false } },
        ]),
      },
      autonomousTrade: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 't1',
            realizedR: 2.0,
            realizedPnl: 5000,
            mfeR: 2.3,
            maeR: -0.2,
            positionStatus: 'CLOSED',
            candidate: { setupId: 'orb', setupName: 'ORB', regime: 'TRENDING_BULL', quality: 80 },
          },
          {
            id: 't2',
            realizedR: -1.0,
            realizedPnl: -2500,
            mfeR: 0.4,
            maeR: -1.0,
            positionStatus: 'CLOSED',
            candidate: { setupId: 'orb', setupName: 'ORB', regime: 'TRENDING_BULL', quality: 70 },
          },
        ]),
      },
      autonomousScan: {
        findMany: vi.fn().mockResolvedValue([
          { symbol: 'NIFTY', candidateCount: 4, acceptedCount: 2, sentinelVerdict: 'CAUTION', agreement: 'PARTIAL' },
        ]),
      },
      aiCallLog: {
        groupBy: vi.fn().mockResolvedValue([
          {
            system: 'sentinel',
            agent: 'strategy-core',
            status: 'ok',
            _count: { _all: 10 },
            _sum: { costUsd: 0.12, promptTokens: 1000, completionTokens: 300 },
            _avg: { latencyMs: 420 },
          },
        ]),
      },
    };

    const svc = new QualityAnalyticsService(prisma as never);
    const report = await svc.report(30);

    expect(report.findings.scans).toBe(1);
    expect(report.findings.ceoVerdicts.TRADE).toBe(1);
    expect(report.findings.ceoVerdicts.WAIT).toBe(1);
    expect(report.findings.ceoVerdicts.REJECT).toBe(1);

    expect(report.outcomes.closedTrades).toBe(2);
    expect(report.outcomes.wins).toBe(1);
    expect(report.outcomes.losses).toBe(1);
    expect(report.outcomes.falsePositives).toBe(1);
    expect(report.outcomes.falsePositiveRate).toBe(0.5);
    expect(report.outcomes.missedOpportunities).toBe(1);
    expect(report.outcomes.avoidedLosses).toBe(1);
    expect(report.outcomes.totalR).toBe(1.0);
    expect(report.outcomes.totalPnl).toBe(2500);

    expect(report.strategyAttribution).toHaveLength(1);
    expect(report.strategyAttribution[0].setupId).toBe('orb');
    expect(report.strategyAttribution[0].winRate).toBe(0.5);

    // Brier score for preds [0.80 -> obs 1] (0.04) and [0.70 -> obs 0] (0.49) = 0.265
    expect(report.confidenceCalibration.sample).toBe(2);
    expect(report.confidenceCalibration.brierScore).toBeCloseTo(0.265, 3);
    expect(report.llmCostAndLatency).toHaveLength(1);
  });
});
