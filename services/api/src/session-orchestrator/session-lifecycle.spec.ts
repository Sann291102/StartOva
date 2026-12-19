import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { componentById, type ComponentSpec } from '@startova/ai-core';
import { DhanAuthService } from '../broker/dhan-auth.service';
import { BrainObserverService, observedSymbols } from '../autonomous/brain-observer.service';
import { deriveStatus, type ComponentEvidence } from '../registry/component-status';
import {
  MarketSessionOrchestratorService,
  expectedMcxPhase,
  expectedNsePhase,
} from './market-session-orchestrator.service';

function ist(dateKey: string, hh: number, mm: number, ss = 0): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh - 5, mm - 30, ss));
}

function makeOrchestrator(opts: {
  isLeader?: boolean;
  authenticated?: boolean;
  dataPlan?: string;
} = {}) {
  const upserts = new Map<string, Record<string, any>>();
  const prisma = {
    marketSessionRun: {
      upsert: vi.fn(async ({ where, create }: any) => {
        const key = `${where.sessionDate_venue.sessionDate}:${where.sessionDate_venue.venue}`;
        if (!upserts.has(key)) {
          upserts.set(key, {
            id: `run-${key}`,
            sessionDate: create.sessionDate,
            venue: create.venue,
            phase: 'OFF_HOURS',
            preMarketAt: null,
            marketOpenAt: null,
            squareOffAt: null,
            postCloseAt: null,
            learningDoneAt: null,
          });
        }
        return upserts.get(key);
      }),
      update: vi.fn(async ({ where, data }: any) => {
        for (const row of upserts.values()) {
          if (row.id === where.id) Object.assign(row, data);
        }
      }),
      findMany: vi.fn(async () => Array.from(upserts.values())),
      // Just enough of Prisma's filter for the missed-post-close query.
      findFirst: vi.fn(async ({ where }: any) => {
        const rows = Array.from(upserts.values())
          .filter((r) => r.venue === where.venue)
          .filter((r) => r.sessionDate < where.sessionDate.lt && r.sessionDate >= where.sessionDate.gte)
          .filter((r) => r.marketOpenAt !== null && r.learningDoneAt === null)
          .sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1));
        return rows[0] ?? null;
      }),
    },
    dailyIntelligenceBrief: { findUnique: vi.fn(async () => null) },
    autonomousTrade: { count: vi.fn(async () => 0) },
    executionPosition: { count: vi.fn(async () => 0) },
    instrument: { count: vi.fn(async () => 588) },
  };
  const leader = {
    register: vi.fn(),
    isLeader: vi.fn(() => opts.isLeader ?? true),
  };
  const notebook = {
    recordEntry: vi.fn(async () => ({})),
    reconcilePostHocOutcomes: vi.fn(async () => ({ reconciled: 2 })),
    buildDailyBrief: vi.fn(async () => ({})),
  };
  const learning = {
    runDailyCycle: vi.fn(async () => ({ cycles: [{ candidates: 0 }] })),
    validatePending: vi.fn(async () => ({ validated: 0, rejected: 0, inconclusive: 0 })),
  };
  const connections = { list: vi.fn(async () => []) };
  const probes = {
    probe: vi.fn(async () => ({ ok: true, latencyMs: 12, detail: '200 OK' })),
  };
  const dhanAuth = {
    verifyProfileAndEntitlements: vi.fn(async () => ({
      checkedAt: new Date().toISOString(),
      authenticated: opts.authenticated ?? true,
      dataEntitled: (opts.dataPlan ?? 'Active') === 'Active',
      dataPlan: opts.dataPlan ?? 'Active',
      dataValidity: '2027-01-08 23:59:59.0',
      activeSegments: ['E', 'D', 'C', 'M'],
      tokenExpiresAtIso: '2026-12-16T00:00:00Z',
      remainingMinutes: 400,
      renewed: false,
      needsConsentLogin: opts.authenticated === false,
      source: 'env',
      reason: opts.authenticated === false ? 'Dhan authentication failed (401)' : 'Authenticated',
    })),
  };
  const emittedSessions: unknown[] = [];
  const telemetry = {
    bus: {
      emit: vi.fn((event: string, payload: unknown) => {
        if (event === 'session') emittedSessions.push(payload);
      }),
    },
  };

  const svc = new MarketSessionOrchestratorService(
    prisma as never,
    leader as never,
    notebook as never,
    learning as never,
    connections as never,
    probes as never,
    undefined,
    dhanAuth as never,
    undefined,
    telemetry as never,
  );
  // Prevent localhost network probe inside unit test
  vi.spyOn(svc as never, 'fetchBridgeJson' as never).mockResolvedValue({
    universe: { stocks: 211, etfs: 368, commodities: 6 },
    indices: [{ symbol: 'NIFTY', previousClose: 25963.35, ltp: 25963.35, updatedAt: new Date().toISOString() }],
  } as never);

  return { svc, prisma, leader, notebook, learning, dhanAuth, emittedSessions, upserts };
}

describe('Phase 6 — Deterministic Session Lifecycle & Indian Scope Validation', () => {
  const prevClient = process.env.DHAN_CLIENT_ID;
  const prevTok = process.env.DHAN_ACCESS_TOKEN;

  beforeEach(() => {
    process.env.DHAN_CLIENT_ID = '110011';
    process.env.DHAN_ACCESS_TOKEN = 'dummy-test-token';
  });

  afterEach(() => {
    if (prevClient === undefined) delete process.env.DHAN_CLIENT_ID;
    else process.env.DHAN_CLIENT_ID = prevClient;
    if (prevTok === undefined) delete process.env.DHAN_ACCESS_TOKEN;
    else process.env.DHAN_ACCESS_TOKEN = prevTok;
  });

  it('keeps before-08:30 dormant, runs 08:30 warm-up, tracks 09:00..09:14 pre-open sub-phases, opens at 09:15, and runs EOD once after close', async () => {
    const day = '2026-12-15'; // Tuesday
    const h = makeOrchestrator();

    // 1. 07:30 IST -> OFF_HOURS
    const early = await h.svc.tick(ist(day, 7, 30));
    expect(early.nsePhase).toBe('OFF_HOURS');
    expect(h.dhanAuth.verifyProfileAndEntitlements).not.toHaveBeenCalled();

    // 2. 08:35 IST -> PRE_MARKET warm-up executes Dhan auth + readiness checks
    const warmup = await h.svc.tick(ist(day, 8, 35));
    expect(warmup.nsePhase).toBe('PRE_MARKET');
    expect(h.dhanAuth.verifyProfileAndEntitlements).toHaveBeenCalledOnce();

    // 3 & 4. 09:00 -> 09:14 pre-open sub-phases record once per sub-phase with honest unavailability
    await h.svc.tick(ist(day, 9, 1));
    await h.svc.tick(ist(day, 9, 2)); // same ORDER_ENTRY sub-phase does NOT duplicate notebook write
    await h.svc.tick(ist(day, 9, 6));
    await h.svc.tick(ist(day, 9, 11));
    await h.svc.tick(ist(day, 9, 13));
    const statusAtPreOpen = await h.svc.status(ist(day, 9, 13));
    expect(statusAtPreOpen.indianSession.state).toBe('PRE_OPEN');
    expect(statusAtPreOpen.indianSession.preOpenSubPhase).toBe('BUFFER_OPENING_MAP');
    expect(statusAtPreOpen.preOpenSnapshot?.indicativeOrderBook.available).toBe(false);
    expect(statusAtPreOpen.preOpenSnapshot?.indicativeOrderBook.fieldsUnavailable).toContain('IEP');

    // 5. 09:15 IST -> MARKET_OPEN / OPENING -> 09:30 ACTIVE_SESSION / ACTIVE_MARKET
    expect((await h.svc.tick(ist(day, 9, 15))).nsePhase).toBe('MARKET_OPEN');
    expect((await h.svc.tick(ist(day, 10, 0))).nsePhase).toBe('ACTIVE_SESSION');
    expect((await h.svc.status(ist(day, 10, 0))).indianSession.state).toBe('ACTIVE_MARKET');

    // 9. 15:35 IST -> POST_CLOSE runs EOD jobs strictly once; second tick stays LEARNING_COMPLETE
    expect((await h.svc.tick(ist(day, 15, 35))).nsePhase).toBe('POST_CLOSE');
    expect(h.learning.runDailyCycle).toHaveBeenCalledTimes(1);
    expect(h.notebook.reconcilePostHocOutcomes).toHaveBeenCalledTimes(1);
    expect(h.notebook.buildDailyBrief).toHaveBeenCalledTimes(1);

    await h.svc.tick(ist(day, 15, 45));
    expect(h.learning.runDailyCycle).toHaveBeenCalledTimes(1);
    const afterEod = await h.svc.status(ist(day, 15, 45));
    expect(afterEod.indianSession.state).toBe('DORMANT_MARKET_CLOSED');
  });

  it('recovers a post-close that never ran, once, outside market hours, without touching orders', async () => {
    const h = makeOrchestrator();
    // 16 Dec: the session opened and reached square-off, then the stack stopped
    // at 15:27 before the 15:31 post-close (exactly what happened).
    await h.svc.tick(ist('2026-12-16', 9, 20));
    await h.svc.tick(ist('2026-12-16', 15, 20));
    const stuck = h.upserts.get('2026-12-16:NSE')!;
    expect(stuck.phase).toBe('SQUARE_OFF_WINDOW');
    expect(stuck.learningDoneAt).toBeNull();

    // Next morning, during market hours: no catch-up competes with live work.
    await h.svc.tick(ist('2026-12-17', 10, 0));
    expect(h.upserts.get('2026-12-16:NSE')!.learningDoneAt).toBeNull();
    expect(h.learning.runDailyCycle).not.toHaveBeenCalled();

    // After today's close the missed day is caught up, scoped to ITS date.
    await h.svc.tick(ist('2026-12-17', 15, 45));
    const recovered = h.upserts.get('2026-12-16:NSE')!;
    expect(recovered.phase).toBe('LEARNING_COMPLETE');
    expect(recovered.learningDoneAt).not.toBeNull();
    expect(recovered.diagnostics).toMatchObject({ recovered: true, recoveredFromPhase: 'SQUARE_OFF_WINDOW' });
    expect(h.learning.runDailyCycle).toHaveBeenCalledWith(expect.objectContaining({ sessionDate: '2026-12-16' }));
    expect(h.notebook.buildDailyBrief).toHaveBeenCalledWith('2026-12-16', 'LEARNING_COMPLETE');

    // Idempotent: a later tick does not run it again.
    const calls = h.learning.runDailyCycle.mock.calls.filter(([a]: any[]) => a.sessionDate === '2026-12-16').length;
    await h.svc.tick(ist('2026-12-17', 16, 0));
    expect(h.learning.runDailyCycle.mock.calls.filter(([a]: any[]) => a.sessionDate === '2026-12-16').length).toBe(calls);

    // The recovery path reads trade counts at most; it never writes trading state.
    expect((h.prisma as any).autonomousTrade.create).toBeUndefined();
    expect((h.prisma as any).order).toBeUndefined();
  });

  it('does not invent a post-close for a day whose session never opened', async () => {
    const h = makeOrchestrator();
    await h.svc.tick(ist('2026-12-16', 7, 0)); // row created, market never opened
    await h.svc.tick(ist('2026-12-17', 16, 0));
    expect(h.learning.runDailyCycle).not.toHaveBeenCalledWith(expect.objectContaining({ sessionDate: '2026-12-16' }));
  });

  it('runs a late, marked readiness check when the process starts after the pre-market window', async () => {
    const h = makeOrchestrator();
    await h.svc.tick(ist('2026-12-17', 9, 40));
    const row = h.upserts.get('2026-12-17:NSE')!;
    expect(row.preMarketAt).not.toBeNull();
    expect(row.readinessReport).toMatchObject({ late: true, ok: true });
    expect(h.dhanAuth.verifyProfileAndEntitlements).toHaveBeenCalledTimes(1);
    await h.svc.tick(ist('2026-12-17', 9, 41));
    expect(h.dhanAuth.verifyProfileAndEntitlements).toHaveBeenCalledTimes(1);
  });

  it('keeps holiday sessions OFF_HOURS for both NSE and MCX and skips duplicate work when leader=false', async () => {
    const holiday = '2026-12-25'; // Christmas Friday
    expect(expectedNsePhase(ist(holiday, 11, 0))).toBe('OFF_HOURS');
    expect(expectedMcxPhase(ist(holiday, 11, 0))).toBe('OFF_HOURS');

    const replica = makeOrchestrator({ isLeader: false });
    await replica.svc.tick(ist('2026-12-15', 8, 35));
    expect(replica.prisma.marketSessionRun.upsert).not.toHaveBeenCalled();
    expect(replica.dhanAuth.verifyProfileAndEntitlements).not.toHaveBeenCalled();
  });

  it('handles expired Dhan tokens, inactive Data API plans, and active token auto-renewal cleanly', async () => {
    const prismaStub = {
      brokerCredential: {
        findFirst: vi.fn(async () => null),
        update: vi.fn(async () => null),
      },
    };
    const auth = new DhanAuthService(prismaStub as never);

    // 10. Expired Dhan token (HTTP 401)
    const expired = await auth.verifyProfileAndEntitlements({
      fetcher: vi.fn(async () => new Response(JSON.stringify({ errorMessage: 'Invalid or expired access token' }), { status: 401 })) as unknown as typeof fetch,
    });
    expect(expired.authenticated).toBe(false);
    expect(expired.needsConsentLogin).toBe(true);
    expect(expired.reason).toContain('401');

    // 11. Valid auth, missing Data API entitlement
    const noData = await auth.verifyProfileAndEntitlements({
      fetcher: vi.fn(async () =>
        new Response(
          JSON.stringify({ tokenValidity: '16/12/2026 01:53', dataPlan: 'Inactive', activeSegment: 'E, D' }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch,
    });
    expect(noData.authenticated).toBe(true);
    expect(noData.dataEntitled).toBe(false);

    // An env token near expiry is NOT renewed in-process: a renewal could only
    // live in this process's memory, splitting the API from the live-feed
    // bridge. The operator renews it with `npm run dhan:login`.
    const soonIst = new Date(Date.now() + 30 * 60_000);
    const istShift = new Date(soonIst.getTime() + 330 * 60_000);
    const stamp = `${String(istShift.getUTCDate()).padStart(2, '0')}/${String(istShift.getUTCMonth() + 1).padStart(2, '0')}/${istShift.getUTCFullYear()} ${String(istShift.getUTCHours()).padStart(2, '0')}:${String(istShift.getUTCMinutes()).padStart(2, '0')}`;
    const fetcher = vi.fn(async (url: string) => {
      if (String(url).includes('/profile')) {
        return new Response(JSON.stringify({ tokenValidity: stamp, dataPlan: 'Active', activeSegment: 'E, D' }), { status: 200 });
      }
      return new Response(JSON.stringify({ accessToken: 'renewed-jwt', expiryTime: '17/12/2026 05:30' }), { status: 200 });
    });
    const renewed = await auth.verifyProfileAndEntitlements({ renewWithinMinutes: 120, fetcher: fetcher as unknown as typeof fetch });
    expect(renewed.renewed).toBe(false);
    expect(renewed.authenticated).toBe(true);
    expect(process.env.DHAN_ACCESS_TOKEN).toBe('dummy-test-token');
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('RenewToken'))).toBe(false);
  });

  it('prevents BrainObserverService from scanning BTCUSDT/GOLD or running outside Indian trading hours', async () => {
    // 15. BTCUSDT and GOLD excluded from autonomous universe
    expect(observedSymbols()).toEqual(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']);

    const scanAll = vi.fn(async (_symbols: string[], _now?: Date) => []);
    const observer = new BrainObserverService(
      { scanAll } as never,
      { record: vi.fn(), findCandidateId: vi.fn() } as never,
      { resolvePending: vi.fn(async () => ({ examined: 0, resolved: 0, stillOpen: 0 })) } as never,
      { attach: vi.fn() } as never,
      { execute: vi.fn() } as never,
      { manageAll: vi.fn(async () => ({ evaluated: 0, trailed: 0, exited: 0, held: 0, errors: 0 })) } as never,
      { register: vi.fn(), isLeader: () => true } as never,
      { mode: () => 'shadow', deliberate: vi.fn() } as never,
    );

    // 7 & 8. Holiday & post-close do NOT call scanAll
    await observer.observeTick(ist('2026-12-25', 11, 0)); // Christmas holiday
    await observer.observeTick(ist('2026-12-15', 20, 0)); // Night closed
    await observer.observeTick(ist('2026-12-15', 9, 5)); // Pre-open
    expect(scanAll).not.toHaveBeenCalled();

    // 6. Regular Indian hours scans ONLY Indian indices
    await observer.observeTick(ist('2026-12-15', 11, 0));
    expect(scanAll).toHaveBeenCalledTimes(1);
    expect(scanAll.mock.calls[0][0]).toEqual(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']);
  });

  it('derives DORMANT status in ComponentStatus outside Indian market hours instead of false running/stale', () => {
    const spec = componentById('api.autonomous-observer') as ComponentSpec;
    const empty: ComponentEvidence = { heartbeats: [], activity: null, runs: null, lease: null, perceptor: null };

    const nightStatus = deriveStatus(spec, empty, true, ist('2026-12-15', 21, 0));
    expect(nightStatus.status).toBe('dormant');
    expect(nightStatus.reason).toContain('DORMANT');

    const holidayStatus = deriveStatus(spec, empty, true, ist('2026-12-25', 11, 0));
    expect(holidayStatus.status).toBe('dormant');
    expect(holidayStatus.reason).toContain('MARKET_HOLIDAY');
  });
});
