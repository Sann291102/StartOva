/**
 * M6 live push: the event shapes and the pure helpers behind
 * `GET /workstation/stream`.
 *
 * The stream carries change NOTICES, never data. A notice says "the pass moved
 * on", "an agent you may see reported", "the market snapshot changed"; the
 * screen then re-reads the matching REST route, which applies the same guards
 * and object-level checks as always. So the stream cannot leak what the routes
 * would not return, and a missed notice costs one poll interval at worst.
 *
 * Why this is safe across API replicas: every notice is derived from
 * Postgres (IntelligenceRun, AgentActivity + AgentRun), which every replica
 * reads, or from that replica's own cached bridge snapshot, which is what that
 * replica's REST routes serve. A client may reconnect to any replica: it
 * treats every (re)connect as "re-read everything", so no event id has to be
 * meaningful across replicas and no sticky routing is needed.
 */

export const LIVE_EVENTS = ['hello', 'pass', 'agents', 'market', 'access', 'bye'] as const;
export type LiveEventName = (typeof LIVE_EVENTS)[number];

/** How often each replica reads Postgres for new notices, while anyone is connected. */
export const LIVE_POLL_MS = 2_000;
/** How often each replica checks its bridge snapshot for a change, while anyone is connected. */
export const LIVE_MARKET_MS = 3_000;
/**
 * At most one "the snapshot changed" notice this often: in market hours the
 * stocks tick constantly, and the boards re-read on each notice. A change of
 * feed state (live, stale, unavailable) is announced at once.
 */
export const LIVE_MARKET_NOTICE_MIN_MS = 10_000;
/** Comment frame so idle proxies and browsers keep the stream open. */
export const LIVE_HEARTBEAT_MS = 20_000;
/** A subscriber's access is decided again this often; a revoked customer is cut off within it. */
export const LIVE_ACCESS_RECHECK_MS = 60_000;
/** Activity rows are re-read this far back, so a row whose transaction committed late is still seen. */
export const LIVE_ACTIVITY_OVERLAP_MS = 5_000;
/** At most this many activity rows a poll; more than that just means "agents changed". */
export const LIVE_ACTIVITY_BATCH = 1_000;
/** Streams one user may hold on one replica; the oldest is closed for a new one. */
export const LIVE_MAX_PER_USER = 4;
/** Streams one replica serves; beyond it the route answers 503 and the screen keeps polling. */
export const LIVE_MAX_TOTAL = 2_000;
/** A client that lets this much pile up unread is dropped; it reconnects and re-reads. */
export const LIVE_MAX_BUFFERED_BYTES = 256 * 1024;
/** What the browser waits before reconnecting (the `retry:` field). */
export const LIVE_RETRY_MS = 3_000;

export type ByeReason = 'token-expiry' | 'replaced' | 'shutdown' | 'slow-consumer';

/** One SSE frame. `data` is JSON on one line, so it never needs splitting. */
export function sseFrame(event: LiveEventName, id: number, data: unknown): string {
  return `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** The parts of the newest pass that a screen redraws for. */
export interface PassMark {
  runId: string;
  status: string;
  stage: string | null;
  finishedAt: string | null;
}

export function passKey(p: PassMark | null): string {
  return p ? `${p.runId}|${p.status}|${p.stage ?? ''}|${p.finishedAt ?? ''}` : '';
}

/**
 * Remembers which activity rows were already announced, inside the overlap
 * window, so re-reading the last few seconds never announces a row twice.
 */
export class ActivityCursor {
  private since: Date;
  private readonly seen = new Map<string, number>();

  constructor(now: Date) {
    this.since = now;
  }

  /** Where the next read starts: the newest row seen, minus the overlap. */
  readFrom(): Date {
    return new Date(this.since.getTime() - LIVE_ACTIVITY_OVERLAP_MS);
  }

  /** The rows not announced before; moves the cursor and forgets ids older than the window. */
  take<T extends { id: string; createdAt: Date }>(rows: readonly T[]): T[] {
    const fresh: T[] = [];
    for (const r of rows) {
      if (this.seen.has(r.id)) continue;
      this.seen.set(r.id, r.createdAt.getTime());
      fresh.push(r);
      if (r.createdAt > this.since) this.since = r.createdAt;
    }
    const floor = this.since.getTime() - 2 * LIVE_ACTIVITY_OVERLAP_MS;
    for (const [id, at] of this.seen) if (at < floor) this.seen.delete(id);
    return fresh;
  }
}

/**
 * Which users get an `agents` notice for these new rows: `all` when any row
 * belongs to a market-wide run, plus each owner of a per-user run. A row whose
 * run is unknown is announced to no one, as the REST routes show it to no one.
 */
export function agentAudience(
  rows: ReadonlyArray<{ runId: string }>,
  runOwner: ReadonlyMap<string, string | null>,
): { all: boolean; users: Set<string> } {
  const users = new Set<string>();
  let all = false;
  for (const r of rows) {
    if (!runOwner.has(r.runId)) continue;
    const owner = runOwner.get(r.runId);
    if (owner === null || owner === undefined) all = true;
    else users.add(owner);
  }
  return { all, users };
}

/** Feed state as a stream notice: live data, the last good snapshot inside its grace, or none. */
export type FeedState = 'live' | 'stale' | 'unavailable';

export interface MarketMark {
  state: FeedState;
  /** When this replica last read the bridge successfully. */
  asOf: string | null;
  fingerprint: string | null;
}

export function marketKey(m: MarketMark): string {
  return `${m.state}|${m.fingerprint ?? ''}`;
}
