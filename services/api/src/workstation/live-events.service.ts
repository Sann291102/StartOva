import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { IntelligenceAccessService } from './intelligence-access.service';
import {
  ActivityCursor,
  LIVE_ACCESS_RECHECK_MS,
  LIVE_ACTIVITY_BATCH,
  LIVE_HEARTBEAT_MS,
  LIVE_MARKET_MS,
  LIVE_MARKET_NOTICE_MIN_MS,
  LIVE_MAX_BUFFERED_BYTES,
  LIVE_MAX_PER_USER,
  LIVE_MAX_TOTAL,
  LIVE_POLL_MS,
  LIVE_RETRY_MS,
  agentAudience,
  marketKey,
  passKey,
  sseFrame,
  type ByeReason,
  type LiveEventName,
  type MarketMark,
  type PassMark,
} from './live-events';
import { MarketIntelService, marketDisplayEnabled } from './market-intel.service';

/** The few things the service needs from an HTTP response; the controller adapts the real one. */
export interface LiveSink {
  write(chunk: string): boolean;
  end(): void;
  /** Bytes queued and not yet sent: a slow client is dropped past LIVE_MAX_BUFFERED_BYTES. */
  buffered(): number;
}

interface Subscriber {
  key: number;
  userId: string;
  sink: LiveSink;
  seq: number;
  openedAt: number;
  /** When the access token that opened the stream expires (ms). The stream closes then. */
  expiresAt: number;
  accessCheckedAt: number;
  closed: boolean;
}

export type SubscribeResult = { ok: true; close: () => void } | { ok: false; reason: 'capacity' };

/**
 * M6 live push, one per API replica.
 *
 * Each replica serves its own connections and reads the shared database for
 * what to announce (see live-events.ts for why that is multi-instance safe).
 * The timers run only while this replica has at least one subscriber, and
 * they are read-only: no leader election is needed, because nothing is
 * written and every replica must serve its own clients.
 */
@Injectable()
export class LiveEventsService implements OnModuleDestroy {
  private readonly logger = new Logger(LiveEventsService.name);
  private readonly subs = new Map<number, Subscriber>();
  private nextKey = 1;
  private timers: NodeJS.Timeout[] = [];
  private cursor: ActivityCursor | null = null;
  private lastPass = '';
  private lastMarket = '';
  private lastMarketState = '';
  private lastMarketNoticeAt = 0;
  /** The round in flight, if any: a second caller waits for it rather than starting another. */
  private dbRound: Promise<void> | null = null;
  private marketRound: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly market: MarketIntelService,
    private readonly access: IntelligenceAccessService,
  ) {}

  get size(): number {
    return this.subs.size;
  }

  /**
   * Opens a stream for a user whose access the guard has just allowed.
   * `tokenExp` is the JWT `exp` (seconds); the stream ends there so a
   * signed-out or revoked session never outlives its token.
   */
  subscribe(
    userId: string,
    tokenExp: number | undefined,
    sink: LiveSink,
    now: number = Date.now(),
    /** Called once the stream is accepted, before its first byte (the controller sends its headers here). */
    onOpen?: () => void,
  ): SubscribeResult {
    if (this.subs.size >= LIVE_MAX_TOTAL) return { ok: false, reason: 'capacity' };
    const own = [...this.subs.values()].filter((s) => s.userId === userId).sort((a, b) => a.openedAt - b.openedAt);
    while (own.length >= LIVE_MAX_PER_USER) this.bye(own.shift() as Subscriber, 'replaced');

    const sub: Subscriber = {
      key: this.nextKey++,
      userId,
      sink,
      seq: 0,
      openedAt: now,
      expiresAt: typeof tokenExp === 'number' && Number.isFinite(tokenExp) ? tokenExp * 1000 : now + 15 * 60_000,
      accessCheckedAt: now,
      closed: false,
    };
    this.subs.set(sub.key, sub);
    onOpen?.();
    sink.write(`retry: ${LIVE_RETRY_MS}\n: connected\n\n`);
    this.send(sub, 'hello', { at: new Date(now).toISOString(), closesAt: new Date(sub.expiresAt).toISOString() });
    this.start(now);
    return { ok: true, close: () => this.drop(sub) };
  }

  onModuleDestroy(): void {
    for (const s of [...this.subs.values()]) this.bye(s, 'shutdown');
    this.stop();
  }

  // ---------------------------------------------------------------- timers

  private start(now: number): void {
    if (this.timers.length) return;
    this.cursor = new ActivityCursor(new Date(now));
    this.lastPass = '';
    this.lastMarket = '';
    this.lastMarketState = '';
    this.lastMarketNoticeAt = 0;
    this.timers = [
      setInterval(() => void this.pollDatabase(), LIVE_POLL_MS),
      setInterval(() => void this.pollMarket(), LIVE_MARKET_MS),
      setInterval(() => void this.housekeeping(), LIVE_HEARTBEAT_MS),
    ];
    for (const t of this.timers) t.unref?.();
    // Seed the pass and market marks so the first change is a real change.
    void this.pollDatabase(true);
    void this.pollMarket(true);
  }

  private stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.cursor = null;
  }

  /** One round of database reads: the newest pass, and agent activity since the cursor. */
  pollDatabase(seed = false): Promise<void> {
    if (this.dbRound) return this.dbRound;
    if (!this.subs.size) return Promise.resolve();
    this.dbRound = this.readDatabase(seed).finally(() => {
      this.dbRound = null;
    });
    return this.dbRound;
  }

  private async readDatabase(seed: boolean): Promise<void> {
    try {
      const run = await this.prisma.intelligenceRun.findFirst({
        orderBy: { startedAt: 'desc' },
        select: { runId: true, status: true, stage: true, finishedAt: true },
      });
      const mark: PassMark | null = run
        ? { runId: run.runId, status: run.status, stage: run.stage, finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null }
        : null;
      const key = passKey(mark);
      if (key !== this.lastPass) {
        this.lastPass = key;
        if (!seed && mark) this.broadcast('pass', mark);
      }

      const cursor = this.cursor;
      if (!cursor) return;
      const rows = await this.prisma.agentActivity.findMany({
        where: { createdAt: { gt: cursor.readFrom() } },
        orderBy: { createdAt: 'asc' },
        take: LIVE_ACTIVITY_BATCH,
        select: { id: true, runId: true, createdAt: true },
      });
      const fresh = cursor.take(rows);
      if (!fresh.length) return;
      const runIds = [...new Set(fresh.map((r) => r.runId))];
      const runs = await this.prisma.agentRun.findMany({ where: { runId: { in: runIds } }, select: { runId: true, userId: true } });
      const owners = new Map(runs.map((r) => [r.runId, r.userId]));
      const audience = agentAudience(fresh, owners);
      // Each subscriber is told the time of the newest row THEY may see, never a
      // time that only another user's private run could account for.
      const newest = new Map<string | null, Date>();
      for (const r of fresh) {
        if (!owners.has(r.runId)) continue;
        const owner = owners.get(r.runId) ?? null;
        const cur = newest.get(owner);
        if (!cur || r.createdAt > cur) newest.set(owner, r.createdAt);
      }
      for (const s of this.subs.values()) {
        if (!audience.all && !audience.users.has(s.userId)) continue;
        const market = newest.get(null);
        const own = newest.get(s.userId);
        const at = market && own ? (market > own ? market : own) : (market ?? own);
        if (at) this.send(s, 'agents', { at: at.toISOString() });
      }
    } catch (err) {
      // The screen keeps its own polling; a failed read just means no notice this round.
      this.logger.warn(`live stream: database read failed (${(err as Error).message})`);
    }
  }

  /** This replica's bridge snapshot: announce a change of content or of feed state. */
  pollMarket(seed = false): Promise<void> {
    if (this.marketRound) return this.marketRound;
    if (!this.subs.size || !marketDisplayEnabled()) return Promise.resolve();
    this.marketRound = this.readMarket(seed).finally(() => {
      this.marketRound = null;
    });
    return this.marketRound;
  }

  private async readMarket(seed: boolean): Promise<void> {
    try {
      const mark: MarketMark = await this.market.feedMark();
      const key = marketKey(mark);
      if (key === this.lastMarket) return;
      const now = Date.now();
      const stateChanged = mark.state !== this.lastMarketState;
      // Content alone: wait out the minimum gap; the change is picked up again next round.
      if (!seed && !stateChanged && now - this.lastMarketNoticeAt < LIVE_MARKET_NOTICE_MIN_MS) return;
      this.lastMarket = key;
      this.lastMarketState = mark.state;
      if (!seed) {
        this.lastMarketNoticeAt = now;
        this.broadcast('market', { state: mark.state, asOf: mark.asOf });
      }
    } catch (err) {
      this.logger.warn(`live stream: market check failed (${(err as Error).message})`);
    }
  }

  /** Heartbeats, token expiry and the periodic access decision. */
  async housekeeping(now: number = Date.now()): Promise<void> {
    const due: Subscriber[] = [];
    for (const s of [...this.subs.values()]) {
      if (now >= s.expiresAt) {
        this.bye(s, 'token-expiry');
        continue;
      }
      this.write(s, ': ping\n\n');
      if (now - s.accessCheckedAt >= LIVE_ACCESS_RECHECK_MS) due.push(s);
    }
    // One decision per user, however many tabs they have open.
    const users = [...new Set(due.map((s) => s.userId))];
    for (const userId of users) {
      let allowed = true;
      let reason: string | null = null;
      try {
        const decision = await this.access.decide(userId);
        allowed = decision.allowed;
        reason = decision.allowed ? null : decision.reason;
      } catch {
        // Could not decide now: keep the stream and ask again next round.
        continue;
      }
      for (const s of due) {
        if (s.userId !== userId || s.closed) continue;
        s.accessCheckedAt = now;
        if (!allowed) {
          this.send(s, 'access', { allowed: false, reason });
          this.drop(s);
        }
      }
    }
  }

  // ---------------------------------------------------------------- writes

  private broadcast(event: LiveEventName, data: unknown): void {
    for (const s of this.subs.values()) this.send(s, event, data);
  }

  private send(s: Subscriber, event: LiveEventName, data: unknown): void {
    s.seq += 1;
    this.write(s, sseFrame(event, s.seq, data));
  }

  private write(s: Subscriber, chunk: string): void {
    if (s.closed) return;
    try {
      s.sink.write(chunk);
    } catch {
      this.drop(s);
      return;
    }
    if (s.sink.buffered() > LIVE_MAX_BUFFERED_BYTES) this.bye(s, 'slow-consumer');
  }

  private bye(s: Subscriber, reason: ByeReason): void {
    if (s.closed) return;
    s.seq += 1;
    try {
      s.sink.write(sseFrame('bye', s.seq, { reason }));
    } catch {
      // closing anyway
    }
    this.drop(s);
  }

  private drop(s: Subscriber): void {
    if (s.closed) return;
    s.closed = true;
    this.subs.delete(s.key);
    try {
      s.sink.end();
    } catch {
      // already gone
    }
    if (!this.subs.size) this.stop();
  }
}
