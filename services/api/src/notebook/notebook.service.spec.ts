import { describe, expect, it, vi } from 'vitest';
import { istDateKey, NotebookService } from './notebook.service';

function makeMockPrisma() {
  return {
    intelligenceNotebookEntry: {
      upsert: vi.fn().mockImplementation(async (args) => ({ id: 'nb-1', ...args.create })),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    traderCeoDecision: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    executionLearningCycle: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    autonomousTrade: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    autonomousOutcome: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    executionJournal: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    autonomousScan: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    autonomousCandidate: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    sentinelObservation: {
      groupBy: vi.fn().mockResolvedValue([]),
    },
    executionEvaluationLog: {
      groupBy: vi.fn().mockResolvedValue([]),
    },
    marketSessionRun: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    dailyIntelligenceBrief: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockImplementation(async (args) => ({ id: 'brief-1', ...args.create })),
    },
  };
}

describe('NotebookService (Phase 6)', () => {
  it('computes IST date keys accurately across UTC boundaries', () => {
    // 2026-12-14 19:00 UTC === 2026-12-15 00:30 IST
    expect(istDateKey(new Date('2026-12-14T19:00:00Z'))).toBe('2026-12-15');
    // 2026-12-15 03:45 UTC === 2026-12-15 09:15 IST
    expect(istDateKey(new Date('2026-12-15T03:45:00Z'))).toBe('2026-12-15');
  });

  it('records CEO decisions idempotently using append-only update:{} upsert', async () => {
    const prisma = makeMockPrisma();
    const svc = new NotebookService(prisma as never);

    await svc.recordFromCeoDecision({
      decisionId: 'dec-1',
      path: 'B',
      symbol: 'NIFTY',
      setupName: 'ORB',
      candidateId: 'cand-1',
      draft: {
        verdict: 'TRADE',
        mode: 'active',
        supporting: 3,
        opposing: 1,
        risk: 'NORMAL',
        summary: 'Bullish breakout above ORB high.',
        reasons: ['ORB confirmed', 'Volume above 1.4x'],
        contributors: [{ id: 'strategy-core', confidence: 0.78, stance: 'support', reason: 'Strong breakout' }],
        conflicts: [],
      } as never,
      now: new Date('2026-12-15T04:00:00Z'),
    });

    expect(prisma.intelligenceNotebookEntry.upsert).toHaveBeenCalledTimes(1);
    const call = prisma.intelligenceNotebookEntry.upsert.mock.calls[0][0];
    expect(call.where).toEqual({ subjectKey: 'ceo:dec-1' });
    expect(call.update).toEqual({});
    expect(call.create.confidence).toBe(0.78);
    expect(call.create.recommendation).toBe('TRADE');
    expect(call.create.sessionDate).toBe('2026-12-15');
  });

  it('reconciles withheld STOP_HIT counterfactual as AVOIDED_LOSS and closed trade as TARGET_HIT without mutating decision fields', async () => {
    const prisma = makeMockPrisma();
    prisma.intelligenceNotebookEntry.findMany.mockResolvedValue([
      { id: 'nb-wait', linkedDecisionId: 'dec-wait', linkedTradeId: null, evaluatedAt: null, outcomeStatus: null },
      { id: 'nb-trade', linkedDecisionId: 'dec-trade', linkedTradeId: null, evaluatedAt: null, outcomeStatus: null },
    ]);
    prisma.traderCeoDecision.findMany.mockResolvedValue([
      { id: 'dec-wait', candidateId: 'cand-wait', intentId: null, verdict: 'WAIT' },
      { id: 'dec-trade', candidateId: 'cand-trade', intentId: null, verdict: 'TRADE' },
    ]);
    prisma.autonomousTrade.findMany.mockResolvedValue([
      {
        id: 'trade-1',
        candidateId: 'cand-trade',
        positionStatus: 'CLOSED',
        realizedR: 1.85,
        realizedPnl: 4200,
        mfeR: 2.1,
        maeR: -0.3,
        exitReason: 'TARGET',
        exitAt: new Date('2026-12-15T07:00:00Z'),
      },
    ]);
    prisma.autonomousOutcome.findMany.mockResolvedValue([
      { candidateId: 'cand-wait', status: 'STOP_HIT', actualR: -1.0, mfeR: 0.2, maeR: -1.1, wouldHaveHitTarget: false, resolvedAt: new Date('2026-12-15T06:00:00Z') },
    ]);

    const svc = new NotebookService(prisma as never);
    const res = await svc.reconcilePostHocOutcomes('2026-12-15');

    expect(res.reconciled).toBe(2);
    expect(prisma.intelligenceNotebookEntry.update).toHaveBeenCalledTimes(2);
    const waitUpdate = prisma.intelligenceNotebookEntry.update.mock.calls.find((c) => c[0].where.id === 'nb-wait')?.[0].data;
    const tradeUpdate = prisma.intelligenceNotebookEntry.update.mock.calls.find((c) => c[0].where.id === 'nb-trade')?.[0].data;

    expect(waitUpdate.outcomeStatus).toBe('AVOIDED_LOSS');
    expect(waitUpdate.summary).toBeUndefined();
    expect(waitUpdate.reasoning).toBeUndefined();

    expect(tradeUpdate.outcomeStatus).toBe('TARGET_HIT');
    expect(tradeUpdate.linkedTradeId).toBe('trade-1');
    expect(tradeUpdate.realizedR).toBe(1.85);
  });

  it('builds consolidated DailyIntelligenceBrief with all 9 sections', async () => {
    const prisma = makeMockPrisma();
    prisma.autonomousScan.findMany.mockResolvedValue([
      { symbol: 'NIFTY', venue: 'NSE', regime: 'TRENDING_BULL', candidateCount: 2, acceptedCount: 1, lastPrice: 24500, signalBarAt: new Date() },
    ]);
    prisma.traderCeoDecision.findMany.mockResolvedValue([
      {
        id: 'd1', symbol: 'NIFTY', setupName: 'ORB', verdict: 'WAIT', summary: 'Conflict between strategy and news',
        supporting: 2, opposing: 1, conflicts: [{ agents: ['strategy-core', 'news'] }], decidedAt: new Date(), candidateId: 'c1',
      },
    ]);
    prisma.autonomousCandidate.findMany.mockResolvedValue([
      { id: 'c1', accepted: false, refusedBy: 'risk-gate', refusalDetail: 'Max daily risk' },
      { id: 'c2', accepted: true, refusedBy: null, refusalDetail: null },
    ]);
    prisma.executionLearningCycle.findMany.mockResolvedValue([
      { id: 'lc1', agent: 'paper-exec', tradesAnalysed: 2, wins: 1, losses: 1, observations: [], report: 'Sample EOD learning report', metrics: {}, createdAt: new Date() },
    ]);

    const svc = new NotebookService(prisma as never);
    const brief = await svc.buildDailyBrief('2026-12-15', 'POST_CLOSE');

    expect(brief.sessionDate).toBe('2026-12-15');
    expect(brief.phaseReached).toBe('POST_CLOSE');
    expect(brief.marketNarrative).toContain('NIFTY');
    expect(brief.opportunitiesIdentified).toBe(1);
    expect(brief.waitCount).toBe(1);
    expect(prisma.dailyIntelligenceBrief.upsert).toHaveBeenCalledTimes(1);
  });
});
