import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PROCESSES, emitHeartbeat, recordEdge } from '@startova/ai-core';
import {
  autonomousIndianSpecs,
  indianMarketState,
  isTradingDay,
  isVenueOpen,
  specialSessionFor,
  type IndianSessionSnapshot,
  type MarketVenue,
  type PreOpenSubPhase,
} from '@startova/market-data';
import { DhanAuthService, type DhanEntitlementReadiness } from '../broker/dhan-auth.service';
import { LeaderElectionService } from '../common/leader-election';
import { ConnectionMonitorService } from '../connections/connection-monitor.service';
import { NseService } from '../nse/nse.service';
import { ExecutionLearningService } from '../paper-execution/execution-learning.service';
import { NotebookService, istDateKey } from '../notebook/notebook.service';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { ServiceProbeService } from '../registry/service-probe.service';
import { CandleIngestionService } from '../market-data/candle-ingestion.service';
import { notifyOperators } from './operator-alerts';
import { TelemetryService } from '../telemetry/telemetry.service';

export const SESSION_ORCHESTRATOR_COMPONENT = 'api.session-orchestrator';
const SESSION_JOB = 'market-session-orchestrator';
const TICK_MS = 60_000;

export type SessionLifecyclePhase =
  | 'OFF_HOURS'
  | 'PRE_MARKET'
  | 'MARKET_OPEN'
  | 'ACTIVE_SESSION'
  | 'SQUARE_OFF_WINDOW'
  | 'POST_CLOSE'
  | 'LEARNING_COMPLETE';

function istMinuteOfDay(d: Date = new Date()): number {
  const shifted = new Date(d.getTime() + 330 * 60_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

export function expectedNsePhase(now: Date = new Date()): SessionLifecyclePhase {
  const special = specialSessionFor(now);
  if (special) {
    const m = istMinuteOfDay(now);
    const warmup = special.warmupMinute ?? Math.max(0, special.openMinute - 30);
    if (m >= warmup && m < special.openMinute) return 'PRE_MARKET';
    if (m >= special.openMinute && m < special.openMinute + 15) return 'MARKET_OPEN';
    if (m >= special.openMinute + 15 && m < special.closeMinute - 15) return 'ACTIVE_SESSION';
    if (m >= special.closeMinute - 15 && m <= special.closeMinute) return 'SQUARE_OFF_WINDOW';
    if (m > special.closeMinute) return 'POST_CLOSE';
    return 'OFF_HOURS';
  }
  if (!isTradingDay(now)) return 'OFF_HOURS';
  const m = istMinuteOfDay(now);
  if (m >= 510 && m < 555) return 'PRE_MARKET'; // 08:30 - 09:15 IST (08:30-09:00 warm-up + 09:00-09:15 pre-open)
  if (m >= 555 && m < 570) return 'MARKET_OPEN'; // 09:15 - 09:30 IST
  if (m >= 570 && m < 915) return 'ACTIVE_SESSION'; // 09:30 - 15:15 IST
  if (m >= 915 && m <= 930) return 'SQUARE_OFF_WINDOW'; // 15:15 - 15:30 IST
  if (m > 930) return 'POST_CLOSE'; // >= 15:31 IST
  return 'OFF_HOURS';
}

export function expectedMcxPhase(now: Date = new Date()): SessionLifecyclePhase {
  if (!isTradingDay(now)) return 'OFF_HOURS';
  const m = istMinuteOfDay(now);
  if (m >= 510 && m < 540) return 'PRE_MARKET'; // 08:30 - 09:00 IST
  if (m >= 540 && m < 555) return 'MARKET_OPEN'; // 09:00 - 09:15 IST
  if (m >= 555 && m < 1395) return 'ACTIVE_SESSION'; // 09:15 - 23:15 IST
  if (m >= 1395 && m < 1410) return 'SQUARE_OFF_WINDOW'; // 23:15 - 23:30 IST
  if (m >= 1410) return 'POST_CLOSE';
  return 'OFF_HOURS';
}

export interface ProvenanceField<T> {
  value: T;
  source: string;
  exchange: 'NSE' | 'BSE' | 'NSE/BSE';
  instrument: string;
  timestamp: string;
  lastUpdatedAt: string | null;
  freshnessMs: number | null;
  reliability: 'live' | 'indicative-only' | 'previous-session' | 'unavailable';
  reason?: string;
}

export interface PreOpenObservationSnapshot {
  sessionDate: string;
  subPhase: PreOpenSubPhase;
  observedAt: string;
  indicativeOrderBook: {
    available: false;
    fieldsUnavailable: string[];
    reason: string;
  };
  indices: Array<{
    symbol: string;
    previousClose: ProvenanceField<number | null>;
    indicativePrice: ProvenanceField<number | null>;
    impliedGapPct: ProvenanceField<number | null>;
  }>;
  marketStatusSummary: ProvenanceField<string | null>;
  corporateEventsCount: ProvenanceField<number | null>;
}

/**
 * Automatic Market Session Lifecycle Orchestrator (`Phase 8`).
 *
 * Leader-elected controller driving daily `PRE_MARKET -> MARKET_OPEN ->
 * ACTIVE_SESSION -> SQUARE_OFF_WINDOW -> POST_CLOSE -> LEARNING_COMPLETE`
 * transitions per venue, validating Dhan credentials/feeds before open,
 * monitoring feed staleness during session, and coordinating EOD post-hoc
 * outcome reconciliation + DailyIntelligenceBrief generation after close.
 */
@Injectable()
export class MarketSessionOrchestratorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MarketSessionOrchestratorService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastDhanReadiness: DhanEntitlementReadiness | null = null;
  private lastPreOpenSnapshot: PreOpenObservationSnapshot | null = null;
  private recordedPreOpenKeys = new Set<string>();
  private lastBroadcastState: string | null = null;
  private eodCompletedDates = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
    private readonly notebook: NotebookService,
    private readonly learning: ExecutionLearningService,
    private readonly connections: ConnectionMonitorService,
    private readonly probes: ServiceProbeService,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() private readonly dhanAuth?: DhanAuthService,
    @Optional() private readonly nse?: NseService,
    @Optional() private readonly telemetry?: TelemetryService,
    @Optional() private readonly candleIngestion?: CandleIngestionService,
  ) {}

  onModuleInit(): void {
    if ((process.env.MARKET_SESSION_ORCHESTRATION_ENABLED ?? 'true').toLowerCase() === 'false') {
      this.logger.log('MarketSessionOrchestrator disabled (MARKET_SESSION_ORCHESTRATION_ENABLED=false)');
      return;
    }
    this.leader.register(SESSION_JOB);
    this.timer = setInterval(() => void this.tick().catch((e) => this.logger.warn(`session tick failed: ${e}`)), TICK_MS);
    this.timer.unref?.();
    // Initial warmup tick shortly after boot.
    setTimeout(() => void this.tick().catch(() => undefined), 5_000).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now: Date = new Date()): Promise<{ sessionDate: string; nsePhase: SessionLifecyclePhase }> {
    if (this.running) {
      return { sessionDate: istDateKey(now), nsePhase: expectedNsePhase(now) };
    }
    if (!this.leader.isLeader(SESSION_JOB)) {
      return { sessionDate: istDateKey(now), nsePhase: expectedNsePhase(now) };
    }

    this.running = true;
    const t0 = Date.now();
    const sessionDate = istDateKey(now);
    const nsePhase = expectedNsePhase(now);

    try {
      const nseRow = await this.advanceVenue('NSE', sessionDate, nsePhase, now);
      await this.advanceVenue('MCX', sessionDate, expectedMcxPhase(now), now);
      await this.advanceVenue('BINANCE', sessionDate, isVenueOpen('BINANCE', now) ? 'ACTIVE_SESSION' : 'OFF_HOURS', now);
      // A catch-up failure must never cost TODAY's tick (heartbeat, phases).
      await this.recoverMissedPostClose(sessionDate, nsePhase, now).catch((e) => this.logger.warn(`post-close catch-up failed: ${e}`));

      const snapshot = await this.indianSessionSnapshot(now, {
        eodCompleted: this.eodCompletedDates.has(sessionDate) || nseRow?.phase === 'LEARNING_COMPLETE',
      });

      if (snapshot.state === 'PRE_OPEN' && snapshot.preOpenSubPhase) {
        const key = `${sessionDate}:${snapshot.preOpenSubPhase}`;
        if (!this.recordedPreOpenKeys.has(key)) {
          this.recordedPreOpenKeys.add(key);
          this.lastPreOpenSnapshot = await this.runPreOpenObservation(sessionDate, snapshot.preOpenSubPhase, now);
        }
      }

      if (this.telemetry && this.lastBroadcastState !== `${snapshot.state}:${snapshot.preOpenSubPhase ?? ''}`) {
        this.lastBroadcastState = `${snapshot.state}:${snapshot.preOpenSubPhase ?? ''}`;
        this.telemetry.bus.emit('session', {
          type: 'session',
          sessionDate,
          state: snapshot.state,
          preOpenSubPhase: snapshot.preOpenSubPhase,
          reason: snapshot.reason,
          at: now.getTime(),
        });
      }

      emitHeartbeat(
        SESSION_ORCHESTRATOR_COMPONENT,
        snapshot.state === 'AUTHENTICATION_FAILED'
          ? 'error'
          : snapshot.state === 'DATA_DEGRADED'
            ? 'degraded'
            : 'ok',
        { detail: `${snapshot.state}${snapshot.preOpenSubPhase ? ` (${snapshot.preOpenSubPhase})` : ''} (${sessionDate})` },
      );
      return { sessionDate, nsePhase };
    } catch (err) {
      emitHeartbeat(SESSION_ORCHESTRATOR_COMPONENT, 'error', { error: err instanceof Error ? err.message : String(err) });
      throw err;
    } finally {
      this.running = false;
      recordEdge('api.session-orchestrator->api.intelligence-notebook', { ok: true, latencyMs: Date.now() - t0 });
    }
  }

  private async advanceVenue(venue: MarketVenue | 'NSE' | 'MCX' | 'BINANCE', sessionDate: string, targetPhase: SessionLifecyclePhase, now: Date) {
    const row = await this.prisma.marketSessionRun.upsert({
      where: { sessionDate_venue: { sessionDate, venue } },
      create: { sessionDate, venue, phase: 'OFF_HOURS' },
      update: {},
    });

    const alreadyDone = row.phase === 'LEARNING_COMPLETE';
    if (alreadyDone) return row;

    if (venue === 'NSE') {
      // Started after the pre-market window (a restart at 09:40, say): run the
      // readiness check now, marked late, instead of trading the whole day
      // with no readiness record. Data and auth checks only; it places nothing.
      if ((targetPhase === 'MARKET_OPEN' || targetPhase === 'ACTIVE_SESSION') && !row.preMarketAt) {
        const readiness = await this.runPreMarketReadiness(sessionDate, now);
        await this.prisma.marketSessionRun.update({
          where: { id: row.id },
          data: {
            preMarketAt: now,
            readinessReport: { ...readiness, late: true, ranAt: now.toISOString() } as unknown as Prisma.InputJsonValue,
          },
        });
      }

      if (targetPhase === 'PRE_MARKET' && !row.preMarketAt) {
        await this.candleIngestion?.syncAll({ now }).catch(() => undefined);
        const readiness = await this.runPreMarketReadiness(sessionDate, now);
        await this.prisma.marketSessionRun.update({
          where: { id: row.id },
          data: {
            phase: 'PRE_MARKET',
            preMarketAt: now,
            readinessReport: readiness as unknown as Prisma.InputJsonValue,
          },
        });
        await this.notebook.recordEntry(
          {
            subjectKey: `session:${sessionDate}:PRE_MARKET`,
            sessionDate,
            marketSession: 'PRE_MARKET',
            venue: 'NSE',
            agentId: SESSION_ORCHESTRATOR_COMPONENT,
            entryKind: 'session_event',
            title: `Pre-Market Readiness Check (${sessionDate})`,
            summary: readiness.summary,
            findings: readiness,
            reasoning: readiness.summary,
            status: readiness.ok ? 'ready' : 'degraded',
          },
          now,
        );
        return row;
      }

      if (targetPhase === 'MARKET_OPEN' && !row.marketOpenAt) {
        await this.prisma.marketSessionRun.update({
          where: { id: row.id },
          data: { phase: 'MARKET_OPEN', marketOpenAt: now },
        });
        await this.notebook.recordEntry(
          {
            subjectKey: `session:${sessionDate}:MARKET_OPEN`,
            sessionDate,
            marketSession: 'OPEN',
            venue: 'NSE',
            agentId: SESSION_ORCHESTRATOR_COMPONENT,
            entryKind: 'session_event',
            title: `NSE Session Open (${sessionDate})`,
            summary: 'Market session opened; observation & Trader CEO pipelines active.',
            findings: { openedAt: now.toISOString() },
            reasoning: 'IST 09:15 trading session started.',
            status: 'active',
          },
          now,
        );
        return row;
      }

      if (targetPhase === 'ACTIVE_SESSION' && row.phase !== 'ACTIVE_SESSION') {
        await this.prisma.marketSessionRun.update({
          where: { id: row.id },
          data: { phase: 'ACTIVE_SESSION', ...(row.marketOpenAt ? {} : { marketOpenAt: now }) },
        });
      }

      if (targetPhase === 'SQUARE_OFF_WINDOW' && !row.squareOffAt) {
        const openPaper = await this.prisma.autonomousTrade.count({ where: { positionStatus: 'OPEN' } });
        const openPathA = await this.prisma.executionPosition.count({ where: { state: 'OPEN' } });
        await this.prisma.marketSessionRun.update({
          where: { id: row.id },
          data: {
            phase: 'SQUARE_OFF_WINDOW',
            squareOffAt: now,
            diagnostics: { openPathA, openPathB: openPaper, checkedAt: now.toISOString() } as Prisma.InputJsonValue,
          },
        });
        return row;
      }

      if (targetPhase === 'POST_CLOSE' && !row.learningDoneAt) {
        await this.candleIngestion?.syncAll({ now }).catch(() => undefined);
        await this.runPostClose(row, sessionDate, now, null);
        return row;
      }
      return row;
    } else if (row.phase !== targetPhase) {
      await this.prisma.marketSessionRun.update({
        where: { id: row.id },
        data: { phase: targetPhase },
      });
    }
    return row;
  }

  async runPreMarketReadiness(sessionDate: string, now: Date = new Date()) {
    const procBridge = PROCESSES.find((p) => p.id === 'live-feed')!;
    const procSentinel = PROCESSES.find((p) => p.id === 'sentinel')!;
    const procPy = PROCESSES.find((p) => p.id === 'sentinel-py')!;
    const [bridge, sentinel, sentinelPy, edges, instrumentsCount, dhanReadiness, fiiDii] = await Promise.all([
      this.probes.probe(procBridge),
      this.probes.probe(procSentinel),
      this.probes.probe(procPy),
      this.connections.list(now).catch(() => []),
      this.prisma.instrument.count({ where: { active: true } }),
      this.dhanAuth ? this.dhanAuth.verifyProfileAndEntitlements({ renewWithinMinutes: 180 }).catch(() => null) : Promise.resolve(null),
      this.nse ? this.nse.fiiDiiFlow().catch(() => null) : Promise.resolve(null),
    ]);

    if (dhanReadiness) this.lastDhanReadiness = dhanReadiness;
    const bridgeHealth = await this.fetchBridgeJson('/status');
    const authOk = dhanReadiness ? dhanReadiness.authenticated : true;
    const dataPlanOk = dhanReadiness ? dhanReadiness.dataEntitled : true;
    const failingEdges = (edges as Array<{ id: string; status: string; reason: string }>)
      .filter((e) => e.status === 'failing' || e.status === 'stale')
      .map((e) => ({ id: e.id, status: e.status, detail: e.reason }));
    const ok = bridge.ok && sentinel.ok && authOk && dataPlanOk;
    const summary = ok
      ? `Pre-market warm-up healthy: Dhan auth (${dhanReadiness?.remainingMinutes ?? '?'}m) & Data API active, bridge & Sentinel ready, ${instrumentsCount} instruments.`
      : `Pre-market degraded: bridge=${bridge.ok ? 'up' : 'down'}, sentinel=${sentinel.ok ? 'up' : 'down'}, auth=${authOk ? 'ok' : dhanReadiness?.reason ?? 'failed'}, dataPlan=${dataPlanOk ? 'active' : dhanReadiness?.dataPlan ?? 'inactive'}.`;

    if (!bridge.ok || !authOk || !dataPlanOk) {
      // Operators only. This used to be `broadcastAnnouncement`, which
      // notified every user on the platform about an internal outage.
      await notifyOperators(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        {
          title: `Pre-market readiness issue (${sessionDate})`,
          body: dhanReadiness && !authOk ? dhanReadiness.reason : dhanReadiness && !dataPlanOk ? dhanReadiness.reason : bridge.detail || 'Pre-market feed readiness failed.',
          dedupeKey: `readiness:${sessionDate}`,
          category: 'announcement',
        },
      ).catch(() => undefined);
    }

    return {
      sessionDate,
      checkedAt: now.toISOString(),
      ok,
      summary,
      services: { bridge, sentinel, sentinelPy },
      dhanReadiness,
      bridgeUniverse: bridgeHealth?.universe ?? null,
      overnightFiiDiiSession: fiiDii?.session ?? null,
      instrumentsCount,
      failingEdges,
    };
  }

  /**
   * Pre-Open Session Observation (`09:00–09:15 IST`).
   *
   * Inspects indicative index quotes / previous closes and exchange status without
   * emitting regular intraday execution signals, and explicitly marks IEP/IEQ as
   * unavailable when DhanHQ official endpoints do not expose them.
   */
  async runPreOpenObservation(
    sessionDate: string,
    subPhase: PreOpenSubPhase,
    now: Date = new Date(),
  ): Promise<PreOpenObservationSnapshot> {
    const observedAt = now.toISOString();
    const [quotesRes, mktStatusRes, evCalRes] = await Promise.all([
      this.fetchBridgeJson('/quotes'),
      this.nse ? (this.nse.marketStatus().catch(() => null) as Promise<Record<string, unknown> | null>) : Promise.resolve(null),
      this.nse ? this.nse.eventCalendar().catch(() => null) : Promise.resolve(null),
    ]);

    const quoteMap = new Map<string, Record<string, unknown>>();
    const allQuotes = [
      ...(Array.isArray(quotesRes?.indices) ? quotesRes.indices : []),
      ...(Array.isArray(quotesRes?.stocks) ? quotesRes.stocks : []),
    ];
    for (const q of allQuotes) {
      if (q && typeof q.symbol === 'string') quoteMap.set(q.symbol.toUpperCase(), q);
    }

    const indices = autonomousIndianSpecs().map((spec) => {
      const row = quoteMap.get(spec.symbol);
      const prevClose = typeof row?.previousClose === 'number' && row.previousClose > 0 ? row.previousClose : null;
      const ltp = typeof row?.ltp === 'number' && row.ltp > 0 ? row.ltp : null;
      const updatedAt = typeof row?.updatedAt === 'string' ? row.updatedAt : null;
      const freshnessMs = updatedAt ? Math.max(0, now.getTime() - Date.parse(updatedAt)) : null;
      // Between 09:07–09:15 exchange matching may populate indicative open / ltp; pre-09:08 it mirrors previousClose.
      const hasIndicativeMove = ltp !== null && prevClose !== null && ltp !== prevClose;
      const impliedGapPct = hasIndicativeMove ? Number((((ltp! - prevClose!) / prevClose!) * 100).toFixed(3)) : null;

      return {
        symbol: spec.symbol,
        previousClose: {
          value: prevClose,
          source: row ? 'dhan-bridge' : 'unavailable',
          exchange: spec.venue as 'NSE' | 'BSE',
          instrument: spec.symbol,
          timestamp: observedAt,
          lastUpdatedAt: updatedAt,
          freshnessMs,
          reliability: prevClose !== null ? ('previous-session' as const) : ('unavailable' as const),
        },
        indicativePrice: {
          value: hasIndicativeMove ? ltp : null,
          source: hasIndicativeMove ? 'dhan-ws-indicative' : 'dhan-bridge',
          exchange: spec.venue as 'NSE' | 'BSE',
          instrument: spec.symbol,
          timestamp: observedAt,
          lastUpdatedAt: updatedAt,
          freshnessMs,
          reliability: hasIndicativeMove ? ('indicative-only' as const) : ('unavailable' as const),
          reason: hasIndicativeMove ? 'Indicative non-executable pre-open equilibrium/last update' : 'Pre-open IEP not matched yet or not exposed',
        },
        impliedGapPct: {
          value: impliedGapPct,
          source: hasIndicativeMove ? 'derived-dhan-ws' : 'unavailable',
          exchange: spec.venue as 'NSE' | 'BSE',
          instrument: spec.symbol,
          timestamp: observedAt,
          lastUpdatedAt: updatedAt,
          freshnessMs,
          reliability: impliedGapPct !== null ? ('indicative-only' as const) : ('unavailable' as const),
        },
      };
    });

    const snapshot: PreOpenObservationSnapshot = {
      sessionDate,
      subPhase,
      observedAt,
      indicativeOrderBook: {
        available: false,
        fieldsUnavailable: ['IEP', 'IEQ', 'indicativeBuyQty', 'indicativeSellQty', 'orderImbalance'],
        reason:
          'DhanHQ v2 official REST/WS APIs do not expose morning NSE/BSE pre-open IEP/IEQ packets (CAS Live Feed covers post-close 15:40–16:00 closing auction). Indicative order-book fields are honestly marked unavailable.',
      },
      indices,
      marketStatusSummary: {
        value: mktStatusRes ? JSON.stringify(mktStatusRes.marketState ?? mktStatusRes).slice(0, 180) : null,
        source: mktStatusRes ? 'nse-connector:market-status' : 'unavailable',
        exchange: 'NSE',
        instrument: 'CAPITAL MARKET',
        timestamp: observedAt,
        lastUpdatedAt: mktStatusRes ? observedAt : null,
        freshnessMs: mktStatusRes ? 0 : null,
        reliability: mktStatusRes ? 'live' : 'unavailable',
        reason: mktStatusRes ? undefined : 'NSE market-status unavailable outside/blocked session',
      },
      corporateEventsCount: {
        value: evCalRes ? evCalRes.events.length : null,
        source: evCalRes ? 'nse-connector:event-calendar' : 'unavailable',
        exchange: 'NSE',
        instrument: 'ALL_EQ',
        timestamp: observedAt,
        lastUpdatedAt: evCalRes ? evCalRes.fetchedAt : null,
        freshnessMs: evCalRes ? 0 : null,
        reliability: evCalRes ? 'previous-session' : 'unavailable',
      },
    };

    await this.notebook
      .recordEntry(
        {
          subjectKey: `preopen:${sessionDate}:${subPhase}`,
          sessionDate,
          marketSession: 'PRE_OPEN',
          venue: 'NSE',
          agentId: SESSION_ORCHESTRATOR_COMPONENT,
          entryKind: 'session_event',
          title: `Pre-Open Observation (${subPhase}) — ${sessionDate}`,
          summary: `Observed NSE/BSE pre-open phase ${subPhase}; ${indices.filter((i) => i.previousClose.value !== null).length}/${indices.length} index baselines loaded; indicative order-book unavailable via Dhan v2.`,
          findings: snapshot,
          reasoning: `Exchange pre-open sub-phase ${subPhase} (non-executable indicative observation).`,
          status: 'active',
        },
        now,
      )
      .catch(() => undefined);

    return snapshot;
  }

  async indianSessionSnapshot(
    now: Date = new Date(),
    opts: { eodCompleted?: boolean } = {},
  ): Promise<IndianSessionSnapshot> {
    if (!this.lastDhanReadiness && this.dhanAuth && !indianMarketState(now).isDormant) {
      this.lastDhanReadiness = await this.dhanAuth.verifyProfileAndEntitlements().catch(() => null);
    }
    const r = this.lastDhanReadiness;
    const authHealthy = r ? r.authenticated : true;
    const dataDegraded = r ? !r.dataEntitled : false;
    return indianMarketState(now, {
      authHealthy,
      authReason: r && !r.authenticated ? r.reason : null,
      dataDegraded,
      dataReason: r && !r.dataEntitled ? r.reason : null,
      eodCompleted: opts.eodCompleted,
    });
  }

  /**
   * The ordered post-close sequence, for one session date:
   * 1) reconcile counterfactual & trade outcomes in the Notebook
   * 2) run the daily ExecutionLearningService cycle + out-of-sample validation
   * 3) build the consolidated DailyIntelligenceBrief
   *
   * Every step is scoped by `sessionDate` (not "now"), which is what makes it
   * safe to run for a PAST session: it only reads that day's records and
   * writes learning/journal rows. It never creates, replays or touches an
   * order. `recoveredFrom` is set when this is a catch-up for a missed day.
   */
  private async runPostClose(
    row: { id: string; postCloseAt: Date | null },
    sessionDate: string,
    now: Date,
    recoveredFrom: SessionLifecyclePhase | null,
  ): Promise<boolean> {
    await this.prisma.marketSessionRun.update({
      where: { id: row.id },
      data: { phase: 'POST_CLOSE', ...(row.postCloseAt ? {} : { postCloseAt: now }) },
    });
    try {
      const reconciled = await this.notebook.reconcilePostHocOutcomes(sessionDate);
      const cycle = await this.learning.runDailyCycle({ sessionDate, now }).catch((e) => {
        this.logger.warn(`post-close learning cycle warning (${sessionDate}): ${e}`);
        return null;
      });
      await this.learning.validatePending().catch(() => undefined);
      await this.notebook.buildDailyBrief(sessionDate, 'LEARNING_COMPLETE');
      await this.prisma.marketSessionRun.update({
        where: { id: row.id },
        data: {
          phase: 'LEARNING_COMPLETE',
          learningDoneAt: new Date(),
          diagnostics: {
            reconciledOutcomes: reconciled.reconciled,
            learningCyclesRun: cycle ? 1 : 0,
            completedAt: new Date().toISOString(),
            ...(recoveredFrom ? { recovered: true, recoveredFromPhase: recoveredFrom, recoveredAt: now.toISOString() } : {}),
          } as Prisma.InputJsonValue,
          lastError: null,
        },
      });
      this.eodCompletedDates.add(sessionDate);
      return true;
    } catch (err) {
      await this.prisma.marketSessionRun.update({
        where: { id: row.id },
        data: { lastError: (err instanceof Error ? err.message : String(err)).slice(0, 400) },
      });
      return false;
    }
  }

  /**
   * Catch up a post-close that never ran.
   *
   * On 2026-12-16 the stack stopped at 15:27 IST, before 15:31, so that
   * session's outcome reconciliation, learning cycle and daily brief never
   * ran — and nothing ever retried them, because the tick only ever advanced
   * TODAY's row. This finds an earlier NSE session (within a week) that
   * actually opened (`marketOpenAt` set) but never finished learning, and runs
   * the same post-close steps for that date.
   *
   * Only outside market hours (before 08:30, after 15:30, or a non-trading
   * day), so catch-up work never competes with live scanning and execution.
   * One session per tick, oldest first. Learning/journal only: no order is
   * created, replayed or re-evaluated.
   */
  private readonly recoveryFailures = new Map<string, number>();

  private async recoverMissedPostClose(today: string, nsePhase: SessionLifecyclePhase, now: Date): Promise<void> {
    if (nsePhase !== 'OFF_HOURS' && nsePhase !== 'POST_CLOSE' && nsePhase !== 'LEARNING_COMPLETE') return;
    const earliest = istDateKey(new Date(now.getTime() - 7 * 86_400_000));
    // A day whose catch-up keeps failing is given up after three attempts in
    // this process, so one bad day cannot retry every minute and block the
    // days after it. Its lastError stays on the row for an operator.
    const givenUp = [...this.recoveryFailures.entries()].filter(([, n]) => n >= 3).map(([d]) => d);
    const missed = await this.prisma.marketSessionRun.findFirst({
      where: {
        venue: 'NSE',
        sessionDate: { lt: today, gte: earliest, ...(givenUp.length ? { notIn: givenUp } : {}) },
        marketOpenAt: { not: null },
        learningDoneAt: null,
      },
      orderBy: { sessionDate: 'asc' },
    });
    if (!missed) return;
    this.logger.warn(`post-close for ${missed.sessionDate} never ran (stuck at ${missed.phase}); running it now`);
    const ok = await this.runPostClose(missed, missed.sessionDate, now, missed.phase as SessionLifecyclePhase);
    if (!ok) {
      this.recoveryFailures.set(missed.sessionDate, (this.recoveryFailures.get(missed.sessionDate) ?? 0) + 1);
      return;
    }
    {
      await this.notebook
        .recordEntry(
          {
            subjectKey: `session:${missed.sessionDate}:POST_CLOSE_RECOVERED`,
            sessionDate: missed.sessionDate,
            marketSession: 'POST_CLOSE',
            venue: 'NSE',
            agentId: SESSION_ORCHESTRATOR_COMPONENT,
            entryKind: 'session_event',
            title: `Post-close recovered (${missed.sessionDate})`,
            summary: `The ${missed.sessionDate} post-close never ran (the session stopped at ${missed.phase}); it was run on ${istDateKey(now)}.`,
            findings: { recoveredFromPhase: missed.phase, recoveredAt: now.toISOString() },
            reasoning: 'Missed post-close caught up outside market hours. Learning and journaling only; no orders.',
            status: 'recovered',
          },
          now,
        )
        .catch(() => undefined);
    }
  }

  private async fetchBridgeJson(path: string): Promise<Record<string, any> | null> {
    const base = (process.env.DHAN_LIVE_URL || process.env.SENTINEL_LIVE_FEED_URL || 'http://127.0.0.1:4600').replace(/\/$/, '');
    try {
      const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(4_000) });
      if (!res.ok) return null;
      return (await res.json()) as Record<string, any>;
    } catch {
      return null;
    }
  }

  async status(now: Date = new Date()) {
    const sessionDate = istDateKey(now);
    const [runs, latestBrief] = await Promise.all([
      this.prisma.marketSessionRun.findMany({ where: { sessionDate }, orderBy: { venue: 'asc' } }),
      this.prisma.dailyIntelligenceBrief.findUnique({
        where: { sessionDate },
        select: { sessionDate: true, phaseReached: true, opportunitiesIdentified: true, opportunitiesTaken: true, waitCount: true, updatedAt: true },
      }),
    ]);
    const eodCompleted =
      this.eodCompletedDates.has(sessionDate) ||
      runs.some((r) => r.venue === 'NSE' && r.phase === 'LEARNING_COMPLETE');
    const indianSession = await this.indianSessionSnapshot(now, { eodCompleted });
    return {
      sessionDate,
      enabled: (process.env.MARKET_SESSION_ORCHESTRATION_ENABLED ?? 'true').toLowerCase() !== 'false',
      isLeader: this.leader.isLeader(SESSION_JOB),
      indianSession,
      dhanReadiness: this.lastDhanReadiness,
      preOpenSnapshot: this.lastPreOpenSnapshot,
      contextOnlyInstruments: ['BTCUSDT', 'GOLD'],
      expected: {
        NSE: expectedNsePhase(now),
        MCX: expectedMcxPhase(now),
        BINANCE: isVenueOpen('BINANCE', now) ? 'ACTIVE_SESSION' : 'OFF_HOURS',
      },
      runs,
      latestBrief,
      candleIngestion: this.candleIngestion?.status() ?? null,
    };
  }
}
