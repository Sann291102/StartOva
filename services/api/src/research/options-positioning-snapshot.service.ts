import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { istDateKey, istMidnightUtc, isTradingDay } from '@startova/market-data';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';
import { structureIndexUniverse, structureUniverse, type FeedSnapshot } from '../workstation/market-intel';
import {
  POSITIONING_RULES_VERSION,
  chainDescribesClose,
  computePositioning,
  nextPreOpenUtc,
  parseBridgeChain,
  pickSeries,
  sessionCloseUtc,
} from './options-positioning';

export const OPTIONS_POSITIONING_JOB = 'research-options-positioning';
/** How often the loop wakes to see whether there is work. */
const TICK_MS = 5 * 60_000;
/** The pass starts this long after the 15:30 IST close, so Dhan's chain carries the closing OI. */
const START_AFTER_CLOSE_MS = 15 * 60_000;
/** It stops this long before the next session's 09:00 IST pre-open. */
const STOP_BEFORE_PRE_OPEN_MS = 15 * 60_000;
/** How far back the catch-up looks for the last trading day (covers the longest NSE holiday run). */
const MAX_LOOKBACK_DAYS = 10;
/** Attempts per symbol per day before the pass leaves it for tomorrow (per process, safe to lose). */
const MAX_ATTEMPTS = 3;
const BRIDGE_TIMEOUT_MS = 15_000;
const CALLER = 'research-options';
const DEFAULT_RETENTION_DAYS = 400;
/**
 * Gap between two of this job's option-chain calls. The bridge spaces chain
 * calls 3.1 s apart, but that is per bridge process and shared with customers'
 * reads, and Dhan answered 805 ("Too many requests. Further requests may result
 * in the user being blocked") to a 3.3 s cadence on 2026-12-23. The job is not
 * in a hurry: it has the whole evening.
 */
const DEFAULT_GAP_MS = 10_000;
const MIN_GAP_MS = 5_000;

/** `OPTIONS_POSITIONING_SNAPSHOT=on` turns the daily job on. Off by default: it spends the shared Dhan option-chain budget. */
export function positioningSnapshotEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.OPTIONS_POSITIONING_SNAPSHOT ?? '').trim().toLowerCase() === 'on';
}

/**
 * The trading date whose close may be snapshotted at `now`, or null: the most
 * recent NSE trading day whose 15:30 IST close was at least 15 minutes ago,
 * until 15 minutes before the next session's 09:00 IST pre-open. So the job
 * runs the evening after each session, and an API that was down that evening
 * catches up overnight or over a weekend or holiday.
 */
export function snapshotSession(now: Date): string | null {
  const t = now.getTime();
  let day = istMidnightUtc(istDateKey(now));
  for (let i = 0; i <= MAX_LOOKBACK_DAYS; i++, day = new Date(day.getTime() - 86_400_000)) {
    if (!isTradingDay(day)) continue;
    const date = istDateKey(day);
    if (t < sessionCloseUtc(date) + START_AFTER_CLOSE_MS) continue;
    return t < nextPreOpenUtc(date) - STOP_BEFORE_PRE_OPEN_MS ? date : null;
  }
  return null;
}

export function callGapMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.OPTIONS_POSITIONING_GAP_MS);
  return Number.isFinite(n) && n >= MIN_GAP_MS ? Math.floor(n) : DEFAULT_GAP_MS;
}

function retentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.OPTIONS_POSITIONING_RETENTION_DAYS);
  return Number.isFinite(n) && n >= 30 ? Math.floor(n) : DEFAULT_RETENTION_DAYS;
}

/** What one symbol's read came to. Exported for tests. */
export type SymbolResult =
  | { kind: 'stored' }
  | { kind: 'no-options' }
  /** The Dhan token is expired or refused: every symbol fails until an operator renews it. */
  | { kind: 'credential' }
  /** Dhan or the bridge is shedding option-chain calls: stop and come back next tick. */
  | { kind: 'rate-limit' }
  | { kind: 'retry'; reason: string };

class BridgeFault extends Error {}

/** Per pass: the stock series last seen, tried first for the next stock (NSE stock options share monthly expiries). */
interface PassState {
  stockExpiries: unknown[] | null;
  lastCallAt: number;
}

/**
 * Task 3D-2: once per NSE trading day, after the close, read the option chain
 * of every headline index and F&O stock the bridge carries, and store its
 * put/call ratio, open-interest totals, max pain and the strikes around spot
 * (`OptionPositioningSnapshot`, one row per symbol per day).
 *
 * - Leader-elected, so a second API replica never reads twice.
 * - Reads through the live-feed bridge, the one process that holds the Dhan
 *   connection, one call at a time with `callGapMs` (default 10 s) between
 *   calls, and with `stream=0` so the reads do not start streaming legs. Stocks
 *   reuse the expiry list of the stock before them, so most cost one chain
 *   call: a full pass over ~210 names takes about 40 minutes.
 * - Stops the pass on a rate-limit or credential answer and tries again on the
 *   next tick (5 min), without using up the symbols' attempts.
 * - Runs from 15:45 IST after each session until shortly before the next
 *   session's pre-open (`snapshotSession`), so a missed evening catches up.
 * - Stores a chain only when the bridge says it was fetched after that
 *   session's 15:30 IST close and before the next pre-open (`chainAt`); a chain
 *   cached from during the session is not the close.
 * - Idempotent: the (symbol, tradingDate) key with ON CONFLICT DO NOTHING, and
 *   each pass skips what is already stored.
 */
@Injectable()
export class OptionsPositioningSnapshotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OptionsPositioningSnapshotService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  /** Per IST date, per process: attempts and symbols with no option chain. Safe to lose. */
  private day = { date: '', attempts: new Map<string, number>(), noOptions: new Set<string>(), finished: false, pruned: false };

  /** How the job waits between bridge calls; replaced in tests. */
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));
  gapMs = callGapMs();

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
  ) {}

  onModuleInit(): void {
    if (!positioningSnapshotEnabled()) return;
    this.leader.register(OPTIONS_POSITIONING_JOB);
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
    this.logger.log(`options positioning snapshot on (OPTIONS_POSITIONING_SNAPSHOT=on, ${this.gapMs} ms between chain calls)`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private bridgeUrl(): string {
    return (process.env.DHAN_LIVE_URL || 'http://localhost:4600').replace(/\/$/, '');
  }

  async tick(now: Date = new Date()): Promise<void> {
    if (this.running || !this.leader.isLeader(OPTIONS_POSITIONING_JOB)) return;
    const date = snapshotSession(now);
    if (!date) return;
    if (this.day.date !== date) {
      this.day = { date, attempts: new Map(), noOptions: new Set(), finished: false, pruned: false };
    }
    if (this.day.finished) return;
    this.running = true;
    try {
      await this.pass(date);
    } catch (err) {
      this.logger.warn(`options positioning pass skipped: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** One pass over every symbol not yet stored for `date`. */
  async pass(date: string): Promise<{ stored: number; pending: number; stoppedOn: 'credential' | 'rate-limit' | null }> {
    const feed = await this.getJson<FeedSnapshot>('/quotes');
    const indices = structureIndexUniverse(feed);
    const universe = [...indices, ...structureUniverse(feed).filter((s) => !indices.includes(s))];
    const isIndex = new Set(indices);
    const have = await this.prisma.optionPositioningSnapshot.findMany({ where: { tradingDate: date }, select: { symbol: true } });
    const done = new Set(have.map((r) => r.symbol));
    const open = (s: string) => !done.has(s) && !this.day.noOptions.has(s) && (this.day.attempts.get(s) ?? 0) < MAX_ATTEMPTS;
    const todo = universe.filter(open);

    const state: PassState = { stockExpiries: null, lastCallAt: 0 };
    const storedNow = new Set<string>();
    const reasons = new Map<string, number>();
    let stoppedOn: 'credential' | 'rate-limit' | null = null;
    for (const symbol of todo) {
      this.day.attempts.set(symbol, (this.day.attempts.get(symbol) ?? 0) + 1);
      const r = await this.readOne(symbol, date, isIndex.has(symbol), state);
      if (r.kind === 'stored') storedNow.add(symbol);
      else if (r.kind === 'no-options') this.day.noOptions.add(symbol);
      else if (r.kind === 'retry') reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
      else {
        // Not the symbol's fault: hand the attempt back and stop until the next tick.
        this.day.attempts.set(symbol, (this.day.attempts.get(symbol) ?? 1) - 1);
        stoppedOn = r.kind;
        break;
      }
    }

    const pending = universe.filter((s) => open(s) && !storedNow.has(s)).length;
    if (stoppedOn === 'credential') {
      this.logger.warn('options positioning paused: the bridge reports a Dhan credential fault; retrying every 5 minutes.');
    } else if (stoppedOn === 'rate-limit') {
      this.logger.warn('options positioning paused: option-chain calls are being rate-limited; retrying in 5 minutes.');
    } else if (pending === 0) {
      this.day.finished = true;
      await this.prune();
    }
    const stored = storedNow.size;
    const why = [...reasons].map(([k, n]) => `${k} ×${n}`).join('; ');
    this.logger.log(
      `options positioning ${date}: ${stored} stored this pass, ${done.size + stored}/${universe.length} stored, ` +
        `${this.day.noOptions.size} without options, ${pending} pending${why ? ` (${why})` : ''}`,
    );
    return { stored, pending, stoppedOn };
  }

  /** Read and store one symbol's chain for `date`. */
  async readOne(symbol: string, date: string, index: boolean, state: PassState = { stockExpiries: null, lastCallAt: 0 }): Promise<SymbolResult> {
    try {
      // A stock first tries the series of the stock before it; its own list is
      // read only when that series is not listed for it.
      const shared = !index && state.stockExpiries ? pickSeries(state.stockExpiries, date) : null;
      if (shared) {
        const r = await this.readChain(symbol, date, shared, state);
        if (r.kind !== 'retry' || r.reason !== 'series not listed') return r;
      }
      const list = await this.call<{ expiries?: unknown; fault?: unknown; needsOperator?: unknown }>(
        `/optionchain/expirylist?symbol=${encodeURIComponent(symbol)}`,
        state,
      );
      const fault = faultOf(list);
      if (fault) return fault;
      const expiries = Array.isArray(list.expiries) ? list.expiries : [];
      if (expiries.length === 0) return { kind: 'no-options' };
      if (!index) state.stockExpiries = expiries;
      const expiry = pickSeries(expiries, date);
      if (!expiry) return { kind: 'retry', reason: 'no series listed after the session' };
      const r = await this.readChain(symbol, date, expiry, state);
      return r.kind === 'retry' && r.reason === 'series not listed' ? { kind: 'retry', reason: 'the bridge served a different series' } : r;
    } catch (err) {
      return { kind: 'retry', reason: err instanceof BridgeFault ? err.message : 'bridge unreachable' };
    }
  }

  private async readChain(symbol: string, date: string, expiry: string, state: PassState): Promise<SymbolResult> {
    const body = await this.call<unknown>(
      `/optionchain?symbol=${encodeURIComponent(symbol)}&expiry=${encodeURIComponent(expiry)}&stream=0`,
      state,
    );
    const fault = faultOf(body);
    if (fault) return fault;
    const chain = parseBridgeChain(body);
    if (chain.resolvedExpiry !== expiry) return { kind: 'retry', reason: 'series not listed' };
    if (!chainDescribesClose(chain.chainAt, date)) return { kind: 'retry', reason: 'chain not fetched after the close' };
    if (chain.strikes.length === 0) return { kind: 'retry', reason: 'empty chain' };

    const p = computePositioning(chain);
    await this.prisma.optionPositioningSnapshot.createMany({
      data: [
        {
          symbol,
          tradingDate: date,
          expiry,
          chainAt: chain.chainAt as Date,
          spot: p.spot,
          totalCallOi: p.totalCallOi,
          totalPutOi: p.totalPutOi,
          prevCallOi: p.prevCallOi,
          prevPutOi: p.prevPutOi,
          callVolume: p.callVolume,
          putVolume: p.putVolume,
          pcrOi: p.pcrOi,
          pcrVolume: p.pcrVolume,
          maxPain: p.maxPain,
          maxCallOiStrike: p.maxCallOiStrike,
          maxPutOiStrike: p.maxPutOiStrike,
          strikeCount: p.strikeCount,
          strikes: p.strikes as unknown as Prisma.InputJsonValue,
          ruleVersion: POSITIONING_RULES_VERSION,
        },
      ],
      skipDuplicates: true,
    });
    return { kind: 'stored' };
  }

  /** One paced call to an option-chain route. */
  private async call<T>(path: string, state: PassState): Promise<T> {
    const wait = state.lastCallAt + this.gapMs - Date.now();
    if (state.lastCallAt > 0 && wait > 0) await this.sleep(wait);
    try {
      return await this.getJson<T>(path);
    } finally {
      state.lastCallAt = Date.now();
    }
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await fetch(`${this.bridgeUrl()}${path}`, {
      headers: { 'x-startova-caller': CALLER },
      signal: AbortSignal.timeout(BRIDGE_TIMEOUT_MS),
    });
    if (!res.ok) throw new BridgeFault(`bridge answered ${res.status}`);
    const body = (await res.json()) as unknown;
    if (!body || typeof body !== 'object') throw new BridgeFault('bridge answered a non-object');
    return body as T;
  }

  /** Once a day, after a finished pass: drop rows past the retention window. */
  private async prune(): Promise<void> {
    if (this.day.pruned) return;
    this.day.pruned = true;
    const cutoff = istDateKey(new Date(Date.now() - retentionDays() * 86_400_000));
    try {
      const { count } = await this.prisma.optionPositioningSnapshot.deleteMany({ where: { tradingDate: { lt: cutoff } } });
      if (count) this.logger.log(`options positioning: pruned ${count} rows before ${cutoff}`);
    } catch (err) {
      this.logger.warn(`options positioning prune failed: ${(err as Error).message}`);
    }
  }
}

/**
 * The bridge's fault labels (`describeFault`): `auth` or `needsOperator` is a
 * dead Dhan token; `rate-limit`, on the answer or on a retained chain served
 * because a refresh was refused, means stop calling for now; any other fault is
 * a retry for this symbol.
 */
function faultOf(body: unknown): SymbolResult | null {
  const b = (body ?? {}) as { fault?: unknown; needsOperator?: unknown; refreshFault?: unknown };
  if (b.fault === 'auth' || b.needsOperator === true || b.refreshFault === 'auth') return { kind: 'credential' };
  if (b.fault === 'rate-limit' || b.refreshFault === 'rate-limit') return { kind: 'rate-limit' };
  if (typeof b.fault === 'string') return { kind: 'retry', reason: `bridge fault ${b.fault.slice(0, 20)}` };
  return null;
}
