import { COMPONENTS, ROSTER_DISPLAY } from '@startova/ai-core';
import { isVenueOpen } from '@startova/market-data';
import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { STAGE_LABEL, brainStage, type TradeStage } from '../common/agent-trade-stage';
import { PrismaService } from '../prisma/prisma.service';
import { AGENT_WORD_LABEL, type AgentWord } from '../registry/agent-word';
import { RegistryService } from '../registry/registry.service';
import { agentHealth, agentIdentity, type AgentHealth, type AgentIdentity } from './agent-detail';
import {
  agentVoteTally,
  decisionCounts,
  readPassDecisions,
  sortDecisionRows,
  toDecisionRow,
  type AgentVoteTally,
  type DecisionCounts,
  type DecisionRow,
} from './decisions';
import { PIPELINE_STAGES, PIPELINE_SYSTEM, type RunOutcome, type StageState } from './pipeline-run';

/**
 * The read-only, user-scoped projection behind the StartOva Intelligence
 * screen (`/intelligence` in apps/web).
 *
 * The same telemetry already feeds the operator console through
 * `GET /admin/agents/*`, but those routes sit behind `AdminAccessGuard` and
 * `ADMIN_API_TOKEN`, which must never reach a browser. This service reads the
 * same tables and returns only what a signed-in customer may see:
 *
 * - Agent state, timing and counts are platform facts and are shown as they are.
 * - Free-text `detail` and run rows are shown only when the run was market-wide
 *   (`AgentRun.userId` is null) or belongs to the caller. Several agents
 *   (emotion, emotion-intelligence) read one trader's own behaviour, and
 *   another user's run must not leak through a shared screen.
 * - Raw error strings never leave the server. A run reports `failed: true`,
 *   and an agent whose last transition is `error` reports no detail line.
 *
 * Nothing here writes, and nothing here can start, stop or steer an agent.
 */

/**
 * Systems whose agents the screen shows. `startova-ai` (Tara) is excluded on
 * purpose. `intelligence` is the closed-candle pipeline (the structure scan's
 * stage agents), run by the API itself on every closed 5-minute candle.
 */
export const WORKSTATION_SYSTEMS = ['intelligence', 'sentinel', 'autonomous'] as const;
export type WorkstationSystem = (typeof WORKSTATION_SYSTEMS)[number];

/** Same windows the console uses (`RECENCY_SECONDS` in admin.service.ts). */
const RECENCY_SECONDS: Record<WorkstationSystem, number> = { intelligence: 90, sentinel: 30, autonomous: 150 };
/** How far back the agent and market activity filters look (the screen's "this session"). */
export const ACTIVITY_FILTER_WINDOW_MS = 24 * 60 * 60 * 1000;

export type AgentRunState = 'idle' | 'running' | 'error';

/**
 * Agents whose report lines name what the platform's paper agents are deciding
 * or holding ("PAPER entry placed for BANKNIFTY"). Open paper trades are for
 * the owner and admins only, so for everyone else these lines are withheld;
 * state, timing and counts are still shown.
 */
const TRADE_REPORTING_AGENTS = new Set(['trader-ceo', 'autonomous-brain', 'autonomous-position-manager']);

export function reportsTrades(system: string, agent: string): boolean {
  return system === 'autonomous' && TRADE_REPORTING_AGENTS.has(agent);
}

export interface WorkstationAgent {
  system: WorkstationSystem;
  name: string;
  label: string;
  role: string;
  /** What the agent reads and what it produces, from the agent catalog (type names, no routes or paths). */
  inputs: string[];
  outputs: string[];
  state: AgentRunState;
  /** The word the console shows for it too (`registry/agent-word.ts`). */
  word: AgentWord;
  wordLabel: string;
  /** Runs of the last 24 hours it took part in, and how many failed. */
  runs24h: number;
  errors24h: number;
  /** Last transition the caller may see; null when nothing was seen in 24 h. */
  lastSeen: string | null;
  /** Detail line of that transition, only for market-wide or own runs. */
  detail: string | null;
  transitions24h: number;
}

export interface WorkstationRun {
  runId: string;
  system: string;
  trigger: string;
  symbol: string | null;
  agentsRan: string[];
  status: 'running' | 'ok' | 'error';
  failed: boolean;
  surfaced: boolean;
  durationMs: number | null;
  startedAt: string;
  finishedAt: string | null;
  /** True when this run was started for the caller, not market-wide. */
  own: boolean;
}

export interface WorkstationCore {
  runsToday: number;
  failedToday: number;
  lastRunAt: string | null;
  lastOkAt: string | null;
  /** IST midnight the counts start from, so the screen can say "today" honestly. */
  since: string;
}

/** Map telemetry states onto the three the screen draws. */
export function toRunState(state: string | null | undefined): AgentRunState {
  if (state === 'error') return 'error';
  if (state === 'queued' || state === 'thinking' || state === 'sending' || state === 'receiving') return 'running';
  return 'idle';
}

/** Start of the current calendar day in IST (UTC+5:30, no DST), as a UTC instant. */
export function istMidnight(now: Date = new Date()): Date {
  const IST_MS = 330 * 60_000;
  const ist = new Date(now.getTime() + IST_MS);
  const midnightIstAsUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  return new Date(midnightIstAsUtc - IST_MS);
}

export function encodeCursor(startedAt: Date, id: string): string {
  return Buffer.from(`${startedAt.toISOString()}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | undefined): { startedAt: Date; id: string } | null {
  if (!cursor) return null;
  let raw: string;
  try {
    raw = Buffer.from(cursor, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const sep = raw.indexOf('|');
  if (sep <= 0) return null;
  const startedAt = new Date(raw.slice(0, sep));
  const id = raw.slice(sep + 1);
  if (Number.isNaN(startedAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return { startedAt, id };
}

/** The roster, from the component registry, limited to the screen's systems. */
export function workstationRoster(): Array<{ system: WorkstationSystem; name: string; label: string; role: string; inputs: string[]; outputs: string[] }> {
  const out: Array<{ system: WorkstationSystem; name: string; label: string; role: string; inputs: string[]; outputs: string[] }> = [];
  for (const c of COMPONENTS) {
    const { system, agent } = c.telemetry;
    if (!agent || !(WORKSTATION_SYSTEMS as readonly string[]).includes(system ?? '')) continue;
    const shown = ROSTER_DISPLAY[`${system}|${agent}`];
    out.push({
      system: system as WorkstationSystem,
      name: agent,
      label: shown?.label ?? c.name,
      role: shown?.role ?? c.responsibilities[0] ?? '',
      inputs: [...c.inputs],
      outputs: [...c.outputs],
    });
  }
  return out;
}

@Injectable()
export class WorkstationService {
  private readonly logger = new Logger(WorkstationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly registry?: RegistryService,
  ) {}

  /** Runs the caller may see: market-wide, or their own. */
  private visibleRuns(userId: string) {
    return { OR: [{ userId: null }, { userId }] };
  }

  /** The runs among `runIds` the caller may see, with each run's own status. */
  private async visibleRunIds(userId: string, runIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(runIds)];
    if (!ids.length) return new Map();
    const runs = await this.prisma.agentRun.findMany({
      where: { runId: { in: ids }, ...this.visibleRuns(userId) },
      select: { runId: true, status: true },
    });
    return new Map(runs.map((r) => [r.runId, r.status]));
  }

  /** Read from the database, not the token: a revoked admin loses this at once. */
  async isAdmin(userId: string): Promise<boolean> {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } });
    return u?.isAdmin === true;
  }

  async agents(userId: string, admin = false): Promise<WorkstationAgent[]> {
    const roster = workstationRoster();
    const since24h = new Date(Date.now() - 24 * 3_600_000);

    // Latest transition per agent, found by its time rather than by reading
    // the newest N rows: the pipeline agents report every five minutes and
    // would otherwise push a quieter agent's last transition out of the window.
    const totals = await this.prisma.agentActivity.groupBy({
      by: ['system', 'agent'],
      where: { system: { in: [...WORKSTATION_SYSTEMS] }, createdAt: { gte: since24h } },
      _count: { _all: true },
      _max: { createdAt: true },
    });
    const latestRows = totals.length
      ? await this.prisma.agentActivity.findMany({
          where: {
            OR: totals
              .filter((t) => t._max.createdAt)
              .map((t) => ({ system: t.system, agent: t.agent, createdAt: t._max.createdAt as Date })),
          },
          select: { runId: true, system: true, agent: true, state: true, detail: true, createdAt: true },
        })
      : [];

    // Which of those runs may the caller see? One batched query, no N+1.
    const visible = await this.visibleRunIds(userId, latestRows.map((r) => r.runId));
    const latest = new Map<string, (typeof latestRows)[number]>();
    const hidden: Array<{ system: string; agent: string }> = [];
    for (const row of latestRows) {
      const key = `${row.system}|${row.agent}`;
      if (!visible.has(row.runId)) {
        hidden.push({ system: row.system, agent: row.agent });
        continue;
      }
      const cur = latest.get(key);
      if (!cur || cur.createdAt < row.createdAt) latest.set(key, row);
    }
    // An agent whose newest transition belongs to another user's run (the
    // per-trader agents) shows its newest market-wide or own one instead.
    if (hidden.length) {
      const older = await this.prisma.agentActivity.findMany({
        where: { OR: hidden, createdAt: { gte: since24h } },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: { runId: true, system: true, agent: true, state: true, detail: true, createdAt: true },
      });
      const olderVisible = await this.visibleRunIds(userId, older.map((r) => r.runId));
      for (const row of older) {
        const key = `${row.system}|${row.agent}`;
        if (olderVisible.has(row.runId) && !latest.has(key)) {
          latest.set(key, row);
          visible.set(row.runId, olderVisible.get(row.runId) as string);
        }
      }
    }
    const totalByKey = new Map(totals.map((t) => [`${t.system}|${t.agent}`, t._count._all]));

    const now = Date.now();
    // The roster stands without it: a failed read costs the words, not the list.
    const words = await this.registry?.agentWords().catch((err: unknown) => {
      this.logger.warn(`agent words unavailable: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    });
    return roster.map((a) => {
      const row = latest.get(`${a.system}|${a.name}`);
      const fresh = row ? now - row.createdAt.getTime() <= RECENCY_SECONDS[a.system] * 1000 : false;
      // A run that has finished is not running, whatever its last transition
      // said: Sentinel's agents end on "sending", with no closing transition.
      const runFinished = row ? visible.get(row.runId) !== 'running' : true;
      const recent = fresh ? toRunState(row?.state) : row?.state === 'error' ? 'error' : 'idle';
      const state = recent === 'running' && runFinished ? 'idle' : recent;
      const facts = words?.get(`${a.system}|${a.name}`);
      const measured = facts?.word ?? 'silent';
      const word: AgentWord = state === 'running' && measured !== 'off' ? 'working' : measured;
      return {
        ...a,
        // Beyond the recency window an agent is reported idle, as the console does.
        state,
        word,
        wordLabel: words || word === 'working' ? AGENT_WORD_LABEL[word] : 'Not known right now',
        runs24h: facts?.runs24h ?? 0,
        errors24h: facts?.errors24h ?? 0,
        lastSeen: row ? row.createdAt.toISOString() : null,
        // An `error` transition's detail is the raw exception message
        // (`trackAgent` in ai-core's telemetry bus): database hosts, provider
        // error bodies, env var names. The state already says it failed.
        detail: row && row.state !== 'error' && (admin || !reportsTrades(a.system, a.name)) ? row.detail ?? null : null,
        transitions24h: totalByKey.get(`${a.system}|${a.name}`) ?? 0,
      };
    });
  }

  /**
   * One agent in detail: identity and schedule from the catalog, health from
   * its own runs in the last 24 h, its recent report lines (market-wide or the
   * caller's own runs only, never an error text) and, for a pipeline agent,
   * how it voted across the last finished pass's open setups.
   */
  async agentDetail(userId: string, system: WorkstationSystem, name: string, now: number = Date.now(), admin = false): Promise<WorkstationAgentDetail> {
    const listed = workstationRoster().find((a) => a.system === system && a.name === name);
    const identity = agentIdentity(system, name);
    if (!listed || !identity) throw new NotFoundException('No such agent on the Intelligence roster');
    const since24h = new Date(now - 24 * 3_600_000);

    const [runs, lines, lastPass] = await Promise.all([
      this.prisma.agentRun.findMany({
        where: { system, agentsRan: { has: name }, startedAt: { gte: since24h } },
        orderBy: { startedAt: 'desc' },
        take: AGENT_DETAIL_RUNS,
        select: { status: true, error: true, startedAt: true, finishedAt: true, durationMs: true },
      }),
      this.prisma.agentActivity.findMany({
        where: { system, agent: name, createdAt: { gte: since24h }, detail: { not: null }, state: { not: 'error' } },
        orderBy: { createdAt: 'desc' },
        take: AGENT_DETAIL_LINES * 3,
        select: { runId: true, state: true, detail: true, createdAt: true },
      }),
      system === PIPELINE_SYSTEM
        ? this.prisma.intelligenceRun.findFirst({
            where: { status: 'ok', decisions: { not: Prisma.AnyNull } },
            orderBy: { startedAt: 'desc' },
            select: { runId: true, candleAt: true, finishedAt: true, decisions: true },
          })
        : Promise.resolve(null),
    ]);

    const visible = await this.visibleRunIds(userId, lines.map((l) => l.runId));
    const withheld = reportsTrades(system, name) && !admin;
    const findings = (withheld ? [] : lines)
      .filter((l) => visible.has(l.runId) && l.detail)
      .slice(0, AGENT_DETAIL_LINES)
      .map((l) => ({ at: l.createdAt.toISOString(), state: l.state === 'done' ? ('done' as const) : ('working' as const), detail: l.detail as string }));

    const inSession = identity.schedule.sessionBound ? isVenueOpen('NSE', new Date(now)) : true;
    const health = agentHealth(
      runs.map((r) => ({ status: r.status, error: !!r.error, startedAt: r.startedAt, finishedAt: r.finishedAt, durationMs: r.durationMs })),
      identity.schedule.cadenceMs,
      inSession,
      now,
    );

    let votes: WorkstationAgentDetail['votes'] = null;
    if (lastPass) {
      const decisions = readPassDecisions(lastPass.decisions);
      const tally = decisions ? agentVoteTally(name, decisions) : null;
      if (tally) {
        votes = {
          ...tally,
          pass: { runId: lastPass.runId, candleAt: lastPass.candleAt?.toISOString() ?? null, finishedAt: lastPass.finishedAt?.toISOString() ?? null },
        };
      }
    }

    return {
      system,
      name,
      label: listed.label,
      role: listed.role,
      inputs: listed.inputs,
      outputs: listed.outputs,
      ...identity,
      inSession,
      health,
      findings,
      findingsWithheld: withheld,
      afterVerdict: admin && system === 'autonomous' && name === 'trader-ceo' ? await this.afterVerdicts(new Date(now - 24 * 3_600_000)) : null,
      votes,
    };
  }

  /**
   * Admins only: what each Trader CEO verdict led to. A verdict of TRADE only
   * lets a candidate try the execution gates, so it is shown with the outcome.
   */
  private async afterVerdicts(since: Date): Promise<AfterVerdict[]> {
    const verdicts = await this.prisma.traderCeoDecision.findMany({
      where: { path: 'B', decidedAt: { gte: since }, candidateId: { not: null } },
      orderBy: { decidedAt: 'desc' },
      take: AGENT_DETAIL_LINES,
      select: { candidateId: true, symbol: true, verdict: true, decidedAt: true },
    });
    if (!verdicts.length) return [];
    const candidates = await this.prisma.autonomousCandidate.findMany({
      where: { id: { in: verdicts.map((v) => v.candidateId as string) } },
      select: {
        id: true, accepted: true, executionRefusal: true, executionDetail: true,
        trade: { select: { positionStatus: true, entryOrderId: true, tradedSymbol: true, exitReason: true } },
      },
    });
    const byId = new Map(candidates.map((c) => [c.id, c]));
    return verdicts.flatMap((v) => {
      const c = byId.get(v.candidateId as string);
      if (!c) return [];
      const stage = brainStage({ accepted: c.accepted, executionRefusal: c.executionRefusal, trade: c.trade });
      return [{ at: v.decidedAt.toISOString(), symbol: v.symbol, verdict: v.verdict, stage, label: STAGE_LABEL[stage], contract: c.trade?.tradedSymbol ?? null, reason: c.executionDetail ?? c.trade?.exitReason ?? null }];
    });
  }

  /**
   * The decision list: every open setup of the last finished pass, with how
   * far it got through the gating checks and what holds it back. Market-wide.
   * The counts are the pass's own stage 06-08 counts, from the same list.
   */
  async decisions(): Promise<WorkstationDecisions> {
    let pass: { runId: string; candleAt: Date | null; finishedAt: Date | null; decisions: unknown } | null;
    try {
      pass = await this.prisma.intelligenceRun.findFirst({
        where: { status: 'ok' },
        orderBy: { startedAt: 'desc' },
        select: { runId: true, candleAt: true, finishedAt: true, decisions: true },
      });
    } catch {
      return { status: 'unavailable', pass: null, counts: null, rows: [] };
    }
    if (!pass) return { status: 'no_pass', pass: null, counts: null, rows: [] };
    const meta = { runId: pass.runId, candleAt: pass.candleAt?.toISOString() ?? null, finishedAt: pass.finishedAt?.toISOString() ?? null };
    const decisions = readPassDecisions(pass.decisions);
    // A pass finished before the list was recorded has no rows to show, and says so.
    if (decisions === null) return { status: 'not_recorded', pass: meta, counts: null, rows: [] };
    const symbols = [...new Set(decisions.map((d) => d.symbol))];
    const sectors = symbols.length
      ? await this.prisma.stockSector.findMany({ where: { symbol: { in: symbols } }, select: { symbol: true, sector: true } }).catch(() => [])
      : [];
    const sectorOf = new Map(sectors.map((x) => [x.symbol, x.sector]));
    const rows = sortDecisionRows(decisions.map((d) => toDecisionRow(d, sectorOf.get(d.symbol) ?? null)));
    return { status: 'ok', pass: meta, counts: decisionCounts(rows), rows };
  }

  async activity(
    userId: string,
    params: { limit?: number; cursor?: string; system?: WorkstationSystem; agent?: string; symbol?: string },
  ): Promise<{ items: WorkstationRun[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(Math.floor(params.limit ?? 30), 1), 100);
    const cursor = decodeCursor(params.cursor);
    const systems = params.system ? [params.system] : [...WORKSTATION_SYSTEMS];
    // Agent and market filters read only the last 24 h ("this session" on the
    // screen). AgentRun has no index on `symbol` or `agentsRan`; bounding the
    // scan to the `startedAt` index keeps a filter for a rare value cheap.
    const filtered = !!(params.agent || params.symbol);
    const since = filtered ? new Date(Date.now() - ACTIVITY_FILTER_WINDOW_MS) : null;

    const rows = await this.prisma.agentRun.findMany({
      where: {
        system: { in: systems },
        ...this.visibleRuns(userId),
        ...(params.agent ? { agentsRan: { has: params.agent } } : {}),
        ...(params.symbol ? { symbol: params.symbol } : {}),
        ...(since ? { startedAt: { gte: since } } : {}),
        ...(cursor
          ? {
              AND: [
                {
                  OR: [
                    { startedAt: { lt: cursor.startedAt } },
                    { startedAt: cursor.startedAt, id: { lt: cursor.id } },
                  ],
                },
              ],
            }
          : {}),
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        runId: true,
        system: true,
        trigger: true,
        symbol: true,
        userId: true,
        agentsRan: true,
        status: true,
        surfaced: true,
        error: true,
        durationMs: true,
        startedAt: true,
        finishedAt: true,
      },
    });

    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        runId: r.runId,
        system: r.system,
        trigger: r.trigger,
        symbol: r.symbol,
        agentsRan: r.agentsRan,
        status: r.status === 'ok' || r.status === 'error' ? r.status : 'running',
        failed: r.status === 'error' || !!r.error,
        surfaced: r.surfaced,
        durationMs: r.durationMs,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
        own: r.userId === userId,
      })),
      nextCursor: rows.length > limit && last ? encodeCursor(last.startedAt, last.id) : null,
    };
  }

  async core(): Promise<WorkstationCore> {
    const since = istMidnight();
    const where = { system: { in: [...WORKSTATION_SYSTEMS] }, startedAt: { gte: since } };
    const [runsToday, failedToday, lastRun, lastOk] = await Promise.all([
      this.prisma.agentRun.count({ where }),
      this.prisma.agentRun.count({ where: { ...where, status: 'error' } }),
      this.prisma.agentRun.findFirst({
        where: { system: { in: [...WORKSTATION_SYSTEMS] } },
        orderBy: { startedAt: 'desc' },
        select: { startedAt: true },
      }),
      this.prisma.agentRun.findFirst({
        where: { system: { in: [...WORKSTATION_SYSTEMS] }, status: 'ok' },
        orderBy: { startedAt: 'desc' },
        select: { finishedAt: true, startedAt: true },
      }),
    ]);
    return {
      runsToday,
      failedToday,
      lastRunAt: lastRun ? lastRun.startedAt.toISOString() : null,
      lastOkAt: lastOk ? (lastOk.finishedAt ?? lastOk.startedAt).toISOString() : null,
      since: since.toISOString(),
    };
  }
  /**
   * The Intelligence pipeline for the core panel: the stage definitions, the
   * latest pass (live counts while it runs), the last finished pass and the
   * recent history. Market-wide; nothing user-scoped. A pass still marked
   * running after ABANDONED_AFTER_MS is reported as abandoned (its process
   * stopped mid-pass), never as running.
   */
  async pipeline(now: number = Date.now()): Promise<PipelineView> {
    const stages = PIPELINE_STAGES.map((s) => ({ n: s.n, key: s.key, label: s.label, counts: s.counts, agents: [...s.agents] }));
    let rows: PipelineRunRow[];
    try {
      rows = await this.prisma.intelligenceRun.findMany({
        orderBy: { startedAt: 'desc' },
        take: PIPELINE_HISTORY,
        select: { runId: true, trigger: true, status: true, marketOpen: true, candleAt: true, stage: true, stages: true, outcome: true, startedAt: true, finishedAt: true },
      });
    } catch {
      return { status: 'unavailable', stages, latest: null, lastOk: null, history: [] };
    }
    const view = rows.map((r) => toPipelineRun(r, now));
    return {
      status: 'ok',
      stages,
      latest: view[0] ?? null,
      lastOk: view.find((r) => r.status === 'ok') ?? null,
      history: view.map((r) => ({ runId: r.runId, status: r.status, startedAt: r.startedAt, finishedAt: r.finishedAt, read: r.stages[1]?.count ?? 0, setups: r.outcome?.setups ?? null })),
    };
  }
}

const PIPELINE_HISTORY = 12;
/** Runs read for an agent's 24 h health (a pipeline agent runs about 75 times a session). */
const AGENT_DETAIL_RUNS = 500;
/** Report lines shown in the agent drawer. */
const AGENT_DETAIL_LINES = 12;

export interface AfterVerdict {
  at: string;
  symbol: string;
  verdict: string;
  stage: TradeStage;
  label: string;
  contract: string | null;
  reason: string | null;
}

export interface WorkstationAgentDetail extends AgentIdentity {
  system: WorkstationSystem;
  name: string;
  label: string;
  role: string;
  inputs: string[];
  outputs: string[];
  /** Whether the agent's schedule applies right now (market open, for session-bound agents). */
  inSession: boolean;
  health: AgentHealth;
  /** Newest first: what the agent reported, from market-wide runs or the caller's own. */
  findings: Array<{ at: string; state: 'working' | 'done'; detail: string }>;
  /** True when this agent's report lines exist only for the owner and admins. */
  findingsWithheld: boolean;
  /** Admins only, Trader CEO only: each verdict with what it led to. Null for everyone else. */
  afterVerdict: AfterVerdict[] | null;
  /** Pipeline agents only: its votes across the last finished pass's open setups. */
  votes: (AgentVoteTally & { pass: { runId: string; candleAt: string | null; finishedAt: string | null } }) | null;
}

export interface WorkstationDecisions {
  /** no_pass: no finished pass yet; not_recorded: the last pass finished before the list was recorded. */
  status: 'ok' | 'no_pass' | 'not_recorded' | 'unavailable';
  pass: { runId: string; candleAt: string | null; finishedAt: string | null } | null;
  counts: DecisionCounts | null;
  rows: DecisionRow[];
}
/** A pass takes about a minute; one still "running" after ten has lost its process. */
export const ABANDONED_AFTER_MS = 10 * 60_000;

interface PipelineRunRow {
  runId: string;
  trigger: string;
  status: string;
  marketOpen: boolean;
  candleAt: Date | null;
  stage: string | null;
  stages: unknown;
  outcome: unknown;
  startedAt: Date;
  finishedAt: Date | null;
}

export interface PipelineRun {
  runId: string;
  trigger: string;
  status: 'running' | 'ok' | 'error' | 'credential' | 'abandoned';
  marketOpen: boolean;
  candleAt: string | null;
  stage: string | null;
  stages: StageState[];
  outcome: RunOutcome | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface PipelineView {
  status: 'ok' | 'unavailable';
  stages: Array<{ n: string; key: string; label: string; counts: string; agents: string[] }>;
  latest: PipelineRun | null;
  lastOk: PipelineRun | null;
  history: Array<{ runId: string; status: PipelineRun['status']; startedAt: string; finishedAt: string | null; read: number; setups: number | null }>;
}

const RUN_STATUSES = new Set(['running', 'ok', 'error', 'credential']);
const STAGE_KEYS = new Set(PIPELINE_STAGES.map((s) => s.key));

function readStages(v: unknown): StageState[] {
  if (!Array.isArray(v)) return [];
  const iso = (x: unknown) => (typeof x === 'string' && !Number.isNaN(Date.parse(x)) ? new Date(x).toISOString() : null);
  return v
    .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object' && STAGE_KEYS.has((s as { key?: string }).key as StageState['key']))
    .slice(0, PIPELINE_STAGES.length)
    .map((s) => ({
      n: String(s.n).slice(0, 2),
      key: s.key as StageState['key'],
      count: typeof s.count === 'number' && Number.isFinite(s.count) ? Math.max(0, Math.floor(s.count)) : 0,
      of: typeof s.of === 'number' && Number.isFinite(s.of) ? Math.max(0, Math.floor(s.of)) : null,
      startedAt: iso(s.startedAt),
      finishedAt: iso(s.finishedAt),
    }));
}

function readOutcome(v: unknown): RunOutcome | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.floor(x)) : 0);
  return { setups: n(o.setups), waiting: n(o.waiting), retesting: n(o.retesting), ready: n(o.ready), invalidatedToday: n(o.invalidatedToday) };
}

export function toPipelineRun(r: PipelineRunRow, now: number): PipelineRun {
  const raw = RUN_STATUSES.has(r.status) ? (r.status as Exclude<PipelineRun['status'], 'abandoned'>) : 'error';
  const abandoned = raw === 'running' && now - r.startedAt.getTime() > ABANDONED_AFTER_MS;
  return {
    runId: r.runId,
    trigger: r.trigger === 'closed-market' ? 'closed-market' : 'candle',
    status: abandoned ? 'abandoned' : raw,
    marketOpen: r.marketOpen,
    candleAt: r.candleAt ? r.candleAt.toISOString() : null,
    stage: raw === 'running' && !abandoned && STAGE_KEYS.has(r.stage as StageState['key']) ? r.stage : null,
    stages: readStages(r.stages),
    outcome: readOutcome(r.outcome),
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  };
}
