import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { PIPELINE_AGENTS } from './pipeline-run';
import {
  WorkstationService,
  decodeCursor,
  encodeCursor,
  ACTIVITY_FILTER_WINDOW_MS,
  istMidnight,
  toRunState,
  workstationRoster,
} from './workstation.service';

/**
 * The customer projection of agent telemetry. What matters most here is what
 * it must NOT show: another user's run, its detail line, or a raw error.
 */

describe('workstation helpers', () => {
  it('maps telemetry states onto idle / running / error', () => {
    expect(toRunState('thinking')).toBe('running');
    expect(toRunState('sending')).toBe('running');
    expect(toRunState('receiving')).toBe('running');
    expect(toRunState('queued')).toBe('running');
    expect(toRunState('error')).toBe('error');
    expect(toRunState('done')).toBe('idle');
    expect(toRunState(null)).toBe('idle');
  });

  it('computes IST midnight as a UTC instant', () => {
    // 2026-12-19 03:00 IST is 2026-12-18 21:30 UTC; IST midnight is 18:30 UTC the day before.
    expect(istMidnight(new Date('2026-12-18T21:30:00Z')).toISOString()).toBe('2026-12-18T18:30:00.000Z');
    // 2026-12-19 23:59 IST.
    expect(istMidnight(new Date('2026-12-19T18:29:00Z')).toISOString()).toBe('2026-12-18T18:30:00.000Z');
    // 2026-12-20 00:00 IST.
    expect(istMidnight(new Date('2026-12-19T18:30:00Z')).toISOString()).toBe('2026-12-19T18:30:00.000Z');
  });

  it('round-trips a cursor and rejects junk', () => {
    const id = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
    const at = new Date('2026-12-19T05:00:00.000Z');
    expect(decodeCursor(encodeCursor(at, id))).toEqual({ startedAt: at, id });
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor('not-a-cursor')).toBeNull();
    expect(decodeCursor(Buffer.from("2026-12-19|'; DROP TABLE x", 'utf8').toString('base64url'))).toBeNull();
  });

  it('builds the roster from the registry: the intelligence pipeline, sentinel and autonomous only', () => {
    const roster = workstationRoster();
    expect(roster.length).toBeGreaterThan(5);
    expect(new Set(roster.map((a) => a.system))).toEqual(new Set(['intelligence', 'sentinel', 'autonomous']));
    expect(roster.filter((a) => a.system === 'intelligence').map((a) => a.name)).toEqual([...PIPELINE_AGENTS]);
    expect(roster.some((a) => a.name === 'orchestrator')).toBe(true);
    expect(roster.some((a) => a.name === 'assistant-planner')).toBe(false);
  });
});

type Activity = { runId: string; system: string; agent: string; state: string; detail: string | null; createdAt: Date };
type Run = {
  id: string;
  runId: string;
  system: string;
  trigger: string;
  symbol: string | null;
  userId: string | null;
  agentsRan: string[];
  status: string;
  surfaced: boolean;
  error: string | null;
  durationMs: number | null;
  startedAt: Date;
  finishedAt: Date | null;
};

function inWhere(value: unknown, where: any): boolean {
  if (where === undefined) return true;
  if (where && typeof where === 'object' && 'in' in where) return where.in.includes(value);
  return value === where;
}

function runMatches(r: Run, where: any): boolean {
  if (where.runId && !inWhere(r.runId, where.runId)) return false;
  if (where.system && !inWhere(r.system, where.system)) return false;
  if (where.status && r.status !== where.status) return false;
  if (where.OR && !where.OR.some((c: any) => ('userId' in c ? r.userId === c.userId : true))) return false;
  if (where.startedAt?.gte && r.startedAt < where.startedAt.gte) return false;
  if (where.agentsRan?.has && !r.agentsRan.includes(where.agentsRan.has)) return false;
  if (where.symbol !== undefined && r.symbol !== where.symbol) return false;
  return true;
}

function stub(activity: Activity[], runs: Run[]): PrismaService {
  return {
    agentActivity: {
      // The latest transition per agent, looked up by (system, agent, createdAt).
      findMany: async ({ where }: any) =>
        activity
          .filter((a) =>
            where.OR.some(
              (c: any) =>
                c.system === a.system &&
                c.agent === a.agent &&
                (c.createdAt instanceof Date ? c.createdAt.getTime() === a.createdAt.getTime() : a.createdAt >= where.createdAt.gte),
            ),
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      groupBy: async ({ where }: any) => {
        const groups = new Map<string, { n: number; max: Date }>();
        for (const a of activity) {
          if (!inWhere(a.system, where.system) || a.createdAt < where.createdAt.gte) continue;
          const k = `${a.system}|${a.agent}`;
          const g = groups.get(k);
          groups.set(k, { n: (g?.n ?? 0) + 1, max: !g || a.createdAt > g.max ? a.createdAt : g.max });
        }
        return [...groups].map(([k, g]) => {
          const [system, agent] = k.split('|');
          return { system, agent, _count: { _all: g.n }, _max: { createdAt: g.max } };
        });
      },
    },
    agentRun: {
      findMany: async ({ where, take }: any) =>
        runs
          .filter((r) => runMatches(r, where))
          .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || (a.id < b.id ? 1 : -1))
          .slice(0, take ?? runs.length),
      count: async ({ where }: any) => runs.filter((r) => runMatches(r, where)).length,
      findFirst: async ({ where }: any) =>
        runs.filter((r) => runMatches(r, where)).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null,
    },
  } as unknown as PrismaService;
}

const ME = 'user-me';
const OTHER = 'user-other';

function run(over: Partial<Run>): Run {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    runId: 'r',
    system: 'sentinel',
    trigger: 'observe',
    symbol: 'NIFTY',
    userId: null,
    agentsRan: [],
    status: 'ok',
    surfaced: false,
    error: null,
    durationMs: 100,
    startedAt: new Date(),
    finishedAt: new Date(),
    ...over,
  };
}

describe('WorkstationService.activity', () => {
  it('shows market-wide runs and the caller’s own, never another user’s', async () => {
    const now = Date.now();
    const runs = [
      run({ id: '00000000-0000-4000-8000-000000000003', runId: 'market', userId: null, startedAt: new Date(now - 1000) }),
      run({ id: '00000000-0000-4000-8000-000000000002', runId: 'mine', userId: ME, startedAt: new Date(now - 2000) }),
      run({ id: '00000000-0000-4000-8000-000000000001', runId: 'theirs', userId: OTHER, startedAt: new Date(now - 3000) }),
    ];
    const svc = new WorkstationService(stub([], runs));
    const { items } = await svc.activity(ME, {});
    expect(items.map((i) => i.runId)).toEqual(['market', 'mine']);
    expect(items.find((i) => i.runId === 'mine')?.own).toBe(true);
    expect(items.find((i) => i.runId === 'market')?.own).toBe(false);
  });

  it('never returns the raw error string', async () => {
    const runs = [run({ runId: 'broke', status: 'error', error: 'PrismaClientKnownRequestError at /srv/app.js:12' })];
    const svc = new WorkstationService(stub([], runs));
    const { items } = await svc.activity(ME, {});
    expect(items[0].failed).toBe(true);
    expect(JSON.stringify(items)).not.toContain('Prisma');
    expect(Object.keys(items[0])).not.toContain('error');
  });

  it('bounds the page size and returns a cursor when there is more', async () => {
    const now = Date.now();
    const runs = Array.from({ length: 5 }, (_, i) =>
      run({ id: `00000000-0000-4000-8000-00000000000${i}`, runId: `r${i}`, startedAt: new Date(now - i * 1000) }),
    );
    const svc = new WorkstationService(stub([], runs));
    const page = await svc.activity(ME, { limit: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();
    const huge = await svc.activity(ME, { limit: 10_000 });
    expect(huge.items.length).toBeLessThanOrEqual(100);
  });

  it('filters by agent and by market, inside the last 24 h, and keeps other users out', async () => {
    const now = Date.now();
    const runs = [
      run({ id: '00000000-0000-4000-8000-000000000001', runId: 'mi-nifty', agentsRan: ['market-intelligence'], symbol: 'NIFTY', startedAt: new Date(now - 1000) }),
      run({ id: '00000000-0000-4000-8000-000000000002', runId: 'risk-nifty', agentsRan: ['risk-intelligence'], symbol: 'NIFTY', startedAt: new Date(now - 2000) }),
      run({ id: '00000000-0000-4000-8000-000000000003', runId: 'mi-gold', agentsRan: ['market-intelligence'], symbol: 'GOLD', startedAt: new Date(now - 3000) }),
      run({ id: '00000000-0000-4000-8000-000000000004', runId: 'mi-old', agentsRan: ['market-intelligence'], symbol: 'NIFTY', startedAt: new Date(now - ACTIVITY_FILTER_WINDOW_MS - 60_000) }),
      run({ id: '00000000-0000-4000-8000-000000000005', runId: 'mi-other', agentsRan: ['market-intelligence'], symbol: 'NIFTY', userId: OTHER, startedAt: new Date(now - 500) }),
    ];
    const svc = new WorkstationService(stub([], runs));
    const byAgent = await svc.activity(ME, { agent: 'market-intelligence' });
    expect(byAgent.items.map((i) => i.runId)).toEqual(['mi-nifty', 'mi-gold']);
    const both = await svc.activity(ME, { agent: 'market-intelligence', symbol: 'NIFTY' });
    expect(both.items.map((i) => i.runId)).toEqual(['mi-nifty']);
    const bySymbol = await svc.activity(ME, { symbol: 'GOLD' });
    expect(bySymbol.items.map((i) => i.runId)).toEqual(['mi-gold']);
    // Without a filter the window does not apply.
    const all = await svc.activity(ME, {});
    expect(all.items.map((i) => i.runId)).toContain('mi-old');
  });
});

describe('WorkstationService.agents', () => {
  it('shows what the paper agents are trading to admins only', async () => {
    const at = new Date();
    const activity: Activity[] = [
      { runId: 'market', system: 'autonomous', agent: 'autonomous-brain', state: 'sending', detail: 'PAPER entry placed for BANKNIFTY', createdAt: at },
      { runId: 'market', system: 'autonomous', agent: 'trader-ceo', state: 'done', detail: 'BANKNIFTY: verdict TRADE', createdAt: at },
      { runId: 'market', system: 'autonomous', agent: 'autonomous-setup-scanner', state: 'done', detail: '6/6 scanned', createdAt: at },
    ];
    const svc = new WorkstationService(stub(activity, [run({ runId: 'market' })]));
    const customer = await svc.agents(ME);
    expect(JSON.stringify(customer.map((a) => a.detail))).not.toContain('BANKNIFTY');
    // The agent itself is still shown as having reported.
    expect(customer.find((a) => a.name === 'trader-ceo')?.lastSeen).not.toBeNull();
    expect(customer.find((a) => a.name === 'autonomous-setup-scanner')?.detail).toBe('6/6 scanned');
    const admin = await svc.agents(ME, true);
    expect(admin.find((a) => a.name === 'autonomous-brain')?.detail).toBe('PAPER entry placed for BANKNIFTY');
  });

  it('drops the detail line of another user’s run', async () => {
    const now = Date.now();
    const activity: Activity[] = [
      { runId: 'theirs', system: 'sentinel', agent: 'emotion', state: 'thinking', detail: 'OTHER USER: 3 losses in a row', createdAt: new Date(now - 1000) },
      { runId: 'market', system: 'sentinel', agent: 'emotion', state: 'done', detail: 'market-wide pass', createdAt: new Date(now - 5000) },
    ];
    const runs = [run({ runId: 'theirs', userId: OTHER }), run({ runId: 'market', userId: null })];
    const svc = new WorkstationService(stub(activity, runs));
    const agents = await svc.agents(ME);
    const emotion = agents.find((a) => a.system === 'sentinel' && a.name === 'emotion');
    expect(emotion?.detail).toBe('market-wide pass');
    expect(JSON.stringify(agents)).not.toContain('OTHER USER');
    // Counts are platform totals and include every run.
    expect(emotion?.transitions24h).toBe(2);
  });

  it('never returns the detail of an error transition, even for a market-wide or own run', async () => {
    const activity: Activity[] = [
      { runId: 'mine', system: 'sentinel', agent: 'market-technical', state: 'error', detail: "Can't reach database server at db-internal:5432", createdAt: new Date() },
    ];
    const svc = new WorkstationService(stub(activity, [run({ runId: 'mine', userId: ME })]));
    const agents = await svc.agents(ME);
    const tech = agents.find((a) => a.name === 'market-technical');
    expect(tech?.state).toBe('error');
    expect(tech?.detail).toBeNull();
    expect(JSON.stringify(agents)).not.toContain('db-internal');
  });

  it('reports an agent idle once its last transition is outside the recency window', async () => {
    const activity: Activity[] = [
      { runId: 'market', system: 'sentinel', agent: 'orchestrator', state: 'thinking', detail: null, createdAt: new Date(Date.now() - 10 * 60_000) },
    ];
    const svc = new WorkstationService(stub(activity, [run({ runId: 'market' })]));
    const orchestrator = (await svc.agents(ME)).find((a) => a.name === 'orchestrator');
    expect(orchestrator?.state).toBe('idle');
    expect(orchestrator?.lastSeen).not.toBeNull();
  });

  it('reports running only while the run itself is running, not after it finished', async () => {
    // Sentinel's agents end a run on "sending" with no closing transition.
    const now = Date.now();
    const activity: Activity[] = [
      { runId: 'done', system: 'sentinel', agent: 'market-intelligence', state: 'sending', detail: null, createdAt: new Date(now - 2000) },
      { runId: 'live', system: 'sentinel', agent: 'risk-intelligence', state: 'thinking', detail: null, createdAt: new Date(now - 2000) },
    ];
    const runs = [run({ runId: 'done', status: 'ok' }), run({ runId: 'live', status: 'running', finishedAt: null })];
    const agents = await new WorkstationService(stub(activity, runs)).agents(ME);
    expect(agents.find((a) => a.name === 'market-intelligence')?.state).toBe('idle');
    expect(agents.find((a) => a.name === 'risk-intelligence')?.state).toBe('running');
  });

  it('lists a roster agent that never reported, as idle with no last-seen time', async () => {
    const svc = new WorkstationService(stub([], []));
    const agents = await svc.agents(ME);
    expect(agents.length).toBeGreaterThan(5);
    expect(agents.every((a) => a.state === 'idle' && a.lastSeen === null && a.transitions24h === 0)).toBe(true);
  });
});
