import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PROCESSES, emitHeartbeat, recordEdge } from '@tradew/ai-core';
import { isTradingDay, isVenueOpen, type MarketVenue } from '@tradew/market-data';
import { LeaderElectionService } from '../common/leader-election';
import { ConnectionMonitorService } from '../connections/connection-monitor.service';
import { ExecutionLearningService } from '../paper-execution/execution-learning.service';
import { NotebookService, istDateKey } from '../notebook/notebook.service';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { ServiceProbeService } from '../registry/service-probe.service';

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
  if (!isTradingDay(now)) return 'OFF_HOURS';
  const m = istMinuteOfDay(now);
  if (m >= 525 && m < 555) return 'PRE_MARKET'; // 08:45 - 09:15 IST
  if (m >= 555 && m < 570) return 'MARKET_OPEN'; // 09:15 - 09:30 IST
  if (m >= 570 && m < 915) return 'ACTIVE_SESSION'; // 09:30 - 15:15 IST
  if (m >= 915 && m < 935) return 'SQUARE_OFF_WINDOW'; // 15:15 - 15:35 IST
  if (m >= 935) return 'POST_CLOSE'; // >= 15:35 IST
  return 'OFF_HOURS';
}

export function expectedMcxPhase(now: Date = new Date()): SessionLifecyclePhase {
  const day = new Date(now.getTime() + 330 * 60_000).getUTCDay();
  if (day === 0 || day === 6) return 'OFF_HOURS';
  const m = istMinuteOfDay(now);
  if (m >= 525 && m < 540) return 'PRE_MARKET'; // 08:45 - 09:00 IST
  if (m >= 540 && m < 555) return 'MARKET_OPEN'; // 09:00 - 09:15 IST
  if (m >= 555 && m < 1395) return 'ACTIVE_SESSION'; // 09:15 - 23:15 IST
  if (m >= 1395 && m < 1410) return 'SQUARE_OFF_WINDOW'; // 23:15 - 23:30 IST
  if (m >= 1410) return 'POST_CLOSE';
  return 'OFF_HOURS';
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

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
    private readonly notebook: NotebookService,
    private readonly learning: ExecutionLearningService,
    private readonly connections: ConnectionMonitorService,
    private readonly probes: ServiceProbeService,
    @Optional() private readonly notifications?: NotificationService,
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
      await Promise.all([
        this.advanceVenue('NSE', sessionDate, nsePhase, now),
        this.advanceVenue('MCX', sessionDate, expectedMcxPhase(now), now),
        this.advanceVenue('BINANCE', sessionDate, isVenueOpen('BINANCE', now) ? 'ACTIVE_SESSION' : 'OFF_HOURS', now),
      ]);
      emitHeartbeat(SESSION_ORCHESTRATOR_COMPONENT, 'ok', { detail: `NSE ${nsePhase} (${sessionDate})` });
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
      if (targetPhase === 'PRE_MARKET' && !row.preMarketAt) {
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
        return;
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
        return;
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
        return;
      }

      if (targetPhase === 'POST_CLOSE' && !row.learningDoneAt) {
        await this.prisma.marketSessionRun.update({
          where: { id: row.id },
          data: { phase: 'POST_CLOSE', ...(row.postCloseAt ? {} : { postCloseAt: now }) },
        });

        // Ordered post-close sequence:
        // 1) Reconcile counterfactual & trade outcomes in Notebook
        // 2) Run daily ExecutionLearningService cycle + out-of-sample validation
        // 3) Build consolidated DailyIntelligenceBrief
        try {
          const reconciled = await this.notebook.reconcilePostHocOutcomes(sessionDate);
          const cycle = await this.learning.runDailyCycle({ sessionDate, now }).catch((e) => {
            this.logger.warn(`post-close learning cycle warning: ${e}`);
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
              } as Prisma.InputJsonValue,
              lastError: null,
            },
          });
        } catch (err) {
          await this.prisma.marketSessionRun.update({
            where: { id: row.id },
            data: { lastError: (err instanceof Error ? err.message : String(err)).slice(0, 400) },
          });
        }
        return;
      }
    } else if (row.phase !== targetPhase) {
      await this.prisma.marketSessionRun.update({
        where: { id: row.id },
        data: { phase: targetPhase },
      });
    }
  }

  async runPreMarketReadiness(sessionDate: string, now: Date = new Date()) {
    const procBridge = PROCESSES.find((p) => p.id === 'live-feed')!;
    const procSentinel = PROCESSES.find((p) => p.id === 'sentinel')!;
    const procPy = PROCESSES.find((p) => p.id === 'sentinel-py')!;
    const [bridge, sentinel, sentinelPy, edges, instrumentsCount] = await Promise.all([
      this.probes.probe(procBridge),
      this.probes.probe(procSentinel),
      this.probes.probe(procPy),
      this.connections.list(now).catch(() => []),
      this.prisma.instrument.count({ where: { active: true } }),
    ]);

    const failingEdges = edges.filter((e) => e.status === 'failing' || e.status === 'stale').map((e) => ({ id: e.id, status: e.status, detail: e.reason }));
    const ok = bridge.ok && sentinel.ok;
    const summary = ok
      ? `Pre-market healthy: Dhan bridge, Sentinel, ${instrumentsCount} active instruments (${failingEdges.length} degraded edge(s)).`
      : `Pre-market degraded: bridge=${bridge.ok ? 'up' : 'down'}, sentinel=${sentinel.ok ? 'up' : 'down'}, sentinel-py=${sentinelPy.ok ? 'up' : 'down'}.`;

    if (!bridge.ok && this.notifications) {
      await this.notifications
        .broadcastAnnouncement({
          title: `Pre-market market feed check failed (${sessionDate})`,
          body: bridge.detail || 'Dhan live-feed bridge health probe failed before session open.',
          sendEmail: false,
          actorId: SESSION_ORCHESTRATOR_COMPONENT,
        })
        .catch(() => undefined);
    }

    return {
      sessionDate,
      checkedAt: now.toISOString(),
      ok,
      summary,
      services: { bridge, sentinel, sentinelPy },
      instrumentsCount,
      failingEdges,
    };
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
    return {
      sessionDate,
      enabled: (process.env.MARKET_SESSION_ORCHESTRATION_ENABLED ?? 'true').toLowerCase() !== 'false',
      isLeader: this.leader.isLeader(SESSION_JOB),
      expected: {
        NSE: expectedNsePhase(now),
        MCX: expectedMcxPhase(now),
        BINANCE: isVenueOpen('BINANCE', now) ? 'ACTIVE_SESSION' : 'OFF_HOURS',
      },
      runs,
      latestBrief,
    };
  }
}
