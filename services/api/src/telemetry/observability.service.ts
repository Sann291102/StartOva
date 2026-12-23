import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import {
  COMPONENTS,
  componentById,
  type DomainEventType,
  type DomainTelemetryEvent,
} from '@startova/ai-core';
import { autonomousIndianSpecs, indianMarketState } from '@startova/market-data';
import { ConnectionMonitorService } from '../connections/connection-monitor.service';
import { MarketDistributionService } from '../connections/market-distribution.service';
import { PrismaService } from '../prisma/prisma.service';
import { RegistryService } from '../registry/registry.service';
import { MarketSessionOrchestratorService } from '../session-orchestrator/market-session-orchestrator.service';

export interface StageProof {
  ok: boolean;
  at: string | null;
  detail: string;
}

export interface AgentEvidenceRow {
  id: string;
  name: string;
  kind: string;
  layer: string;
  process: string;
  source: string;
  operationalPhase:
    | 'PAPER_TRADING'
    | 'DECIDING'
    | 'ANALYSING'
    | 'RECEIVING_DATA'
    | 'DORMANT'
    | 'BLOCKED'
    | 'ERROR'
    | 'HEARTBEAT_ONLY'
    | 'STOPPED';
  blocker: string | null;
  currentStrategy: string | null;
  market: string | null;
  instrument: string | null;
  timeframe: string | null;
  assignedExchange: string;
  assignedInstruments: string[];
  currentSession: string;
  nextScheduledExecutionAt: string | null;
  marketDataLastAt: string | null;
  dataFreshnessMs: number | null;
  latestObservation: string | null;
  latestEvaluation: string | null;
  whyActiveOrDormant: string;
  lastActivityAt: string | null;
  lastHeartbeatAt: string | null;
  lastSuccessfulAnalysisAt: string | null;
  currentOperation: string;
  stages: {
    processRunning: StageProof;
    agentInitialized: StageProof;
    heartbeatReceived: StageProof;
    marketDataReceived: StageProof;
    analysisPerformed: StageProof;
    strategyEvaluated: StageProof;
    setupDetected: StageProof;
    decisionGenerated: StageProof;
    executionRequested: StageProof;
    paperOrderFilled: StageProof;
  };
}

function iso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return typeof d === 'string' ? d : d.toISOString();
}

/**
 * Non-invasive Phase 0 Read-Only Observability & Correlation Aggregator.
 *
 * Reads across existing telemetry, Sentinel, Autonomous, Trader CEO, Paper
 * Execution, and OMS tables without modifying trading behavior, strategies,
 * risk bounds, or execution gates.
 */
@Injectable()
export class ObservabilityService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly registry?: RegistryService,
    @Optional() private readonly connections?: ConnectionMonitorService,
    @Optional() private readonly distribution?: MarketDistributionService,
    @Optional() private readonly sessionOrchestrator?: MarketSessionOrchestratorService,
  ) {}

  private since(hours: number): Date {
    const h = Math.min(Math.max(Number(hours) || 24, 1), 24 * 30);
    return new Date(Date.now() - h * 3_600_000);
  }

  async getEcosystemOverview(hours = 24) {
    const since = this.since(hours);
    const [
      reg,
      dist,
      leases,
      profiles,
      evals,
      scans,
      candidates,
      decisions,
      intents,
      orders,
      observations,
      activities,
      dbAlive,
      sessionStatus,
    ] = await Promise.all([
      this.registry?.snapshot().catch(() => null) ?? Promise.resolve(null),
      this.distribution?.snapshot().catch(() => null) ?? Promise.resolve(null),
      this.prisma.jobLease.findMany({ where: { expiresAt: { gt: new Date() } }, select: { name: true, expiresAt: true } }).catch(() => []),
      this.prisma.executionProfile
        .findMany({ select: { name: true, agent: true, symbol: true, enabled: true, environment: true } })
        .catch(() => []),
      this.prisma.executionEvaluationLog
        .findMany({
          where: { at: { gte: since } },
          orderBy: { at: 'desc' },
          take: 200,
          select: { agent: true, symbol: true, outcome: true, verdict: true, reason: true, strategyName: true, executable: true, marketState: true, at: true },
        })
        .catch(() => []),
      this.prisma.autonomousScan
        .findMany({
          where: { signalBarAt: { gte: since } },
          orderBy: { signalBarAt: 'desc' },
          take: 200,
          select: { id: true, market: true, symbol: true, venue: true, signalBarAt: true, regime: true, candidateCount: true, acceptedCount: true, sentinelVerdict: true },
        })
        .catch(() => []),
      this.prisma.autonomousCandidate
        .findMany({
          where: { decidedAt: { gte: since } },
          orderBy: { decidedAt: 'desc' },
          take: 200,
          select: { id: true, symbol: true, setupId: true, setupName: true, accepted: true, rejectionReason: true, executionRefusal: true, executionDetail: true, decidedAt: true },
        })
        .catch(() => []),
      this.prisma.traderCeoDecision
        .findMany({
          where: { decidedAt: { gte: since } },
          orderBy: { decidedAt: 'desc' },
          take: 200,
          select: { id: true, path: true, symbol: true, setupName: true, verdict: true, mode: true, engineEnabled: true, summary: true, decidedAt: true },
        })
        .catch(() => []),
      this.prisma.executionIntent
        .findMany({
          where: { decidedAt: { gte: since } },
          orderBy: { decidedAt: 'desc' },
          take: 200,
          select: { id: true, sentinelRunId: true, agent: true, symbol: true, contractSymbol: true, strategyName: true, status: true, rejectReason: true, decidedAt: true },
        })
        .catch(() => []),
      this.prisma.order
        .findMany({
          where: {
            placedAt: { gte: since },
            OR: [{ executionIntentId: { not: null } }, { exitOfIntentId: { not: null } }, { placedByAgent: { not: null } }],
          },
          orderBy: { placedAt: 'desc' },
          take: 200,
          select: { id: true, status: true, placedByAgent: true, placedAt: true, instrument: { select: { symbol: true } }, executionIntentId: true, exitOfIntentId: true },
        })
        .catch(() => []),
      this.prisma.sentinelObservation
        .findMany({
          where: { createdAt: { gte: since } },
          orderBy: { createdAt: 'desc' },
          take: 200,
          select: { agent: true, symbol: true, category: true, pattern: true, createdAt: true },
        })
        .catch(() => []),
      this.prisma.agentActivity
        .findMany({
          where: { createdAt: { gte: since } },
          orderBy: { createdAt: 'desc' },
          take: 400,
          select: { system: true, agent: true, state: true, detail: true, createdAt: true },
        })
        .catch(() => []),
      this.prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
      this.sessionOrchestrator?.status().catch(() => null) ?? Promise.resolve(null),
    ]);
    const now = new Date();
    const indianSession = sessionStatus?.indianSession ?? indianMarketState(now);

    const procMap = new Map((reg?.processes ?? []).map((p) => [p.id, p]));
    const compMap = new Map((reg?.components ?? []).map((c) => [c.id, c]));
    const leaseNames = new Set(leases.map((l) => l.name));

    const bridgeReported = dist?.bridge?.reported;
    const bridgeUp = dist?.bridge?.status === 'ok';
    const liveTicksPerMin = Number(bridgeReported?.ticksLastMinute ?? 0);
    const bridgeLastTickAt = typeof bridgeReported?.lastTickAt === 'string' ? bridgeReported.lastTickAt : null;
    const bridgeFeedStatus = typeof bridgeReported?.feedStatus === 'string' ? bridgeReported.feedStatus : 'ok';
    const bridgeMarketOpen = bridgeReported?.marketOpen === true;

    const latestObsByAgent = new Map<string, (typeof observations)[number]>();
    for (const o of observations) if (!latestObsByAgent.has(o.agent)) latestObsByAgent.set(o.agent, o);

    const latestActByKey = new Map<string, (typeof activities)[number]>();
    for (const a of activities) {
      const k = `${a.system}:${a.agent}`;
      if (!latestActByKey.has(k)) latestActByKey.set(k, a);
    }

    const latestEvalByAgent = new Map<string, (typeof evals)[number]>();
    for (const e of evals) if (!latestEvalByAgent.has(e.agent)) latestEvalByAgent.set(e.agent, e);

    const rows: AgentEvidenceRow[] = COMPONENTS.map((spec) => {
      const regComp = compMap.get(spec.id);
      const proc = procMap.get(spec.process);
      const procRunning = proc?.status === 'up' || spec.process === 'api';
      const hasLease = Boolean(spec.telemetry.leaseJob && leaseNames.has(spec.telemetry.leaseJob));
      const latestHb = regComp?.evidence.heartbeats[0] ?? null;
      const hbAt = iso(latestHb?.lastBeatAt);
      const hbStatus = latestHb?.status ?? regComp?.status ?? 'unknown';
      const lastRunAt = iso(regComp?.evidence.runs?.lastStartedAt);
      const lastAct = spec.telemetry.agent
        ? latestActByKey.get(`${spec.telemetry.system ?? 'sentinel'}:${spec.telemetry.agent}`)
        : undefined;
      const obs = spec.telemetry.agent ? latestObsByAgent.get(spec.telemetry.agent) : undefined;
      const evLog = spec.id === 'api.paper-execution' ? evals[0] : latestEvalByAgent.get(spec.telemetry.agent ?? '');

      const isAutonomousScanner = spec.id === 'api.autonomous-setup-scanner' || spec.id === 'api.autonomous-observer';
      const isPaperExec = spec.id === 'api.paper-execution';
      const isCeo = spec.id === 'api.trader-ceo';
      const isSentinelOrch = spec.id === 'sentinel.orchestrator' || spec.id === 'sentinel.intelligence-desk';
      const isLayerA = spec.id.startsWith('sentinel.si.');
      const isLayerB = spec.id.startsWith('sentinel.engine.');

      const firstScan = scans[0];
      let mktAt: string | null = null;
      let mktDetail = 'No market-data proof in window';
      if (isAutonomousScanner && firstScan) {
        mktAt = iso(firstScan.signalBarAt);
        mktDetail = `${scans.length} scans (${firstScan.symbol})`;
      } else if (spec.marketData.includes('dhan') || isSentinelOrch || isLayerA || isLayerB) {
        if (obs) {
          mktAt = obs.createdAt.toISOString();
          mktDetail = `Observed ${obs.symbol} signals`;
        } else if (bridgeLastTickAt) {
          mktAt = bridgeLastTickAt;
          mktDetail = liveTicksPerMin > 0 ? `${liveTicksPerMin} ticks/m on bridge` : `Bridge connected (${bridgeFeedStatus})`;
        }
      }

      let analysisAt: string | null = null;
      let analysisDetail = 'No analysis executed in window';
      if (isAutonomousScanner && firstScan) {
        analysisAt = iso(firstScan.signalBarAt);
        analysisDetail = `${scans.length} 15m scans completed`;
      } else if (lastAct) {
        analysisAt = lastAct.createdAt.toISOString();
        analysisDetail = lastAct.detail ?? `${lastAct.state} transition`;
      } else if (obs) {
        analysisAt = obs.createdAt.toISOString();
        analysisDetail = `Recorded ${obs.category} for ${obs.symbol}`;
      } else if (lastRunAt) {
        analysisAt = lastRunAt;
        analysisDetail = regComp?.reason ?? 'Run completed';
      }

      let stratAt: string | null = null;
      let stratDetail = 'No strategy evaluated in window';
      if ((isAutonomousScanner || spec.id === 'api.strategy-core') && firstScan) {
        stratAt = iso(firstScan.signalBarAt);
        stratDetail = `${scans.length} scans -> ${candidates.length} candidates`;
      } else if (evLog) {
        stratAt = evLog.at.toISOString();
        stratDetail = `${evLog.outcome}: ${evLog.strategyName ?? evLog.symbol}`;
      } else if (obs) {
        stratAt = obs.createdAt.toISOString();
        stratDetail = `${obs.pattern} (${obs.symbol})`;
      }

      const acceptedCand = candidates.find((c) => c.accepted);
      let setupAt: string | null = null;
      let setupDetail = 'No validated setup in window';
      if ((isAutonomousScanner || isCeo) && acceptedCand) {
        setupAt = acceptedCand.decidedAt.toISOString();
        setupDetail = `${acceptedCand.symbol} · ${acceptedCand.setupName ?? acceptedCand.setupId}`;
      } else if (evLog && evLog.executable === true) {
        setupAt = evLog.at.toISOString();
        setupDetail = `${evLog.symbol} · ${evLog.strategyName ?? 'validated'}`;
      }

      const decRow = isCeo ? decisions[0] : null;
      const intentRow = isPaperExec ? intents[0] : null;
      const decAt = decRow ? decRow.decidedAt.toISOString() : intentRow ? intentRow.decidedAt.toISOString() : null;
      const decDetail = decRow
        ? `${decRow.symbol} verdict=${decRow.verdict}`
        : intentRow
          ? `${intentRow.symbol} intent=${intentRow.status}`
          : 'No decision generated in window';

      const matchingOrders = orders.filter((o) => {
        // The scanner and the CEO never place an order. Crediting them with the
        // brain's fills showed both as trading.
        if (isAutonomousScanner || isCeo) return false;
        if (isPaperExec || spec.id === 'api.order-service') return Boolean(o.executionIntentId || o.exitOfIntentId || o.placedByAgent);
        return o.placedByAgent === spec.telemetry.agent || o.placedByAgent === spec.id;
      });
      const filledOrder = matchingOrders.find((o) => o.status === 'FILLED');
      const reqOrder = matchingOrders[0];
      const execReqAt = reqOrder ? reqOrder.placedAt.toISOString() : null;

      let blocker: string | null = null;
      const isDormantSession = regComp?.status === 'dormant' || hbStatus === 'dormant';
      if (!procRunning) blocker = proc?.reason ?? `${spec.process} process offline`;
      else if (indianSession.state === 'AUTHENTICATION_FAILED' && spec.marketData.includes('dhan')) blocker = indianSession.reason;
      else if (regComp?.status === 'failing' || regComp?.evidence.runs?.lastStatus === 'error') blocker = regComp.reason;
      else if ((regComp?.evidence.activity?.errors24h ?? 0) > 0) blocker = `${regComp?.evidence.activity?.errors24h} agent error(s) in window`;
      else if (hbStatus === 'degraded' || latestHb?.lastError) blocker = latestHb?.lastError ?? regComp?.reason ?? 'degraded heartbeat';
      else if (isDormantSession) blocker = indianSession.reason;
      else if (regComp && !regComp.gateOn) blocker = spec.gate ? `${spec.gate.env}=false` : 'Gate disabled';
      else if (isSentinelOrch || isLayerA || isLayerB) {
        if (!lastAct && !obs) blocker = indianSession.isContinuousScanAllowed ? 'Awaiting /observe or /intelligence/reason call' : `${indianSession.state}: awaiting 09:15 IST`;
      }

      let operationalPhase: AgentEvidenceRow['operationalPhase'] = 'HEARTBEAT_ONLY';
      if (!procRunning) operationalPhase = 'STOPPED';
      else if (regComp?.status === 'failing' || (regComp?.evidence.activity?.errors24h ?? 0) > 0) operationalPhase = 'ERROR';
      else if (isDormantSession && !filledOrder) operationalPhase = 'DORMANT';
      else if (filledOrder) operationalPhase = 'PAPER_TRADING';
      else if (decAt || execReqAt) operationalPhase = 'DECIDING';
      else if (analysisAt || stratAt) operationalPhase = 'ANALYSING';
      else if (mktAt) operationalPhase = 'RECEIVING_DATA';
      else if (blocker || !hbAt) operationalPhase = 'BLOCKED';

      const activeProfile = profiles.find((p) => p.enabled && (p.agent === spec.telemetry.agent || (isAutonomousScanner && p.agent === 'autonomous-brain')));
      const marketLabel = scans[0]?.venue ?? (spec.venues?.join(' / ') || (spec.marketData.includes('dhan') || isLayerA || isLayerB ? 'NSE / BSE' : null));
      const actAt = iso(lastAct?.createdAt) ?? iso(regComp?.evidence.activity?.lastAt) ?? analysisAt;
      const assignedExchange = spec.venues?.join(' / ') ?? (spec.marketData.includes('dhan') ? 'NSE / BSE' : 'PLATFORM');
      const assignedInstruments = spec.instruments ?? [];
      const dataFreshnessMs = mktAt ? Math.max(0, now.getTime() - Date.parse(mktAt)) : null;
      const whyActiveOrDormant = !procRunning
        ? `${spec.process} process offline`
        : isDormantSession
          ? indianSession.reason
          : regComp?.gateOn === false
            ? `${spec.gate?.env ?? 'gate'} is disabled`
            : operationalPhase === 'ERROR'
              ? blocker ?? 'Recent failure'
              : spec.activePhases && !spec.activePhases.includes(indianSession.state)
                ? `Scheduled for ${spec.activePhases.join(', ')} (currently ${indianSession.state})`
                : `${indianSession.state} — ${regComp?.reason ?? 'active'}`;

      return {
        id: spec.id,
        name: spec.name,
        kind: spec.kind,
        layer: spec.layer,
        process: spec.process,
        source: spec.source,
        operationalPhase,
        blocker,
        currentStrategy: evLog?.strategyName ?? acceptedCand?.setupName ?? obs?.pattern ?? null,
        market: marketLabel,
        instrument: evLog?.symbol ?? lastAct?.detail?.match(/\b(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|SENSEX)\b/)?.[1] ?? scans[0]?.symbol ?? activeProfile?.symbol ?? null,
        timeframe: isAutonomousScanner || spec.id === 'api.strategy-core' ? '15m' : isLayerB ? '15m / 5m' : null,
        assignedExchange,
        assignedInstruments,
        currentSession: `${indianSession.state}${indianSession.preOpenSubPhase ? ` (${indianSession.preOpenSubPhase})` : ''}`,
        nextScheduledExecutionAt: spec.cadenceMs && !isDormantSession ? new Date(now.getTime() + spec.cadenceMs).toISOString() : indianSession.nextTransitionIst,
        marketDataLastAt: mktAt,
        dataFreshnessMs,
        latestObservation: obs ? `${obs.pattern} on ${obs.symbol} (${obs.category})` : lastAct?.detail ?? null,
        latestEvaluation: evLog ? `${evLog.symbol}: ${evLog.strategyName ?? evLog.outcome} (${evLog.verdict ?? evLog.outcome})` : acceptedCand ? `${acceptedCand.symbol}: ${acceptedCand.setupName ?? acceptedCand.setupId}` : null,
        whyActiveOrDormant,
        lastActivityAt: actAt,
        lastHeartbeatAt: hbAt,
        lastSuccessfulAnalysisAt: analysisAt,
        currentOperation: isDormantSession ? indianSession.reason : lastAct?.detail ?? regComp?.reason ?? spec.responsibilities[0] ?? 'Monitoring',
        stages: {
          processRunning: { ok: procRunning, at: iso(proc?.lastProbeAt), detail: proc?.reason ?? (spec.process === 'api' ? 'Host API process active' : 'Unknown') },
          agentInitialized: { ok: procRunning && (hasLease || Boolean(activeProfile) || regComp?.gateOn === true || Boolean(hbAt)), at: hbAt, detail: hasLease ? `Holds lease ${spec.telemetry.leaseJob}` : regComp?.gateOn === false ? 'Disabled by config gate' : 'Registered in process' },
          heartbeatReceived: { ok: Boolean(hbAt), at: hbAt, detail: hbAt ? `Heartbeat (${hbStatus})` : 'No ComponentHeartbeat emitted yet' },
          marketDataReceived: { ok: Boolean(mktAt), at: mktAt, detail: mktDetail },
          analysisPerformed: { ok: Boolean(analysisAt), at: analysisAt, detail: analysisDetail },
          strategyEvaluated: { ok: Boolean(stratAt), at: stratAt, detail: stratDetail },
          setupDetected: { ok: Boolean(setupAt), at: setupAt, detail: setupDetail },
          decisionGenerated: { ok: Boolean(decAt), at: decAt, detail: decDetail },
          executionRequested: { ok: Boolean(execReqAt), at: execReqAt, detail: execReqAt ? `${matchingOrders.length} order request(s)` : 'No execution requested in window' },
          paperOrderFilled: { ok: Boolean(filledOrder), at: filledOrder ? filledOrder.placedAt.toISOString() : null, detail: filledOrder ? `Filled ${filledOrder.instrument?.symbol ?? ''} order` : 'No filled paper order in window' },
        },
      };
    });

    const agentRows = rows.filter((r) => r.kind.includes('agent') || r.kind === 'intelligence-engine' || r.kind === 'orchestrator' || r.kind === 'strategy-module');
    const workers = rows.filter((r) => r.kind === 'background-worker' || r.kind === 'perceptor');

    const degradedAlerts: Array<{ componentId: string; status: string; detail: string; at: string | null }> = [];
    for (const c of reg?.components ?? []) {
      const hb = c.evidence.heartbeats[0];
      if (c.status === 'failing' || c.status === 'stale' || hb?.status === 'degraded' || hb?.status === 'error') {
        degradedAlerts.push({
          componentId: c.id,
          status: hb?.status === 'degraded' ? 'degraded' : c.status,
          detail: hb?.lastError ?? hb?.detail ?? c.reason,
          at: iso(hb?.lastBeatAt) ?? iso(c.evidence.activity?.lastAt),
        });
      }
    }
    for (const p of reg?.processes ?? []) {
      if (p.status === 'down') {
        degradedAlerts.push({ componentId: `process.${p.id}`, status: 'down', detail: p.reason, at: iso(p.lastProbeAt) });
      }
    }

    const orchComp = compMap.get('sentinel.orchestrator');
    const ceoComp = compMap.get('api.trader-ceo');

    return {
      generatedAt: now.toISOString(),
      windowHours: Math.min(Math.max(Number(hours) || 24, 1), 24 * 30),
      indianSession,
      dhanReadiness: sessionStatus?.dhanReadiness ?? null,
      preOpenSnapshot: sessionStatus?.preOpenSnapshot ?? null,
      marketScope: {
        indianOpen: bridgeMarketOpen || indianSession.isContinuousScanAllowed,
        intendedVenues: ['NSE', 'BSE', 'MCX'],
        activeAutonomousInstruments: autonomousIndianSpecs().map((s) => s.symbol),
        contextOnlyInstruments: ['BTCUSDT', 'GOLD'],
        btcGoldAutonomousDisabled: true,
        internationalObservationSymbols: [],
      },
      summary: {
        totalRegisteredAgents: agentRows.length,
        totalComponents: rows.length,
        runningAgents: agentRows.filter((a) => a.stages.processRunning.ok && a.stages.agentInitialized.ok).length,
        stoppedAgents: agentRows.filter((a) => a.operationalPhase === 'STOPPED').length,
        dormantAgents: agentRows.filter((a) => a.operationalPhase === 'DORMANT').length,
        analysingMarkets: agentRows.filter((a) => a.operationalPhase === 'ANALYSING' || a.operationalPhase === 'RECEIVING_DATA').length,
        waitingForOpportunities: agentRows.filter((a) => a.operationalPhase === 'HEARTBEAT_ONLY' || a.operationalPhase === 'BLOCKED').length,
        processingSetups: agentRows.filter((a) => a.stages.setupDetected.ok).length,
        executingPaperTrades: agentRows.filter((a) => a.operationalPhase === 'PAPER_TRADING').length,
        experiencingErrors: agentRows.filter((a) => a.operationalPhase === 'ERROR').length,
        backgroundWorkers: workers.length,
        activeWorkers: workers.filter((w) => w.stages.heartbeatReceived.ok || w.stages.agentInitialized.ok).length,
        infraHealth: {
          api: procMap.get('api')?.status ?? 'up',
          database: dbAlive ? 'up' : 'down',
          marketFeed: bridgeUp ? (liveTicksPerMin > 0 ? 'live' : 'connected') : dist?.bridge?.status ?? 'unknown',
          orchestrator: ceoComp?.status === 'failing' || orchComp?.status === 'failing' ? 'failing' : ceoComp?.status ?? orchComp?.status ?? 'unknown',
        },
      },
      degradedAlerts,
      agents: rows,
    };
  }

  async getDomainEvents(params: {
    hours?: number;
    limit?: number;
    agent?: string;
    symbol?: string;
    eventType?: string;
    correlationId?: string;
  }) {
    const since = this.since(params.hours ?? 24);
    const take = Math.min(Math.max(Number(params.limit) || 120, 10), 400);
    const filterSym = params.symbol?.trim().toUpperCase();
    const filterAgent = params.agent?.trim().toLowerCase();
    const filterCorr = params.correlationId?.trim();
    const filterType = params.eventType?.trim();

    const [activities, runs, scans, candidates, decisions, evalLogs, intents, orders, autoTrades, heartbeats] = await Promise.all([
      this.prisma.agentActivity.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 150 }).catch(() => []),
      this.prisma.agentRun.findMany({ where: { startedAt: { gte: since } }, orderBy: { startedAt: 'desc' }, take: 100 }).catch(() => []),
      this.prisma.autonomousScan.findMany({ where: { signalBarAt: { gte: since } }, orderBy: { signalBarAt: 'desc' }, take: 100 }).catch(() => []),
      this.prisma.autonomousCandidate.findMany({ where: { decidedAt: { gte: since } }, orderBy: { decidedAt: 'desc' }, take: 100 }).catch(() => []),
      this.prisma.traderCeoDecision.findMany({ where: { decidedAt: { gte: since } }, orderBy: { decidedAt: 'desc' }, take: 100 }).catch(() => []),
      this.prisma.executionEvaluationLog.findMany({ where: { at: { gte: since } }, orderBy: { at: 'desc' }, take: 100 }).catch(() => []),
      this.prisma.executionIntent.findMany({ where: { decidedAt: { gte: since } }, orderBy: { decidedAt: 'desc' }, take: 80 }).catch(() => []),
      this.prisma.order
        .findMany({
          where: {
            placedAt: { gte: since },
            OR: [{ executionIntentId: { not: null } }, { exitOfIntentId: { not: null } }, { placedByAgent: { not: null } }],
          },
          include: {
            instrument: { select: { symbol: true, exchange: true } },
            executionIntent: { select: { agent: true } },
            exitOfIntent: { select: { agent: true } },
          },
          orderBy: { placedAt: 'desc' },
          take: 80,
        })
        .catch(() => []),
      this.prisma.autonomousTrade.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 80 }).catch(() => []),
      this.prisma.componentHeartbeat.findMany({ where: { lastBeatAt: { gte: since } }, orderBy: { lastBeatAt: 'desc' }, take: 60 }).catch(() => []),
    ]);

    const events: DomainTelemetryEvent[] = [];

    for (const r of runs) {
      events.push({
        id: `run-${r.runId}`,
        timestamp: r.startedAt.toISOString(),
        agentId: r.system === 'sentinel' ? 'sentinel.orchestrator' : 'api.autonomous-observer',
        serviceId: r.system,
        eventType: r.status === 'error' ? 'AGENT_ERROR' : 'ANALYSIS_COMPLETED',
        market: r.symbol === 'BTCUSDT' ? 'BINANCE' : r.symbol ? 'NSE' : null,
        instrument: r.symbol,
        timeframe: r.trigger === 'watch' || r.system === 'autonomous' ? '15m' : null,
        correlationId: r.runId,
        status: r.status === 'error' ? 'error' : 'ok',
        detail: `${r.system} ${r.trigger} pass (${r.agentsRan?.length ?? 0} agents ran${r.surfaced ? ', surfaced' : ''})`,
        error: r.error,
        payload: { trigger: r.trigger, agentsRan: r.agentsRan, surfaced: r.surfaced, confidence: r.confidence, durationMs: r.durationMs },
      });
    }

    for (const a of activities) {
      const eventType: DomainEventType =
        a.state === 'error'
          ? 'AGENT_ERROR'
          : a.state === 'thinking'
            ? 'ANALYSIS_STARTED'
            : a.state === 'sending' || a.state === 'done'
              ? 'ANALYSIS_COMPLETED'
              : 'AGENT_STARTED';
      events.push({
        id: `act-${a.id}`,
        timestamp: a.createdAt.toISOString(),
        agentId: a.agent,
        serviceId: a.system,
        eventType,
        market: null,
        instrument: a.detail?.match(/\b(NIFTY|BANKNIFTY|SENSEX|GOLD|BTCUSDT)\b/)?.[1] ?? null,
        timeframe: null,
        correlationId: a.runId,
        status: a.state === 'error' ? 'error' : 'ok',
        detail: a.detail ?? `${a.agent} -> ${a.state}`,
        payload: { state: a.state, peer: a.peer, durationMs: a.durationMs },
      });
    }

    for (const s of scans) {
      if (!s.signalBarAt) continue;
      events.push({
        id: `scan-${s.id}`,
        timestamp: s.signalBarAt.toISOString(),
        agentId: 'api.autonomous-setup-scanner',
        serviceId: 'api',
        eventType: s.candidateCount > 0 ? 'STRATEGY_EVALUATED' : 'MARKET_DATA_RECEIVED',
        market: s.venue,
        instrument: s.symbol,
        timeframe: '15m',
        correlationId: s.id,
        status: 'ok',
        detail: `Scanned ${s.symbol} (${s.venue}) regime=${s.regime}: ${s.candidateCount} candidate(s), ${s.acceptedCount} accepted`,
        payload: { spot: Number(s.lastPrice), candidateCount: s.candidateCount, acceptedCount: s.acceptedCount, sentinelVerdict: s.sentinelVerdict },
      });
    }

    for (const c of candidates) {
      events.push({
        id: `cand-${c.id}`,
        timestamp: c.decidedAt.toISOString(),
        agentId: 'api.autonomous-setup-scanner',
        serviceId: 'api',
        eventType: c.accepted ? 'SETUP_DETECTED' : 'SETUP_REJECTED',
        market: c.venue,
        instrument: c.symbol,
        timeframe: c.timeframe,
        correlationId: c.id,
        status: c.accepted ? 'ok' : 'blocked',
        detail: c.accepted
          ? `Setup ${c.setupName ?? c.setupId} (${c.direction ?? c.bias}) validated (quality ${c.quality ?? 'n/a'})`
          : `Setup ${c.setupName ?? c.setupId} rejected (${c.rejectionReason ?? c.executionRefusal ?? 'criteria not met'}): ${c.executionDetail ?? 'scan gate'}`,
        payload: { scanId: c.scanId, setupId: c.setupId, direction: c.direction, quality: c.quality, executionRefusal: c.executionRefusal },
      });
    }

    for (const d of decisions) {
      events.push({
        id: `ceo-${d.id}`,
        timestamp: d.decidedAt.toISOString(),
        agentId: 'api.trader-ceo',
        serviceId: 'api',
        eventType: 'DECISION_MADE',
        market: d.venue,
        instrument: d.symbol,
        timeframe: null,
        correlationId: d.id,
        status: d.verdict === 'REJECT' || d.verdict === 'HALTED' ? 'blocked' : 'ok',
        detail: `Trader CEO [${d.path}] ${d.symbol} -> ${d.verdict}: ${d.summary}`,
        payload: { path: d.path, mode: d.mode, engineEnabled: d.engineEnabled, candidateId: d.candidateId, intentId: d.intentId, supporting: d.supporting, opposing: d.opposing },
      });
    }

    for (const ev of evalLogs) {
      const passed = ev.outcome === 'SUBMITTED' || ev.outcome === 'FILLED' || ev.outcome === 'PLANNED';
      const evType: DomainEventType = passed ? 'RISK_CHECK_PASSED' : 'RISK_CHECK_FAILED';
      events.push({
        id: `eval-${ev.id}`,
        timestamp: ev.at.toISOString(),
        agentId: ev.agent,
        serviceId: 'api',
        eventType: evType,
        market: 'NSE',
        instrument: ev.symbol,
        timeframe: '15m',
        correlationId: null,
        status: passed ? 'ok' : 'blocked',
        detail: `${ev.outcome}${ev.strategyName ? ` (${ev.strategyName})` : ''}: ${ev.reason}`,
        payload: { verdict: ev.verdict, checkId: ev.checkId, confidence: ev.confidence != null ? Number(ev.confidence) : null, marketState: ev.marketState },
      });
    }

    for (const i of intents) {
      const ok = i.status !== 'REJECTED' && i.status !== 'FAILED';
      events.push({
        id: `intent-${i.id}`,
        timestamp: i.decidedAt.toISOString(),
        agentId: i.agent,
        serviceId: 'api',
        eventType: ok ? 'RISK_CHECK_PASSED' : 'RISK_CHECK_FAILED',
        market: 'NSE',
        instrument: i.contractSymbol,
        timeframe: null,
        correlationId: i.id,
        status: ok ? 'ok' : 'blocked',
        detail: `Intent ${i.status} (${i.strategyName ?? 'strategy'}) · conf ${i.confidence}%${i.rejectReason ? `: ${i.rejectReason}` : ''}`,
        error: i.rejectReason,
        payload: { sentinelRunId: i.sentinelRunId, side: i.side, quantity: i.quantity, strike: i.strike == null ? null : Number(i.strike) },
      });
    }

    for (const o of orders) {
      const filled = o.status === 'FILLED';
      events.push({
        id: `order-${o.id}`,
        timestamp: o.placedAt.toISOString(),
        agentId: o.placedByAgent ?? o.executionIntent?.agent ?? o.exitOfIntent?.agent ?? 'unknown',
        serviceId: 'api',
        eventType: filled ? 'PAPER_ORDER_FILLED' : 'PAPER_ORDER_CREATED',
        market: o.instrument?.exchange ?? 'NSE',
        instrument: o.instrument?.symbol ?? o.instrumentId,
        timeframe: null,
        correlationId: o.executionIntentId ?? o.exitOfIntentId ?? o.id,
        status: o.status === 'REJECTED' ? 'error' : 'ok',
        detail: `${o.side} ${o.quantity} ${o.instrument?.symbol ?? ''} [${o.status}]${o.avgFillPrice ? ` @ ${o.avgFillPrice}` : ''}`,
        error: o.rejectReason,
        payload: { orderId: o.id, executionIntentId: o.executionIntentId, exitOfIntentId: o.exitOfIntentId, avgFillPrice: o.avgFillPrice != null ? Number(o.avgFillPrice) : null },
      });
    }

    for (const t of autoTrades) {
      events.push({
        id: `trade-${t.id}`,
        timestamp: (t.entryAt ?? t.createdAt).toISOString(),
        agentId: 'autonomous-brain',
        serviceId: 'api',
        // Only a filled trade opened a position. A claim still waiting on its
        // order, or one that failed, was reported as opened too.
        eventType:
          t.positionStatus === 'CLOSED'
            ? 'POSITION_CLOSED'
            : t.positionStatus === 'OPEN'
              ? 'POSITION_OPENED'
              : t.positionStatus === 'FAILED'
                ? 'AGENT_ERROR'
                : 'RISK_CHECK_PASSED',
        market: t.venue,
        instrument: t.tradedSymbol,
        timeframe: '15m',
        correlationId: t.candidateId,
        status: t.positionStatus === 'FAILED' ? 'error' : 'ok',
        detail: `Path B ${t.direction} ${t.tradedSymbol} (${t.positionStatus})${t.positionStatus === 'FAILED' && t.exitReason ? `: ${t.exitReason}` : ''}${t.realizedPnl != null ? ` P&L=${t.realizedPnl}` : ''}`,
        payload: { tradeId: t.id, entryOrderId: t.entryOrderId, exitOrderId: t.exitOrderId, origin: t.origin, realizedR: t.realizedR != null ? Number(t.realizedR) : null },
      });
    }

    for (const hb of heartbeats) {
      const evType: DomainEventType =
        hb.status === 'error'
          ? 'AGENT_ERROR'
          : hb.status === 'degraded' && hb.detail?.toLowerCase().includes('stale')
            ? 'DATA_STALE'
            : 'AGENT_HEARTBEAT';
      events.push({
        id: `hb-${hb.id}`,
        timestamp: hb.lastBeatAt.toISOString(),
        agentId: hb.componentId,
        serviceId: hb.process,
        eventType: evType,
        market: null,
        instrument: null,
        timeframe: null,
        correlationId: hb.instanceId,
        status: hb.status === 'error' ? 'error' : hb.status === 'degraded' ? 'degraded' : hb.status === 'disabled' ? 'blocked' : 'ok',
        detail: hb.detail ?? `Heartbeat ${hb.status}`,
        error: hb.lastError,
        payload: { beatCount: hb.beatCount, errorCount: hb.errorCount },
      });
    }

    const filtered = events.filter((e) => {
      if (filterType && e.eventType !== filterType) return false;
      if (filterSym && e.instrument?.toUpperCase() !== filterSym) return false;
      if (filterAgent && !`${e.agentId} ${e.serviceId}`.toLowerCase().includes(filterAgent)) return false;
      if (filterCorr && e.correlationId !== filterCorr && !JSON.stringify(e.payload ?? '').includes(filterCorr)) return false;
      return true;
    });

    filtered.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    return {
      generatedAt: new Date().toISOString(),
      totalMatched: filtered.length,
      items: filtered.slice(0, take),
    };
  }

  async getAgentTimeline(componentOrAgentId: string, hours = 24) {
    const overview = await this.getEcosystemOverview(hours);
    const needle = componentOrAgentId.trim();
    const spec = componentById(needle) ?? COMPONENTS.find((c) => c.telemetry.agent === needle);
    const agent = overview.agents.find((a) => a.id === needle || a.id === spec?.id) ?? null;

    if (!spec && !agent) {
      throw new NotFoundException(`No component or agent matches "${needle}"`);
    }

    const filterKey = spec?.telemetry.agent ?? spec?.id ?? needle;
    const eventsRes = await this.getDomainEvents({ hours, agent: filterKey, limit: 150 });
    const idEvents =
      spec && spec.telemetry.agent && spec.telemetry.agent !== spec.id
        ? await this.getDomainEvents({ hours, agent: spec.id, limit: 60 })
        : { items: [] };

    const merged = new Map<string, DomainTelemetryEvent>();
    for (const ev of [...eventsRes.items, ...idEvents.items]) merged.set(ev.id, ev);
    const timeline = [...merged.values()].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

    return {
      component: spec ?? null,
      state: agent,
      timeline,
    };
  }

  async traceCorrelation(rawId: string) {
    const id = rawId.trim();
    if (!id) throw new NotFoundException('Correlation ID is required');

    const [runById, scanById, candById, decById, intentById, orderById, tradeById] = await Promise.all([
      this.prisma.agentRun.findUnique({ where: { runId: id } }).catch(() => null),
      this.prisma.autonomousScan.findUnique({ where: { id } }).catch(() => null),
      this.prisma.autonomousCandidate.findUnique({ where: { id }, include: { scan: true, trade: true, outcome: true } }).catch(() => null),
      this.prisma.traderCeoDecision.findUnique({ where: { id } }).catch(() => null),
      this.prisma.executionIntent.findUnique({ where: { id }, include: { profile: true, outcome: true, position: true } }).catch(() => null),
      this.prisma.order
        .findUnique({
          where: { id },
          include: {
            instrument: true,
            trades: true,
            executionIntent: { include: { profile: true, outcome: true, position: true } },
            exitOfIntent: { include: { profile: true, outcome: true, position: true } },
          },
        })
        .catch(() => null),
      this.prisma.autonomousTrade.findUnique({ where: { id }, include: { candidate: { include: { scan: true, outcome: true } } } }).catch(() => null),
    ]);

    let candidate = candById ?? (tradeById ? await this.prisma.autonomousCandidate.findUnique({ where: { id: tradeById.candidateId }, include: { scan: true, trade: true, outcome: true } }).catch(() => null) : null);
    if (!candidate && decById?.candidateId) {
      candidate = await this.prisma.autonomousCandidate.findUnique({ where: { id: decById.candidateId }, include: { scan: true, trade: true, outcome: true } }).catch(() => null);
    }
    if (!candidate && orderById) {
      const autoForOrder = await this.prisma.autonomousTrade
        .findFirst({
          where: { OR: [{ entryOrderId: orderById.id }, { exitOrderId: orderById.id }] },
          select: { candidateId: true },
        })
        .catch(() => null);
      if (autoForOrder?.candidateId) {
        candidate = await this.prisma.autonomousCandidate.findUnique({ where: { id: autoForOrder.candidateId }, include: { scan: true, trade: true, outcome: true } }).catch(() => null);
      }
    }

    const scan = scanById ?? candidate?.scan ?? null;
    const autoTrade = tradeById ?? candidate?.trade ?? null;

    let intent =
      intentById ??
      (orderById?.executionIntent
        ? orderById.executionIntent
        : orderById?.exitOfIntent
          ? orderById.exitOfIntent
          : null);
    if (!intent && decById?.intentId) {
      intent = await this.prisma.executionIntent.findUnique({ where: { id: decById.intentId }, include: { profile: true, outcome: true, position: true } }).catch(() => null);
    }
    if (!intent && runById) {
      intent = await this.prisma.executionIntent.findFirst({ where: { sentinelRunId: runById.runId }, include: { profile: true, outcome: true, position: true } }).catch(() => null);
    }

    const decision =
      decById ??
      (await this.prisma.traderCeoDecision
        .findFirst({
          where: {
            OR: [
              ...(candidate ? [{ candidateId: candidate.id }] : []),
              ...(intent ? [{ intentId: intent.id }] : []),
              ...(scan ? [{ scanId: scan.id }] : []),
            ],
          },
          orderBy: { decidedAt: 'desc' },
        })
        .catch(() => null));

    const runId = runById?.runId ?? intent?.sentinelRunId ?? null;
    const [run, activities, order, exitOrder, notebookEntries] = await Promise.all([
      runById ?? (runId ? this.prisma.agentRun.findUnique({ where: { runId } }).catch(() => null) : Promise.resolve(null)),
      runId ? this.prisma.agentActivity.findMany({ where: { runId }, orderBy: { createdAt: 'asc' }, take: 200 }).catch(() => []) : Promise.resolve([]),
      orderById ??
        (intent
          ? this.prisma.order.findFirst({ where: { executionIntentId: intent.id }, include: { instrument: true, trades: true } }).catch(() => null)
          : autoTrade?.entryOrderId
            ? this.prisma.order.findUnique({ where: { id: autoTrade.entryOrderId }, include: { instrument: true, trades: true } }).catch(() => null)
            : Promise.resolve(null)),
      autoTrade?.exitOrderId
        ? this.prisma.order.findUnique({ where: { id: autoTrade.exitOrderId }, include: { instrument: true, trades: true } }).catch(() => null)
        : intent
          ? this.prisma.order.findFirst({ where: { exitOfIntentId: intent.id }, include: { instrument: true, trades: true } }).catch(() => null)
          : Promise.resolve(null),
      this.prisma.intelligenceNotebookEntry
        .findMany({
          where: {
            OR: [
              ...(decision ? [{ linkedDecisionId: decision.id }] : []),
              ...(intent ? [{ linkedIntentId: intent.id }] : []),
              ...(autoTrade ? [{ linkedTradeId: autoTrade.id }] : []),
            ],
          },
          take: 10,
        })
        .catch(() => []),
    ]);

    if (!run && !scan && !candidate && !decision && !intent && !order && !autoTrade) {
      throw new NotFoundException(`No run, scan, decision, intent, order, or trade found for correlation ID "${id}"`);
    }

    const stages = [
      {
        stage: '1. Market Data & Scan',
        present: Boolean(scan || run),
        at: (scan?.signalBarAt ?? run?.startedAt)?.toISOString() ?? null,
        summary: scan ? `${scan.symbol} (${scan.venue}) spot=${scan.lastPrice ?? 'n/a'} regime=${scan.regime}` : run ? `${run.system} run (${run.symbol ?? 'NIFTY'})` : 'Not recorded',
        data: scan ?? run ?? null,
      },
      {
        stage: '2. Agent Evaluation',
        present: Boolean(activities.length || candidate || run),
        at: (activities[0]?.createdAt ?? candidate?.decidedAt ?? run?.startedAt)?.toISOString() ?? null,
        summary: activities.length ? `${activities.length} transition(s) across ${run?.agentsRan?.length ?? 0} agents` : candidate ? `Candidate ${candidate.setupName ?? candidate.setupId} (${candidate.direction ?? candidate.bias})` : 'No agent transitions linked',
        data: { run, activitiesCount: activities.length, activities: activities.slice(0, 30), candidate },
      },
      {
        stage: '3. Trader CEO Decision',
        present: Boolean(decision),
        at: decision?.decidedAt.toISOString() ?? null,
        summary: decision ? `${decision.verdict} [${decision.path}] (+${decision.supporting} / -${decision.opposing}): ${decision.summary}` : 'No Trader CEO verdict recorded for this item',
        data: decision ?? null,
      },
      {
        stage: '4. Risk & Paper Execution Request',
        present: Boolean(intent || candidate?.accepted === false || autoTrade),
        at: (intent?.decidedAt ?? autoTrade?.createdAt ?? candidate?.decidedAt)?.toISOString() ?? null,
        summary: intent
          ? `Intent ${intent.id.slice(0, 8)} (${intent.status})${intent.rejectReason ? `: ${intent.rejectReason}` : ''}`
          : autoTrade
            ? `Autonomous Trade claimed (${autoTrade.orderStatus}) · origin=${autoTrade.origin ?? 'brain'}`
            : candidate && !candidate.accepted
              ? `Refused (${candidate.rejectionReason ?? candidate.executionRefusal ?? 'gate'}): ${candidate.executionDetail ?? ''}`
              : 'No execution intent requested',
        data: intent ?? null,
      },
      {
        stage: '5. StartOva Paper Order & Fill',
        present: Boolean(order),
        at: order?.placedAt.toISOString() ?? null,
        summary: order ? `Order ${order.id.slice(0, 8)}: ${order.side} ${order.quantity} ${order.instrument?.symbol ?? ''} [${order.status}]${order.avgFillPrice ? ` @ ${order.avgFillPrice}` : ''}` : 'No OMS order placed',
        data: order ?? null,
      },
      {
        stage: '6. Position & Closure / P&L',
        present: Boolean(autoTrade || intent?.position || intent?.outcome || exitOrder),
        at: (autoTrade?.exitAt ?? intent?.position?.exitDecidedAt ?? exitOrder?.placedAt ?? autoTrade?.entryAt)?.toISOString() ?? null,
        summary: autoTrade
          ? `${autoTrade.positionStatus} · exit=${autoTrade.exitReason ?? 'open'} · P&L=${autoTrade.realizedPnl ?? '0'}`
          : intent?.outcome
            ? `${intent.outcome.result} · P&L=${intent.outcome.realizedPnl}`
            : intent?.position
              ? `${intent.position.state} (entry ${intent.position.entryPrice}, stop ${intent.position.stopPrice})`
              : 'No position opened',
        data: { autoTrade, position: intent?.position ?? null, outcome: intent?.outcome ?? candidate?.outcome ?? null, exitOrder, notebookEntries },
      },
    ];

    return {
      queriedId: id,
      correlationIds: {
        runId,
        scanId: scan?.id ?? null,
        candidateId: candidate?.id ?? null,
        decisionId: decision?.id ?? null,
        intentId: intent?.id ?? null,
        orderId: order?.id ?? null,
        exitOrderId: exitOrder?.id ?? null,
        tradeId: autoTrade?.id ?? null,
      },
      stages,
    };
  }
}
