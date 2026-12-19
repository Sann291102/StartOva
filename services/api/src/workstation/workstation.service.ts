import { COMPONENTS, ROSTER_DISPLAY } from '@startova/ai-core';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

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

/** Systems whose agents the screen shows. `startova-ai` (Tara) is excluded on purpose. */
export const WORKSTATION_SYSTEMS = ['sentinel', 'autonomous'] as const;
export type WorkstationSystem = (typeof WORKSTATION_SYSTEMS)[number];

/** Same windows the console uses (`RECENCY_SECONDS` in admin.service.ts). */
const RECENCY_SECONDS: Record<WorkstationSystem, number> = { sentinel: 30, autonomous: 150 };
/** How far back the agent and market activity filters look (the screen's "this session"). */
export const ACTIVITY_FILTER_WINDOW_MS = 24 * 60 * 60 * 1000;

export type AgentRunState = 'idle' | 'running' | 'error';

export interface WorkstationAgent {
  system: WorkstationSystem;
  name: string;
  label: string;
  role: string;
  /** What the agent reads and what it produces, from the agent catalog (type names, no routes or paths). */
  inputs: string[];
  outputs: string[];
  state: AgentRunState;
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
  constructor(private readonly prisma: PrismaService) {}

  /** Runs the caller may see: market-wide, or their own. */
  private visibleRuns(userId: string) {
    return { OR: [{ userId: null }, { userId }] };
  }

  async agents(userId: string): Promise<WorkstationAgent[]> {
    const roster = workstationRoster();
    const since24h = new Date(Date.now() - 24 * 3_600_000);

    const [recent, totals] = await Promise.all([
      this.prisma.agentActivity.findMany({
        where: { system: { in: [...WORKSTATION_SYSTEMS] }, createdAt: { gte: since24h } },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: { runId: true, system: true, agent: true, state: true, detail: true, createdAt: true },
      }),
      this.prisma.agentActivity.groupBy({
        by: ['system', 'agent'],
        where: { system: { in: [...WORKSTATION_SYSTEMS] }, createdAt: { gte: since24h } },
        _count: { _all: true },
      }),
    ]);

    // Which of those runs may the caller see? One batched query, no N+1.
    const runIds = [...new Set(recent.map((r) => r.runId))];
    const runs = runIds.length
      ? await this.prisma.agentRun.findMany({
          where: { runId: { in: runIds }, ...this.visibleRuns(userId) },
          select: { runId: true },
        })
      : [];
    const visible = new Set(runs.map((r) => r.runId));

    const latest = new Map<string, (typeof recent)[number]>();
    for (const row of recent) {
      if (!visible.has(row.runId)) continue;
      const key = `${row.system}|${row.agent}`;
      if (!latest.has(key)) latest.set(key, row);
    }
    const totalByKey = new Map(totals.map((t) => [`${t.system}|${t.agent}`, t._count._all]));

    const now = Date.now();
    return roster.map((a) => {
      const row = latest.get(`${a.system}|${a.name}`);
      const fresh = row ? now - row.createdAt.getTime() <= RECENCY_SECONDS[a.system] * 1000 : false;
      return {
        ...a,
        // Beyond the recency window an agent is reported idle, as the console does.
        state: fresh ? toRunState(row?.state) : row?.state === 'error' ? 'error' : 'idle',
        lastSeen: row ? row.createdAt.toISOString() : null,
        // An `error` transition's detail is the raw exception message
        // (`trackAgent` in ai-core's telemetry bus): database hosts, provider
        // error bodies, env var names. The state already says it failed.
        detail: row && row.state !== 'error' ? row.detail ?? null : null,
        transitions24h: totalByKey.get(`${a.system}|${a.name}`) ?? 0,
      };
    });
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
}
