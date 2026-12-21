import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ActivityCursor,
  LIVE_ACCESS_RECHECK_MS,
  LIVE_ACTIVITY_OVERLAP_MS,
  LIVE_MAX_BUFFERED_BYTES,
  LIVE_MAX_PER_USER,
  agentAudience,
  passKey,
  sseFrame,
} from './live-events';
import { LiveEventsService, type LiveSink } from './live-events.service';

// ------------------------------------------------------------------ helpers

describe('live event helpers', () => {
  it('writes one SSE frame with an id, an event name and one line of JSON', () => {
    expect(sseFrame('pass', 7, { runId: 'r1', note: 'a\nb' })).toBe('id: 7\nevent: pass\ndata: {"runId":"r1","note":"a\\nb"}\n\n');
  });

  it('keys a pass by run, status, stage and finish, and an absent pass as empty', () => {
    expect(passKey(null)).toBe('');
    const a = passKey({ runId: 'r', status: 'running', stage: 'zone_detect', finishedAt: null });
    expect(passKey({ runId: 'r', status: 'running', stage: 'liquidity', finishedAt: null })).not.toBe(a);
  });

  it('announces each activity row once, even when the overlap reads it again', () => {
    const t0 = new Date('2026-12-21T09:00:00Z');
    const c = new ActivityCursor(t0);
    expect(c.readFrom().getTime()).toBe(t0.getTime() - LIVE_ACTIVITY_OVERLAP_MS);
    const r1 = { id: 'a', createdAt: new Date(t0.getTime() + 1000) };
    const r2 = { id: 'b', createdAt: new Date(t0.getTime() + 2000) };
    expect(c.take([r1, r2]).map((r) => r.id)).toEqual(['a', 'b']);
    // A row that committed late, with an earlier timestamp than the cursor, still counts once.
    const late = { id: 'c', createdAt: new Date(t0.getTime() + 1500) };
    expect(c.take([r1, late, r2]).map((r) => r.id)).toEqual(['c']);
    expect(c.readFrom().getTime()).toBe(r2.createdAt.getTime() - LIVE_ACTIVITY_OVERLAP_MS);
  });

  it('sends agent notices to everyone for market-wide runs, only to the owner for a per-user run, to no one for an unknown run', () => {
    const owners = new Map<string, string | null>([
      ['market', null],
      ['mine', 'u1'],
    ]);
    expect(agentAudience([{ runId: 'mine' }], owners)).toEqual({ all: false, users: new Set(['u1']) });
    expect(agentAudience([{ runId: 'market' }, { runId: 'mine' }], owners).all).toBe(true);
    expect(agentAudience([{ runId: 'ghost' }], owners)).toEqual({ all: false, users: new Set() });
  });
});

// ------------------------------------------------------------------ service

interface Frame {
  event: string;
  id: number;
  data: Record<string, unknown>;
}

class FakeSink implements LiveSink {
  chunks: string[] = [];
  ended = false;
  pending = 0;
  write(chunk: string): boolean {
    this.chunks.push(chunk);
    return true;
  }
  end(): void {
    this.ended = true;
  }
  buffered(): number {
    return this.pending;
  }
  frames(): Frame[] {
    return this.chunks
      .join('')
      .split('\n\n')
      .filter((f) => f.includes('event: '))
      .map((f) => {
        const line = (k: string) => f.split('\n').find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2) ?? '';
        return { event: line('event'), id: Number(line('id')), data: JSON.parse(line('data')) };
      });
  }
  events(): string[] {
    return this.frames().map((f) => f.event);
  }
}

interface World {
  run: { runId: string; status: string; stage: string | null; finishedAt: Date | null } | null;
  activity: Array<{ id: string; runId: string; createdAt: Date }>;
  runs: Array<{ runId: string; userId: string | null }>;
  feed: { state: 'live' | 'stale' | 'unavailable'; asOf: string | null; fingerprint: string | null };
  allowed: Map<string, boolean>;
}

function setup(world: World) {
  const prisma = {
    intelligenceRun: { findFirst: vi.fn(async () => world.run) },
    agentActivity: {
      findMany: vi.fn(async ({ where }: { where: { createdAt: { gt: Date } } }) =>
        world.activity.filter((a) => a.createdAt > where.createdAt.gt).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
      ),
    },
    agentRun: {
      findMany: vi.fn(async ({ where }: { where: { runId: { in: string[] } } }) => world.runs.filter((r) => where.runId.in.includes(r.runId))),
    },
  };
  const market = { feedMark: vi.fn(async () => world.feed) };
  const access = {
    decide: vi.fn(async (userId: string) => ({ allowed: world.allowed.get(userId) ?? true, reason: world.allowed.get(userId) === false ? 'not_entitled' : 'entitled' })),
  };
  const svc = new LiveEventsService(prisma as never, market as never, access as never);
  return { svc, prisma, market, access };
}

const NOW = Date.parse('2026-12-21T09:00:00Z');
const EXP = Math.floor((NOW + 15 * 60_000) / 1000);

function world(): World {
  return {
    run: { runId: 'p1', status: 'running', stage: 'market_scan', finishedAt: null },
    activity: [],
    runs: [],
    feed: { state: 'live', asOf: new Date(NOW).toISOString(), fingerprint: 'f1' },
    allowed: new Map(),
  };
}

describe('LiveEventsService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.WORKSTATION_MARKET_DISPLAY = 'on';
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.WORKSTATION_MARKET_DISPLAY;
  });

  it('greets a new stream with the reconnect delay and hello, and says when it will close', () => {
    const { svc } = setup(world());
    const sink = new FakeSink();
    const opened = vi.fn();
    const res = svc.subscribe('u1', EXP, sink, NOW, opened);
    expect(res.ok).toBe(true);
    expect(opened).toHaveBeenCalledOnce();
    expect(sink.chunks[0]).toMatch(/^retry: \d+\n/);
    const hello = sink.frames()[0];
    expect(hello.event).toBe('hello');
    expect(hello.data.closesAt).toBe(new Date(EXP * 1000).toISOString());
    res.ok && res.close();
  });

  it('announces a pass only when it moves, never the seeded state, with ids that only go up', async () => {
    const w = world();
    const { svc } = setup(w);
    const sink = new FakeSink();
    svc.subscribe('u1', EXP, sink, NOW);
    await svc.pollDatabase(true);
    await svc.pollDatabase();
    expect(sink.events()).toEqual(['hello']);
    w.run = { runId: 'p1', status: 'running', stage: 'zone_detect', finishedAt: null };
    await svc.pollDatabase();
    w.run = { runId: 'p1', status: 'ok', stage: null, finishedAt: new Date(NOW + 60_000) };
    await svc.pollDatabase();
    await svc.pollDatabase();
    const frames = sink.frames();
    expect(frames.map((f) => f.event)).toEqual(['hello', 'pass', 'pass']);
    expect(frames[2].data).toMatchObject({ runId: 'p1', status: 'ok', stage: null });
    expect(frames.map((f) => f.id)).toEqual([1, 2, 3]);
  });

  it('tells each user about market-wide runs and their own runs, never about another user’s', async () => {
    const w = world();
    const { svc } = setup(w);
    const mine = new FakeSink();
    const theirs = new FakeSink();
    svc.subscribe('u1', EXP, mine, NOW);
    svc.subscribe('u2', EXP, theirs, NOW);
    await svc.pollDatabase(true);

    w.runs = [
      { runId: 'own', userId: 'u1' },
      { runId: 'market', userId: null },
    ];
    w.activity = [{ id: 'a1', runId: 'own', createdAt: new Date(NOW + 1000) }];
    await svc.pollDatabase();
    expect(mine.events()).toEqual(['hello', 'agents']);
    expect(theirs.events()).toEqual(['hello']);

    w.activity.push({ id: 'a2', runId: 'market', createdAt: new Date(NOW + 2000) });
    await svc.pollDatabase();
    expect(mine.events()).toEqual(['hello', 'agents', 'agents']);
    expect(theirs.events()).toEqual(['hello', 'agents']);
    // The notice carries a time only: no agent, run, symbol or detail.
    expect(Object.keys(theirs.frames()[1].data)).toEqual(['at']);

    // A private run of u1 in the same round as a market-wide one: u2 hears the market-wide time, not u1's.
    w.activity.push({ id: 'a3', runId: 'market', createdAt: new Date(NOW + 3000) });
    w.activity.push({ id: 'a4', runId: 'own', createdAt: new Date(NOW + 3500) });
    await svc.pollDatabase();
    expect(theirs.frames().at(-1)?.data).toEqual({ at: new Date(NOW + 3000).toISOString() });
    expect(mine.frames().at(-1)?.data).toEqual({ at: new Date(NOW + 3500).toISOString() });
  });

  it('announces a market change and a feed state change, not an unchanged snapshot', async () => {
    const w = world();
    const { svc } = setup(w);
    const sink = new FakeSink();
    svc.subscribe('u1', EXP, sink, NOW);
    await svc.pollMarket(true);
    await svc.pollMarket();
    expect(sink.events()).toEqual(['hello']);
    w.feed = { ...w.feed, fingerprint: 'f2' };
    await svc.pollMarket();
    w.feed = { state: 'stale', asOf: w.feed.asOf, fingerprint: 'f2' };
    await svc.pollMarket();
    const frames = sink.frames();
    expect(frames.map((f) => f.event)).toEqual(['hello', 'market', 'market']);
    expect(frames[2].data).toEqual({ state: 'stale', asOf: w.feed.asOf });
  });

  it('paces snapshot-change notices to one per ten seconds, and still announces the change once the gap has passed', async () => {
    const w = world();
    const { svc } = setup(w);
    const sink = new FakeSink();
    svc.subscribe('u1', EXP, sink, NOW);
    await svc.pollMarket(true);
    w.feed = { ...w.feed, fingerprint: 'f2' };
    await svc.pollMarket();
    w.feed = { ...w.feed, fingerprint: 'f3' };
    vi.setSystemTime(NOW + 3_000);
    await svc.pollMarket();
    expect(sink.events()).toEqual(['hello', 'market']);
    vi.setSystemTime(NOW + 10_500);
    await svc.pollMarket();
    expect(sink.events()).toEqual(['hello', 'market', 'market']);
    // A feed state change does not wait.
    w.feed = { state: 'unavailable', asOf: w.feed.asOf, fingerprint: null };
    vi.setSystemTime(NOW + 11_000);
    await svc.pollMarket();
    expect(sink.frames().at(-1)).toMatchObject({ event: 'market', data: { state: 'unavailable' } });
  });

  it('sends no market notices while the market display is switched off', async () => {
    process.env.WORKSTATION_MARKET_DISPLAY = 'off';
    const w = world();
    const { svc, market } = setup(w);
    const sink = new FakeSink();
    svc.subscribe('u1', EXP, sink, NOW);
    await svc.pollMarket();
    expect(market.feedMark).not.toHaveBeenCalled();
  });

  it('closes a stream when its token expires', async () => {
    const { svc } = setup(world());
    const sink = new FakeSink();
    svc.subscribe('u1', EXP, sink, NOW);
    await svc.housekeeping(NOW + 60_000);
    expect(sink.ended).toBe(false);
    await svc.housekeeping(EXP * 1000);
    expect(sink.ended).toBe(true);
    expect(sink.frames().at(-1)).toMatchObject({ event: 'bye', data: { reason: 'token-expiry' } });
    expect(svc.size).toBe(0);
  });

  it('cuts a customer off within a minute of losing access, once per user however many tabs', async () => {
    const w = world();
    const { svc, access } = setup(w);
    const a = new FakeSink();
    const b = new FakeSink();
    const other = new FakeSink();
    svc.subscribe('u1', EXP, a, NOW);
    svc.subscribe('u1', EXP, b, NOW);
    svc.subscribe('u2', EXP, other, NOW);
    w.allowed.set('u1', false);
    await svc.housekeeping(NOW + LIVE_ACCESS_RECHECK_MS - 1);
    expect(access.decide).not.toHaveBeenCalled();
    await svc.housekeeping(NOW + LIVE_ACCESS_RECHECK_MS);
    expect(access.decide.mock.calls.filter(([u]) => u === 'u1')).toHaveLength(1);
    for (const s of [a, b]) {
      expect(s.ended).toBe(true);
      expect(s.frames().at(-1)).toMatchObject({ event: 'access', data: { allowed: false, reason: 'not_entitled' } });
    }
    expect(other.ended).toBe(false);
  });

  it('keeps a stream open when the access decision cannot be made right now', async () => {
    const w = world();
    const { svc, access } = setup(w);
    access.decide.mockRejectedValueOnce(new Error('db down'));
    const sink = new FakeSink();
    svc.subscribe('u1', EXP, sink, NOW);
    await svc.housekeeping(NOW + LIVE_ACCESS_RECHECK_MS);
    expect(sink.ended).toBe(false);
  });

  it('closes the oldest stream of a user past the per-user limit', () => {
    const { svc } = setup(world());
    const sinks = Array.from({ length: LIVE_MAX_PER_USER + 1 }, () => new FakeSink());
    sinks.forEach((s, i) => svc.subscribe('u1', EXP, s, NOW + i));
    expect(sinks[0].ended).toBe(true);
    expect(sinks[0].frames().at(-1)).toMatchObject({ event: 'bye', data: { reason: 'replaced' } });
    expect(sinks.slice(1).every((s) => !s.ended)).toBe(true);
    expect(svc.size).toBe(LIVE_MAX_PER_USER);
  });

  it('drops a client that stops reading', async () => {
    const w = world();
    const { svc } = setup(w);
    const sink = new FakeSink();
    svc.subscribe('u1', EXP, sink, NOW);
    sink.pending = LIVE_MAX_BUFFERED_BYTES + 1;
    await svc.housekeeping(NOW + 1000);
    expect(sink.ended).toBe(true);
    expect(svc.size).toBe(0);
  });

  it('stops reading the database when the last stream closes, and says goodbye on shutdown', async () => {
    const w = world();
    const { svc, prisma } = setup(w);
    const a = new FakeSink();
    const res = svc.subscribe('u1', EXP, a, NOW);
    await vi.advanceTimersByTimeAsync(5_000);
    const reads = prisma.intelligenceRun.findFirst.mock.calls.length;
    expect(reads).toBeGreaterThan(1);
    res.ok && res.close();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(prisma.intelligenceRun.findFirst.mock.calls.length).toBe(reads);

    const b = new FakeSink();
    svc.subscribe('u2', EXP, b, NOW);
    svc.onModuleDestroy();
    expect(b.frames().at(-1)).toMatchObject({ event: 'bye', data: { reason: 'shutdown' } });
    expect(svc.size).toBe(0);
  });

  it('turns new streams away when the replica is full', async () => {
    const mod = await import('./live-events');
    const { svc } = setup(world());
    for (let i = 0; i < mod.LIVE_MAX_TOTAL; i++) svc.subscribe(`u${i}`, EXP, new FakeSink(), NOW);
    const opened = vi.fn();
    expect(svc.subscribe('late', EXP, new FakeSink(), NOW, opened)).toEqual({ ok: false, reason: 'capacity' });
    expect(opened).not.toHaveBeenCalled();
    svc.onModuleDestroy();
  });
});
