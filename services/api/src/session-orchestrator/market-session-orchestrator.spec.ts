import { describe, expect, it, vi } from 'vitest';
import {
  expectedMcxPhase,
  expectedNsePhase,
  MarketSessionOrchestratorService,
} from './market-session-orchestrator.service';

describe('MarketSessionOrchestratorService (Phase 8)', () => {
  it('computes expected NSE and MCX phases across IST trading windows', () => {
    // Tuesday 2026-12-15 08:50 IST = 03:20 UTC -> PRE_MARKET for both NSE & MCX
    const preMarket = new Date('2026-12-15T03:20:00Z');
    expect(expectedNsePhase(preMarket)).toBe('PRE_MARKET');
    expect(expectedMcxPhase(preMarket)).toBe('PRE_MARKET');

    // 09:20 IST = 03:50 UTC -> MARKET_OPEN for NSE, ACTIVE_SESSION for MCX
    const open = new Date('2026-12-15T03:50:00Z');
    expect(expectedNsePhase(open)).toBe('MARKET_OPEN');
    expect(expectedMcxPhase(open)).toBe('ACTIVE_SESSION');

    // 15:25 IST = 09:55 UTC -> SQUARE_OFF_WINDOW for NSE
    const squareOff = new Date('2026-12-15T09:55:00Z');
    expect(expectedNsePhase(squareOff)).toBe('SQUARE_OFF_WINDOW');

    // 16:00 IST = 10:30 UTC -> POST_CLOSE for NSE
    const postClose = new Date('2026-12-15T10:30:00Z');
    expect(expectedNsePhase(postClose)).toBe('POST_CLOSE');

    // Sunday -> OFF_HOURS
    const sunday = new Date('2026-12-13T06:00:00Z');
    expect(expectedNsePhase(sunday)).toBe('OFF_HOURS');
    expect(expectedMcxPhase(sunday)).toBe('OFF_HOURS');
  });

  it('skips tick when instance does not hold the leader lease', async () => {
    const prisma = { marketSessionRun: { upsert: vi.fn() } };
    const leader = { register: vi.fn(), isLeader: vi.fn().mockReturnValue(false) };
    const svc = new MarketSessionOrchestratorService(
      prisma as never,
      leader as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const res = await svc.tick(new Date('2026-12-15T03:20:00Z'));
    expect(res.nsePhase).toBe('PRE_MARKET');
    expect(prisma.marketSessionRun.upsert).not.toHaveBeenCalled();
  });

  it('runs pre-market readiness probes, notifies on dead bridge, and records Notebook entry when leader', async () => {
    const prisma = {
      marketSessionRun: {
        upsert: vi.fn().mockResolvedValue({ id: 'run-nse', phase: 'OFF_HOURS', preMarketAt: null }),
        update: vi.fn().mockResolvedValue({}),
      },
      instrument: { count: vi.fn().mockResolvedValue(42) },
    };
    const leader = { register: vi.fn(), isLeader: vi.fn().mockReturnValue(true) };
    const notebook = { recordEntry: vi.fn().mockResolvedValue({}) };
    const learning = { runDailyCycle: vi.fn(), validatePending: vi.fn() };
    const connections = { list: vi.fn().mockResolvedValue([{ id: 'e1', status: 'failing', reason: 'timeout' }]) };
    const probes = {
      probe: vi.fn().mockImplementation(async (spec: { id: string }) =>
        spec.id === 'live-feed'
          ? { ok: false, detail: 'bridge unreachable' }
          : { ok: true, detail: 'healthy' },
      ),
    };
    const notifications = { broadcastAnnouncement: vi.fn().mockResolvedValue({ created: 1 }), createManyUnique: vi.fn().mockResolvedValue(1) };
    (prisma as any).user = { findMany: vi.fn().mockResolvedValue([{ id: 'operator-1' }]) };
    process.env.OPERATOR_ALERT_EMAILS = 'ops@example.com';

    const svc = new MarketSessionOrchestratorService(
      prisma as never,
      leader as never,
      notebook as never,
      learning as never,
      connections as never,
      probes as never,
      notifications as never,
    );

    const out = await svc.tick(new Date('2026-12-15T03:20:00Z'));
    expect(out.nsePhase).toBe('PRE_MARKET');
    expect(prisma.marketSessionRun.update).toHaveBeenCalled();
    expect(notebook.recordEntry).toHaveBeenCalledWith(
      expect.objectContaining({ subjectKey: 'session:2026-12-15:PRE_MARKET', status: 'degraded' }),
      expect.any(Date),
    );
    // Operators only: never a platform-wide broadcast to customers.
    expect(notifications.broadcastAnnouncement).not.toHaveBeenCalled();
    expect(notifications.createManyUnique).toHaveBeenCalledWith('operator-1', [
      expect.objectContaining({ dedupeKey: 'readiness:2026-12-15' }),
    ]);
    delete process.env.OPERATOR_ALERT_EMAILS;
  });

  it('executes EOD post-close sequence (reconcile -> learning -> validate -> DailyBrief -> LEARNING_COMPLETE)', async () => {
    const prisma = {
      marketSessionRun: {
        upsert: vi.fn().mockResolvedValue({ id: 'run-nse', phase: 'SQUARE_OFF_WINDOW', learningDoneAt: null, postCloseAt: null }),
        update: vi.fn().mockResolvedValue({}),
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const leader = { register: vi.fn(), isLeader: vi.fn().mockReturnValue(true) };
    const notebook = {
      reconcilePostHocOutcomes: vi.fn().mockResolvedValue({ reconciled: 3 }),
      buildDailyBrief: vi.fn().mockResolvedValue({ sessionDate: '2026-12-15' }),
    };
    const learning = {
      runDailyCycle: vi.fn().mockResolvedValue({ id: 'cycle-1' }),
      validatePending: vi.fn().mockResolvedValue({}),
    };

    const svc = new MarketSessionOrchestratorService(
      prisma as never,
      leader as never,
      notebook as never,
      learning as never,
      {} as never,
      {} as never,
    );

    await svc.tick(new Date('2026-12-15T10:30:00Z'));
    expect(notebook.reconcilePostHocOutcomes).toHaveBeenCalledWith('2026-12-15');
    expect(learning.runDailyCycle).toHaveBeenCalledTimes(1);
    expect(learning.validatePending).toHaveBeenCalledTimes(1);
    expect(notebook.buildDailyBrief).toHaveBeenCalledWith('2026-12-15', 'LEARNING_COMPLETE');
    // The mock upsert returns the same row for every venue, so MCX and BINANCE
    // updates follow NSE's; find NSE's completion rather than the last call.
    const finalUpdate = prisma.marketSessionRun.update.mock.calls
      .map((c: any[]) => c[0].data)
      .find((d: any) => d.phase === 'LEARNING_COMPLETE');
    expect(finalUpdate).toBeDefined();
    expect(finalUpdate.lastError).toBeNull();
  });
});
