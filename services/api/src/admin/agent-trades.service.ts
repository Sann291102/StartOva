import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { autonomousExecutionEnabled } from '../autonomous/setup-scanner.service';
import { agentName } from '../common/agent-names';
import { STAGE_LABEL, brainStage, intentStage, tradeStatusWord, type AgentStatusWord, type TradeStage } from '../common/agent-trade-stage';
import { ExecutionControlService } from '../paper-execution/execution-control.service';
import { AUTONOMOUS_AGENT } from '../paper-execution/execution-ownership';
import { rejectCheckLabel } from '../paper-execution/execution-policy';
import { PositionManagerService } from '../paper-execution/position-manager.service';
import { institutionalOn, paperMode } from '../institutional/switches';
import { INSTITUTIONAL_AGENTS, institutionalCheckLabel } from '../paper-execution/institutional-execution';
import { ZONE_AGENT, zoneCheckLabel } from '../paper-execution/zone-execution';
import { PrismaService } from '../prisma/prisma.service';
import { MarketPriceService } from '../sim/market-price.service';
import { ceoMode } from '../trader-ceo/ceo-synthesis';

const SCANNER_AGENT = 'autonomous-setup-scanner';
const POSITION_AGENT = 'autonomous-position-manager';
const CEO_AGENT = 'trader-ceo';

/** Rows listed per request, per path and in total. */
const MAX_ROWS = 100;
const MAX_POSITIONS = 100;
/** An option mark reads the bridge's chain; the console polls every 3 s, so one read serves several polls. */
const MARK_TTL_MS = 10_000;

export interface AgentRoleRef {
  id: string;
  name: string;
}

/** Who did what on one trade. `authorizedBy` is words: approval is a set of gates, not one agent. */
export interface TradeActors {
  identifiedBy: AgentRoleRef;
  authorizedBy: string;
  executedBy: AgentRoleRef;
  managedBy: AgentRoleRef;
}

export interface AgentOpportunity extends TradeActors {
  id: string;
  path: 'brain' | 'intent';
  at: string;
  symbol: string;
  contract: string | null;
  setup: string | null;
  stage: TradeStage;
  stageLabel: string;
  status: AgentStatusWord | null;
  ceoVerdict: string | null;
  /** Why it was traded, refused or failed, exactly as recorded at the time. Null when nothing was recorded. */
  reason: string | null;
  /** Why a closed trade was exited (STOP, TARGET, ...). Null while it is open or was never one. */
  exitReason: string | null;
  orderId: string | null;
  tradeId: string | null;
}

const ref = (id: string): AgentRoleRef => ({ id, name: agentName(id) });
const num = (v: Prisma.Decimal | number | null | undefined): number | null => (v == null ? null : Number(v));

function brainActors(verdict: { verdict: string; mode: string } | undefined, refusal: string | null): TradeActors {
  const ceoGated = verdict?.mode === 'active';
  return {
    identifiedBy: ref(SCANNER_AGENT),
    authorizedBy: refusal?.startsWith('ceo-')
      ? 'Stopped by the Trader CEO'
      : refusal && refusal !== 'order-failed' && refusal !== 'execution-error'
        ? 'Refused by the execution gates'
        : ceoGated
          ? 'Trader CEO, then the execution gates'
          : 'Execution gates (the Trader CEO did not gate this one)',
    executedBy: ref(AUTONOMOUS_AGENT),
    managedBy: ref(POSITION_AGENT),
  };
}

function intentActors(agent: string, refused = false): TradeActors {
  return { identifiedBy: ref(agent), authorizedBy: refused ? 'Refused by the execution policy gates' : 'Execution policy gates', executedBy: ref(agent), managedBy: ref(agent) };
}

/**
 * Every agent's paper trading in one read, for the operator console.
 *
 * Two executors record their trades in different tables: the Sentinel and zone
 * agents in `ExecutionIntent` / `ExecutionPosition`, the autonomous brain in
 * `AutonomousTrade`. The console's position list read only the first, so a
 * position the brain opened was filled, managed and visible nowhere.
 *
 * Read-only: nothing here places, closes or arms anything. Admin only, because
 * open agent positions and their levels are never shown to customers.
 */
@Injectable()
export class AgentTradesService {
  private readonly logger = new Logger(AgentTradesService.name);
  /** Per-process and safe to lose: a second replica only reads the price again. */
  private readonly marks = new Map<string, { at: number; ltp: number | null }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly managed: PositionManagerService,
    private readonly control: ExecutionControlService,
    private readonly marketPrice: MarketPriceService,
  ) {}

  /** Every open agent position, whichever executor holds it, newest first. */
  async positions(now: Date = new Date()) {
    const [intentRows, brainRows] = await Promise.all([this.managed.liveState(), this.brainPositions(now)]);
    const accounts = await this.accountsOf(intentRows.map((p) => p.positionId));
    const mapped = intentRows.map((p) => ({
      ...p,
      source: 'intent' as const,
      agentName: agentName(p.agent),
      status: (p.state === 'EXITING' ? 'Executing' : 'Monitoring') as AgentStatusWord,
      account: accounts.get(p.positionId) ?? null,
      reason: null as string | null,
      ...intentActors(p.agent),
    }));
    return [...mapped, ...brainRows].sort((a, b) => b.entryAt.localeCompare(a.entryAt));
  }

  private async accountsOf(positionIds: string[]): Promise<Map<string, string>> {
    if (!positionIds.length) return new Map();
    const rows = await this.prisma.executionPosition.findMany({
      where: { id: { in: positionIds } },
      select: { id: true, profile: { select: { account: { select: { email: true } } } } },
    });
    return new Map(rows.map((r) => [r.id, r.profile.account.email]));
  }

  private async brainPositions(now: Date) {
    const trades = await this.prisma.autonomousTrade.findMany({
      where: { positionStatus: { in: ['OPEN', 'PENDING'] } },
      orderBy: { createdAt: 'desc' },
      take: MAX_POSITIONS,
      include: { candidate: { select: { setupId: true, setupName: true, setupVersion: true, regime: true, quality: true, bias: true } } },
    });
    if (!trades.length) return [];
    const orderIds = trades.map((t) => t.entryOrderId).filter((x): x is string => !!x);
    const [profiles, orders, verdicts, marks] = await Promise.all([
      this.prisma.executionProfile.findMany({
        where: { agent: AUTONOMOUS_AGENT, symbol: { in: trades.map((t) => t.symbol) } },
        select: { symbol: true, name: true, enabled: true, squareOffMinute: true, account: { select: { email: true } } },
      }),
      this.prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, status: true, user: { select: { email: true } } } }),
      this.prisma.traderCeoDecision.findMany({
        where: { candidateId: { in: trades.map((t) => t.candidateId) } },
        select: { candidateId: true, verdict: true, mode: true },
      }),
      Promise.all(trades.map((t) => (t.positionStatus === 'OPEN' ? this.mark(t.tradedSymbol, t.instrumentId, now) : null))),
    ]);
    const profileOf = new Map(profiles.map((p) => [p.symbol, p]));
    const orderOf = new Map(orders.map((o) => [o.id, o]));
    const verdictOf = new Map(verdicts.map((v) => [v.candidateId, v]));

    return trades.map((t, i) => {
      const profile = profileOf.get(t.symbol);
      const order = t.entryOrderId ? orderOf.get(t.entryOrderId) : undefined;
      const open = t.positionStatus === 'OPEN';
      const entry = Number(t.actualFillPrice ?? t.plannedEntry);
      const quantity = t.filledQuantity || t.quantity;
      const last = marks[i];
      const initialStop = Number(t.initialStop);
      const stop = Number(t.currentStop);
      const long = t.direction === 'long';
      return {
        source: 'brain' as const,
        positionId: t.id,
        intentId: null,
        profileName: profile?.name ?? AUTONOMOUS_AGENT,
        agent: AUTONOMOUS_AGENT,
        agentName: agentName(AUTONOMOUS_AGENT),
        profileEnabled: profile?.enabled ?? false,
        symbol: t.symbol,
        contractSymbol: t.tradedSymbol,
        optionType: t.optionType,
        strike: num(t.strike),
        side: long ? ('long' as const) : ('short' as const),
        // PENDING is an order in flight, not a position. It is listed because it
        // holds the symbol, and it says what it is.
        state: open ? ('OPEN' as const) : ('PENDING' as const),
        status: (open ? 'Monitoring' : 'Executing') as AgentStatusWord,
        account: order?.user.email ?? profile?.account.email ?? null,
        strategyId: t.candidate.setupId,
        strategyName: t.candidate.setupName,
        strategyVersion: t.candidate.setupVersion,
        regime: t.candidate.regime,
        indexDirection: t.candidate.bias,
        confidence: t.candidate.quality,
        quantity,
        entryPrice: entry,
        entryAt: (t.entryAt ?? t.createdAt).toISOString(),
        lastPrice: last?.ltp ?? null,
        lastPriceAt: last?.ltp != null ? new Date(last.at).toISOString() : null,
        lastEvaluatedAt: t.lastManagedAt?.toISOString() ?? null,
        stopPrice: initialStop,
        targetPrice: Number(t.initialTarget),
        trailPrice: t.trailActivated ? stop : null,
        trailSteps: t.trailSteps,
        effectiveStop: stop,
        highWaterPrice: Number(t.highWaterPrice ?? entry),
        // Null while no price is available: never a made-up zero.
        unrealizedPnl: open && last?.ltp != null ? Math.round((long ? last.ltp - entry : entry - last.ltp) * quantity * 100) / 100 : null,
        exitReason: t.exitReason,
        exitDetail: null as string | null,
        squareOffMinute: profile?.squareOffMinute ?? null,
        trailStepPoints: null as number | null,
        trailHistory: [] as Array<{ from: number | null; to: number; at: string; reason: string }>,
        reason: t.decisionReason,
        ...brainActors(verdictOf.get(t.candidateId), null),
      };
    });
  }

  /** The contract's last price, or null when the feed has none. */
  private async mark(symbol: string, instrumentId: string | null, now: Date): Promise<{ at: number; ltp: number | null }> {
    const cached = this.marks.get(symbol);
    if (cached && now.getTime() - cached.at < MARK_TTL_MS) return cached;
    let ltp: number | null = null;
    try {
      const instrument = instrumentId ? await this.prisma.instrument.findUnique({ where: { id: instrumentId } }) : null;
      if (instrument) {
        const price = await this.marketPrice.getPrice(instrument);
        // The feed sends 0 for "no value"; it is not a price.
        if (Number.isFinite(price.ltp) && price.ltp > 0) ltp = price.ltp;
      }
    } catch (err) {
      this.logger.debug(`no mark for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
    }
    const entry = { at: now.getTime(), ltp };
    if (this.marks.size > MAX_POSITIONS * 2) this.marks.clear();
    this.marks.set(symbol, entry);
    return entry;
  }

  /**
   * What the agents saw, planned, were allowed to do, and did, in a window.
   * Each count is a separate fact read from its own rows, so an opportunity or
   * a plan is never counted as a trade.
   */
  async activity(rawHours?: unknown, now: Date = new Date()) {
    const hours = Math.min(Math.max(Math.floor(Number(rawHours)) || 24, 1), 24 * 30);
    const since = new Date(now.getTime() - hours * 3_600_000);
    const candidateWindow = { decidedAt: { gte: since } };
    const tradeWindow = { createdAt: { gte: since } };

    const [
      control, candidatesAll, candidatesAccepted, ceoTrade, tradeGroups, tradesWithOrder, intentGroups, intentsWithOrder,
      gateRefused, gateErrored, openIntents, openTrades, candidates, intents, profiles, skippedGroups,
    ] = await Promise.all([
      this.control.state(),
      this.prisma.autonomousCandidate.count({ where: candidateWindow }),
      this.prisma.autonomousCandidate.count({ where: { ...candidateWindow, accepted: true } }),
      this.prisma.traderCeoDecision.count({ where: { ...candidateWindow, verdict: 'TRADE' } }),
      this.prisma.autonomousTrade.groupBy({ by: ['positionStatus'], where: tradeWindow, _count: { _all: true } }),
      this.prisma.autonomousTrade.count({ where: { ...tradeWindow, entryOrderId: { not: null } } }),
      this.prisma.executionIntent.groupBy({ by: ['status'], where: candidateWindow, _count: { _all: true } }),
      this.prisma.executionIntent.count({ where: { ...candidateWindow, order: { isNot: null } } }),
      this.prisma.autonomousCandidate.count({
        where: { ...candidateWindow, accepted: true, trade: { is: null }, executionRefusal: { not: null, notIn: ['order-failed', 'execution-error'] } },
      }),
      this.prisma.autonomousCandidate.count({
        where: { ...candidateWindow, accepted: true, trade: { is: null }, executionRefusal: { in: ['order-failed', 'execution-error'] } },
      }),
      this.prisma.executionPosition.groupBy({ by: ['profileId', 'state'], where: { state: { in: ['OPEN', 'EXITING'] } }, _count: { _all: true } }),
      this.prisma.autonomousTrade.groupBy({ by: ['positionStatus'], where: { positionStatus: { in: ['OPEN', 'PENDING'] } }, _count: { _all: true } }),
      this.prisma.autonomousCandidate.findMany({
        where: { ...candidateWindow, accepted: true },
        orderBy: { decidedAt: 'desc' },
        take: MAX_ROWS,
        select: {
          id: true, decidedAt: true, symbol: true, setupName: true, accepted: true, executionRefusal: true, executionDetail: true,
          trade: { select: { id: true, tradedSymbol: true, positionStatus: true, entryOrderId: true, exitReason: true, decisionReason: true } },
        },
      }),
      this.prisma.executionIntent.findMany({
        where: candidateWindow,
        orderBy: { decidedAt: 'desc' },
        take: MAX_ROWS,
        select: {
          id: true, decidedAt: true, agent: true, symbol: true, contractSymbol: true, strategyName: true, status: true, rejectReason: true, rationale: true,
          order: { select: { id: true } },
          position: { select: { state: true } },
          outcome: { select: { exitReason: true } },
        },
      }),
      this.prisma.executionProfile.findMany({ select: { id: true, agent: true, enabled: true }, take: 1000 }),
      this.prisma.executionEvaluationLog.groupBy({
        by: ['agent', 'checkId'],
        // Refusals that never became an intent; the ones that did are listed as opportunities.
        where: { at: { gte: since }, outcome: { in: ['REJECTED', 'FAILED', 'HALTED'] }, intentId: null },
        _count: { _all: true },
        _max: { at: true },
        orderBy: { _count: { agent: 'desc' } },
        take: 30,
      }),
    ]);

    const verdicts = await this.prisma.traderCeoDecision.findMany({
      where: { OR: [{ candidateId: { in: candidates.map((c) => c.id) } }, { intentId: { in: intents.map((i) => i.id) } }] },
      select: { candidateId: true, intentId: true, verdict: true, mode: true },
    });
    const verdictOf = new Map(verdicts.map((v) => [(v.candidateId ?? v.intentId) as string, v]));

    const brainOpps: AgentOpportunity[] = candidates.map((c) => {
      const stage = brainStage({ accepted: c.accepted, executionRefusal: c.executionRefusal, trade: c.trade });
      return {
        id: c.id,
        path: 'brain',
        at: c.decidedAt.toISOString(),
        symbol: c.symbol,
        contract: c.trade?.tradedSymbol ?? null,
        setup: c.setupName,
        stage,
        stageLabel: STAGE_LABEL[stage],
        status: tradeStatusWord(stage),
        ceoVerdict: verdictOf.get(c.id)?.verdict ?? null,
        reason: stage === 'FAILED' ? (c.trade?.exitReason ?? c.executionDetail) : (c.executionDetail ?? c.trade?.decisionReason ?? null),
        exitReason: stage === 'CLOSED' ? (c.trade?.exitReason ?? null) : null,
        orderId: c.trade?.entryOrderId ?? null,
        tradeId: c.trade?.id ?? null,
        ...brainActors(verdictOf.get(c.id), c.executionRefusal),
      };
    });
    const intentOpps: AgentOpportunity[] = intents.map((i) => {
      const stage = intentStage({ status: i.status, positionState: i.position?.state ?? null });
      return {
        id: i.id,
        path: 'intent',
        at: i.decidedAt.toISOString(),
        symbol: i.symbol,
        contract: i.contractSymbol,
        setup: i.strategyName,
        stage,
        stageLabel: STAGE_LABEL[stage],
        status: tradeStatusWord(stage),
        ceoVerdict: verdictOf.get(i.id)?.verdict ?? null,
        reason: i.rejectReason ?? (i.rationale.length ? i.rationale.join(' ') : null),
        exitReason: stage === 'CLOSED' ? (i.outcome?.exitReason ?? null) : null,
        orderId: i.order?.id ?? null,
        tradeId: null,
        ...intentActors(i.agent, stage === 'REFUSED'),
      };
    });
    const opportunities = [...brainOpps, ...intentOpps].sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_ROWS);

    const trades = (s: string) => tradeGroups.find((g) => g.positionStatus === s)?._count._all ?? 0;
    const intentCount = (...s: string[]) => intentGroups.filter((g) => s.includes(g.status)).reduce((n, g) => n + g._count._all, 0);
    const allTrades = tradeGroups.reduce((n, g) => n + g._count._all, 0);
    const allIntents = intentGroups.reduce((n, g) => n + g._count._all, 0);
    const brainOpen = openTrades.find((g) => g.positionStatus === 'OPEN')?._count._all ?? 0;
    const brainPending = openTrades.find((g) => g.positionStatus === 'PENDING')?._count._all ?? 0;
    const agentOfProfile = new Map(profiles.map((p) => [p.id, p.agent]));

    // ---- one row per agent that owns a profile -----------------------------
    const agents = [...new Set(profiles.map((p) => p.agent))].sort().map((id) => {
      const isBrain = id === AUTONOMOUS_AGENT;
      const mine = openIntents.filter((g) => agentOfProfile.get(g.profileId) === id);
      const open = isBrain ? brainOpen : mine.filter((g) => g.state === 'OPEN').reduce((n, g) => n + g._count._all, 0);
      const inFlight = isBrain ? brainPending : mine.filter((g) => g.state === 'EXITING').reduce((n, g) => n + g._count._all, 0);
      const armed = profiles.filter((p) => p.agent === id && p.enabled).length;
      const switchOn = agentSwitchOn(id);
      const last = opportunities.find((o) => o.executedBy.id === id && o.status !== null);
      return { id, name: agentName(id), openPositions: open, armedProfiles: armed, ...agentStatus({ open, inFlight, armed, switchOn, halted: control.entriesHalted, last: last?.status ?? null }), lastTradeAt: last?.at ?? null };
    });

    // The newest sentence behind each skipped group. One query, newest first.
    const samples = skippedGroups.length
      ? await this.prisma.executionEvaluationLog.findMany({
          where: { at: { gte: since }, intentId: null, OR: skippedGroups.map((g) => ({ agent: g.agent, checkId: g.checkId, at: g._max.at ?? undefined })) },
          select: { agent: true, checkId: true, reason: true },
          take: 200,
        })
      : [];

    return {
      at: now.toISOString(),
      hours,
      switches: {
        engineEnabled: autonomousExecutionEnabled(),
        paperExecutionEnabled: envOn('PAPER_EXECUTION_ENABLED'),
        zonePaperExecution: envOn('ZONE_PAPER_EXECUTION'),
        ceoMode: ceoMode(),
        entriesHalted: control.entriesHalted,
        haltReason: control.reason,
      },
      funnel: {
        detected: candidatesAll + allIntents,
        planned: candidatesAccepted + allIntents,
        ceoTradeVerdicts: ceoTrade,
        approved: allTrades + allIntents - intentCount('REJECTED'),
        submitted: tradesWithOrder + intentsWithOrder,
        filled: trades('OPEN') + trades('CLOSED') + intentCount('FILLED', 'CLOSED'),
        closed: trades('CLOSED') + intentCount('CLOSED'),
        refused: gateRefused + intentCount('REJECTED'),
        failed: trades('FAILED') + gateErrored + intentCount('FAILED'),
        // Every open position now, whenever it was opened: the same rows `positions()` lists.
        openNow: brainOpen + openIntents.reduce((n, g) => n + g._count._all, 0),
      },
      agents,
      opportunities,
      skipped: skippedGroups.map((g) => ({
        agent: g.agent,
        agentName: agentName(g.agent),
        checkId: g.checkId,
        label: g.checkId ? (g.agent === ZONE_AGENT ? zoneCheckLabel(g.checkId) : INSTITUTIONAL_AGENTS.includes(g.agent) ? institutionalCheckLabel(g.checkId) : rejectCheckLabel(g.checkId)) : null,
        count: g._count._all,
        lastAt: g._max.at?.toISOString() ?? null,
        lastReason: samples.find((s) => s.agent === g.agent && s.checkId === g.checkId)?.reason ?? null,
      })),
      ceo: ref(CEO_AGENT),
    };
  }
}

function envOn(name: string): boolean {
  return ['true', 'on'].includes((process.env[name] ?? '').trim().toLowerCase());
}

/** Is the switch that lets this agent open a trade on? (Its profile and the halt are separate.) */
function agentSwitchOn(agent: string): boolean {
  if (agent === AUTONOMOUS_AGENT) return autonomousExecutionEnabled() && envOn('AUTONOMOUS_OBSERVER_ENABLED');
  if (agent === ZONE_AGENT) return envOn('PAPER_EXECUTION_ENABLED') && envOn('ZONE_PAPER_EXECUTION');
  if (INSTITUTIONAL_AGENTS.includes(agent)) return envOn('PAPER_EXECUTION_ENABLED') && institutionalOn() && paperMode() !== 'off';
  return envOn('PAPER_EXECUTION_ENABLED');
}

/**
 * One status per agent. A position being worked wins over everything, because
 * it is what the agent is doing; "Off" is its own word, so an agent that cannot
 * trade never reads as Active.
 */
export function agentStatus(i: {
  open: number;
  inFlight: number;
  armed: number;
  switchOn: boolean;
  halted: boolean;
  last: AgentStatusWord | null;
}): { status: AgentStatusWord | 'Off'; statusDetail: string } {
  if (i.inFlight > 0) return { status: 'Executing', statusDetail: `${i.inFlight} order(s) in flight` };
  if (i.open > 0) return { status: 'Monitoring', statusDetail: `managing ${i.open} open position(s)` };
  if (!i.switchOn) return { status: 'Off', statusDetail: 'its execution switch is off' };
  if (i.armed === 0) return { status: 'Off', statusDetail: 'no profile is armed' };
  if (i.halted) return { status: 'Off', statusDetail: 'entries are halted by an operator' };
  if (i.last === 'Failed') return { status: 'Failed', statusDetail: 'its latest execution failed; still looking for setups' };
  if (i.last === 'Completed') return { status: 'Completed', statusDetail: 'its latest trade is closed; looking for the next setup' };
  return { status: 'Active', statusDetail: 'looking for setups, no open position' };
}
