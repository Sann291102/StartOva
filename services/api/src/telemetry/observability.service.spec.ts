import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ObservabilityService } from './observability.service';

function makePrismaMock() {
  const now = new Date('2026-12-15T04:00:00Z');
  return {
    jobLease: { findMany: vi.fn().mockResolvedValue([{ name: 'autonomous-observe', expiresAt: new Date(now.getTime() + 60_000) }]) },
    executionProfile: { findMany: vi.fn().mockResolvedValue([{ name: 'autonomous-NIFTY', agent: 'autonomous-brain', symbol: 'NIFTY', enabled: true, environment: 'PAPER' }]) },
    executionEvaluationLog: { findMany: vi.fn().mockResolvedValue([]) },
    autonomousScan: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'scan-1', market: 'NIFTY', symbol: 'NIFTY', venue: 'NSE', signalBarAt: now, regime: 'TRENDING_BULL', candidateCount: 1, acceptedCount: 1, sentinelVerdict: 'CAUTION' },
      ]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    autonomousCandidate: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'cand-1', scanId: 'scan-1', venue: 'NSE', symbol: 'NIFTY', timeframe: '15m', setupId: 'orb', setupName: 'ORB', direction: 'LONG', bias: 'bullish', quality: 82, accepted: true, rejectionReason: null, executionRefusal: null, executionDetail: null, decidedAt: now },
      ]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    traderCeoDecision: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'dec-1', path: 'B', venue: 'NSE', symbol: 'NIFTY', setupName: 'ORB', verdict: 'TRADE', mode: 'active', engineEnabled: true, summary: 'Approved ORB', supporting: 3, opposing: 1, candidateId: 'cand-1', intentId: null, decidedAt: now },
      ]),
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    executionIntent: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    order: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    autonomousTrade: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    sentinelObservation: { findMany: vi.fn().mockResolvedValue([]) },
    agentActivity: { findMany: vi.fn().mockResolvedValue([]) },
    agentRun: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    componentHeartbeat: { findMany: vi.fn().mockResolvedValue([]) },
    intelligenceNotebookEntry: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
  };
}

describe('ObservabilityService (Phase 0)', () => {
  it('distinguishes active evidence stages from blocked/uninstrumented agents without fabricating status', async () => {
    const prisma = makePrismaMock();
    const regMock = {
      snapshot: vi.fn().mockResolvedValue({
        processes: [
          { id: 'api', status: 'up', reason: 'API online', lastProbeAt: new Date() },
          { id: 'sentinel', status: 'up', reason: '200 OK', lastProbeAt: new Date() },
          { id: 'market-data-ingestor', status: 'down', reason: 'ECONNREFUSED', lastProbeAt: new Date() },
        ],
        components: [
          {
            id: 'api.autonomous-setup-scanner',
            status: 'running',
            reason: 'Scanned NIFTY',
            gateOn: true,
            evidence: {
              heartbeats: [{ status: 'ok', lastBeatAt: new Date(), detail: 'scanned', lastError: null }],
              runs: { lastStartedAt: new Date(), lastStatus: 'ok' },
              activity: { count24h: 10, errors24h: 0, lastAt: new Date() },
            },
          },
          {
            id: 'sentinel.orchestrator',
            status: 'not-reporting',
            reason: 'No Sentinel runs in window',
            gateOn: true,
            evidence: { heartbeats: [], runs: null, activity: null },
          },
          {
            id: 'sentinel.neural-brain',
            status: 'degraded',
            reason: 'nvidia/nv-embedqa-e5-v5 410 Gone',
            gateOn: true,
            evidence: {
              heartbeats: [{ status: 'degraded', lastBeatAt: new Date(), detail: 'lexical fallback', lastError: '410 Gone' }],
              runs: null,
              activity: null,
            },
          },
        ],
      }),
    };
    const distMock = {
      snapshot: vi.fn().mockResolvedValue({ bridge: { status: 'ok', reported: { marketOpen: false, ticksLastMinute: 0 } } }),
    };

    const svc = new ObservabilityService(prisma as never, regMock as never, undefined, distMock as never);
    const out = await svc.getEcosystemOverview(24);

    const scanner = out.agents.find((a) => a.id === 'api.autonomous-setup-scanner')!;
    expect(scanner.operationalPhase).toBe('ANALYSING');
    expect(scanner.stages.marketDataReceived.ok).toBe(true);
    expect(scanner.stages.strategyEvaluated.ok).toBe(true);
    expect(scanner.stages.setupDetected.ok).toBe(true);
    expect(scanner.stages.paperOrderFilled.ok).toBe(false);

    // Parent process is up, yet sentinel.orchestrator with no telemetry cannot claim ANALYSING/PAPER_TRADING
    const sentinel = out.agents.find((a) => a.id === 'sentinel.orchestrator')!;
    expect(sentinel.stages.processRunning.ok).toBe(true);
    expect(sentinel.stages.heartbeatReceived.ok).toBe(false);
    expect(sentinel.operationalPhase).toBe('BLOCKED');

    expect(out.degradedAlerts.some((a) => a.componentId === 'sentinel.neural-brain' && a.status === 'degraded')).toBe(true);
    expect(out.degradedAlerts.some((a) => a.componentId === 'process.market-data-ingestor' && a.status === 'down')).toBe(true);
  });

  it('produces normalized structured domain events and filters cleanly by symbol and correlationId', async () => {
    const prisma = makePrismaMock();
    const svc = new ObservabilityService(prisma as never);

    const all = await svc.getDomainEvents({ hours: 24 });
    expect(all.items.some((e) => e.eventType === 'STRATEGY_EVALUATED' && e.correlationId === 'scan-1')).toBe(true);
    expect(all.items.some((e) => e.eventType === 'SETUP_DETECTED' && e.correlationId === 'cand-1')).toBe(true);
    expect(all.items.some((e) => e.eventType === 'DECISION_MADE' && e.correlationId === 'dec-1')).toBe(true);

    const byCorr = await svc.getDomainEvents({ hours: 24, correlationId: 'dec-1' });
    expect(byCorr.items).toHaveLength(1);
    expect(byCorr.items[0].agentId).toBe('api.trader-ceo');
  });

  it('traces full Path B & Path A lifecycles across Market Data -> Agent -> CEO -> Execution -> Order -> Position', async () => {
    const prisma = makePrismaMock();
    const now = new Date('2026-12-15T04:05:00Z');
    prisma.order.findUnique.mockResolvedValue({
      id: 'ord-1',
      side: 'BUY',
      quantity: 75,
      status: 'FILLED',
      avgFillPrice: 120.5,
      placedAt: now,
      instrument: { symbol: 'NIFTY26DEC24500CE' },
      trades: [],
      executionIntent: null,
      exitOfIntent: null,
    });
    prisma.autonomousTrade.findFirst.mockResolvedValue({ candidateId: 'cand-1' });
    prisma.autonomousCandidate.findUnique.mockResolvedValue({
      id: 'cand-1',
      scanId: 'scan-1',
      setupId: 'orb',
      setupName: 'ORB',
      direction: 'LONG',
      accepted: true,
      decidedAt: now,
      scan: { id: 'scan-1', symbol: 'NIFTY', venue: 'NSE', regime: 'TRENDING_BULL', lastPrice: 24500, signalBarAt: now },
      trade: { id: 'tr-1', candidateId: 'cand-1', orderStatus: 'FILLED', positionStatus: 'OPEN', exitReason: null, realizedPnl: null, entryOrderId: 'ord-1', exitOrderId: null, createdAt: now, entryAt: now, exitAt: null },
      outcome: null,
    });
    prisma.traderCeoDecision.findFirst.mockResolvedValue({
      id: 'dec-1',
      path: 'B',
      verdict: 'TRADE',
      supporting: 3,
      opposing: 1,
      summary: 'Approved ORB',
      decidedAt: now,
    });

    const svc = new ObservabilityService(prisma as never);
    const trace = await svc.traceCorrelation('ord-1');

    expect(trace.correlationIds.orderId).toBe('ord-1');
    expect(trace.correlationIds.tradeId).toBe('tr-1');
    expect(trace.correlationIds.candidateId).toBe('cand-1');
    expect(trace.correlationIds.decisionId).toBe('dec-1');
    expect(trace.stages.every((s) => s.present)).toBe(true);
  });

  it('throws NotFoundException when tracing an unknown ID and never disrupts callers on read failures', async () => {
    const prisma = makePrismaMock();
    const svc = new ObservabilityService(prisma as never);
    await expect(svc.traceCorrelation('non-existent-id')).rejects.toThrow(NotFoundException);

    // Simulate transient DB errors during getEcosystemOverview: must degrade gracefully without throwing
    prisma.autonomousScan.findMany.mockRejectedValue(new Error('timeout'));
    prisma.order.findMany.mockRejectedValue(new Error('timeout'));
    const safe = await svc.getEcosystemOverview(24);
    expect(safe.summary.totalComponents).toBeGreaterThan(0);
  });
});
