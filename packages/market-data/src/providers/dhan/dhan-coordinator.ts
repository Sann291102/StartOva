import { DhanUpstreamError } from './dhan-fault';
import { RateLimitBreaker } from './rate-limit-breaker';

export type DhanEndpointFamily = 'charts' | 'optionchain' | 'companyinfo' | 'other';

export interface FamilyQueueConfig {
  /** Between the starts of two calls. Dhan limits requests a second, so this is what keeps us inside. */
  minGapMs: number;
  /** How wide the gap may grow after refusals. The same as `minGapMs`: it stays as it is. */
  maxGapMs?: number;
  /**
   * Calls that may be open at once. With one, a slow answer sets the pace and not the gap:
   * at 1.6 s an answer a scan of 230 shares took six minutes (30 December 2026).
   */
  maxInFlight?: number;
  maxWaitMs: number;
  cooldownMs?: number;
  maxCooldownMs?: number;
}

export interface FamilyStats {
  family: DhanEndpointFamily;
  breaker: { open: boolean; consecutive: number; shed: number; openForMs: number };
  queueDepth: number;
  /** Calls open at Dhan now, and the gap between two starts as refusals have set it. */
  inFlight: number;
  gapMs: number;
  queuedTotal: number;
  queueShed: number;
  queueWaitMsTotal: number;
  queueWaitMsMean: number;
  queueWaitMsMax: number;
  upstreamCalls: number;
  upstreamSuccesses: number;
  upstreamLatencyMsTotal: number;
  upstreamLatencyMsMax: number;
  rateLimitEvents: number;
  lastRateLimitAt: string | null;
  lastRateLimitEndpoint: string | null;
}

export interface CoordinatorStats {
  totalRateLimitEvents: number;
  totalQueueShed: number;
  families: Record<DhanEndpointFamily, FamilyStats>;
  consumers: Array<{
    consumer: string;
    requests: number;
    cacheHits: number;
    cacheMisses: number;
    rateLimitRejects: number;
    queueWaitMsTotal: number;
  }>;
}

export function endpointFamily(endpoint: string): DhanEndpointFamily {
  const clean = endpoint.trim().toLowerCase();
  if (clean.startsWith('/charts')) return 'charts';
  if (clean.startsWith('/optionchain')) return 'optionchain';
  if (clean.startsWith('/data/companyinfo')) return 'companyinfo';
  return 'other';
}

const DEFAULT_FAMILY_CONFIG: Record<DhanEndpointFamily, FamilyQueueConfig> = {
  // Dhan Data API documented ceiling: 5 req/sec -> 220ms floor (~4.5 req/s).
  charts: { minGapMs: 220, maxGapMs: 1_760, maxInFlight: 8, maxWaitMs: 8_000, cooldownMs: 15_000, maxCooldownMs: 60_000 },
  // Dhan Option Chain documented ceiling: 1 req / 3s -> 3100ms floor.
  optionchain: { minGapMs: 3_100, maxWaitMs: 4_000, cooldownMs: 15_000, maxCooldownMs: 60_000 },
  // Company info shares Data API tier; generous spacing keeps budget free for candles.
  companyinfo: { minGapMs: 250, maxWaitMs: 6_000, cooldownMs: 15_000, maxCooldownMs: 60_000 },
  other: { minGapMs: 250, maxWaitMs: 6_000, cooldownMs: 15_000, maxCooldownMs: 60_000 },
};

/** Answers in a row before the gap is narrowed again, a tenth at a time. */
const NARROW_AFTER = 10;

interface FamilyRuntime {
  config: Required<FamilyQueueConfig>;
  breaker: RateLimitBreaker;
  chain: Promise<void>;
  lastCallAt: number;
  gapMs: number;
  answersInARow: number;
  inFlight: number;
  /** Told when an open call has ended. */
  onEnd: (() => void) | null;
  queueDepth: number;
  queuedTotal: number;
  queueShed: number;
  queueWaitMsTotal: number;
  queueWaitMsMax: number;
  upstreamCalls: number;
  upstreamSuccesses: number;
  upstreamLatencyMsTotal: number;
  upstreamLatencyMsMax: number;
  rateLimitEvents: number;
  lastRateLimitAt: number | null;
  lastRateLimitEndpoint: string | null;
}

interface ConsumerCounters {
  requests: number;
  cacheHits: number;
  cacheMisses: number;
  rateLimitRejects: number;
  queueWaitMsTotal: number;
}

/**
 * Shared Dhan account-level request coordinator.
 *
 * Isolates circuit breakers by endpoint family (`charts` vs `optionchain` vs
 * `companyinfo`) so a `429 DH-904` burst on `/charts/intraday` never shuts off
 * `/optionchain`, while maintaining per-family FIFO pacing queues that enforce
 * Dhan's documented rate limits across all consumers (`apps/web`, `api`,
 * `sentinel`, `sentinel-py`).
 */
export class DhanRequestCoordinator {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly families: Record<DhanEndpointFamily, FamilyRuntime>;
  private readonly byConsumer = new Map<string, ConsumerCounters>();

  constructor(options: {
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    families?: Partial<Record<DhanEndpointFamily, Partial<FamilyQueueConfig>>>;
  } = {}) {
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

    const make = (family: DhanEndpointFamily): FamilyRuntime => {
      const given = { ...DEFAULT_FAMILY_CONFIG[family], ...(options.families?.[family] ?? {}) };
      const merged = { cooldownMs: 15_000, maxCooldownMs: 60_000, ...given, maxInFlight: Math.max(1, Math.floor(given.maxInFlight ?? 1) || 1), maxGapMs: Math.max(given.minGapMs, given.maxGapMs ?? given.minGapMs) };
      return {
        config: merged,
        breaker: new RateLimitBreaker({
          cooldownMs: merged.cooldownMs,
          maxCooldownMs: merged.maxCooldownMs,
          now: this.now,
        }),
        chain: Promise.resolve(),
        lastCallAt: 0,
        gapMs: merged.minGapMs,
        answersInARow: 0,
        inFlight: 0,
        onEnd: null,
        queueDepth: 0,
        queuedTotal: 0,
        queueShed: 0,
        queueWaitMsTotal: 0,
        queueWaitMsMax: 0,
        upstreamCalls: 0,
        upstreamSuccesses: 0,
        upstreamLatencyMsTotal: 0,
        upstreamLatencyMsMax: 0,
        rateLimitEvents: 0,
        lastRateLimitAt: null,
        lastRateLimitEndpoint: null,
      };
    };

    this.families = {
      charts: make('charts'),
      optionchain: make('optionchain'),
      companyinfo: make('companyinfo'),
      other: make('other'),
    };
  }

  private consumerSlot(consumer: string): ConsumerCounters {
    const key = consumer || 'unknown';
    let slot = this.byConsumer.get(key);
    if (!slot) {
      slot = { requests: 0, cacheHits: 0, cacheMisses: 0, rateLimitRejects: 0, queueWaitMsTotal: 0 };
      this.byConsumer.set(key, slot);
    }
    return slot;
  }

  recordCacheOutcome(consumer: string, hit: boolean): void {
    const slot = this.consumerSlot(consumer);
    slot.requests += 1;
    if (hit) slot.cacheHits += 1;
    else slot.cacheMisses += 1;
  }

  /** Check whether the circuit breaker for a given endpoint family (or endpoint path) is open. */
  isOpen(familyOrEndpoint: DhanEndpointFamily | string, consumer?: string): DhanUpstreamError | null {
    const family =
      familyOrEndpoint in this.families
        ? (familyOrEndpoint as DhanEndpointFamily)
        : endpointFamily(familyOrEndpoint);
    const err = this.families[family].breaker.isOpen();
    if (err && consumer) {
      this.consumerSlot(consumer).rateLimitRejects += 1;
    }
    return err;
  }

  /** Record a Dhan fault against ONLY its own endpoint family's circuit breaker. */
  noteError(endpoint: string, error: unknown, consumer?: string): void {
    if (error instanceof DhanUpstreamError && error.kind === 'rate-limit') {
      const family = endpointFamily(endpoint);
      const rt = this.families[family];
      // Calls that were open when the first one was refused are refused too. They say nothing new.
      if (!rt.breaker.stats.open) {
        rt.breaker.note(error);
        rt.gapMs = Math.min(rt.gapMs * 2, rt.config.maxGapMs);
        rt.answersInARow = 0;
      }
      rt.rateLimitEvents += 1;
      rt.lastRateLimitAt = this.now();
      rt.lastRateLimitEndpoint = endpoint;
      if (consumer) {
        this.consumerSlot(consumer).rateLimitRejects += 1;
      }
    }
  }

  /** Record an upstream 200 success for `endpoint`, clearing its family breaker if applicable. */
  noteSuccess(endpoint: string): void {
    const family = endpointFamily(endpoint);
    const rt = this.families[family];
    rt.upstreamSuccesses += 1;
    // Nothing is started during the pause, so this answers a call from before the refusal.
    if (rt.breaker.stats.open) return;
    rt.breaker.noteSuccess(endpoint);
    if (rt.gapMs > rt.config.minGapMs && ++rt.answersInARow >= NARROW_AFTER) {
      rt.answersInARow = 0;
      rt.gapMs = Math.max(rt.config.minGapMs, Math.floor(rt.gapMs * 0.9));
    }
  }

  /**
   * Schedule an upstream Dhan call on `family`'s FIFO queue: started in order, a gap apart,
   * with at most `maxInFlight` of them open.
   * Rejects immediately with `DhanUpstreamError('rate-limit', 429, ...)` if the
   * family breaker is open or projected queue wait exceeds `maxWaitMs`.
   */
  schedule<T>(family: DhanEndpointFamily, fn: () => Promise<T>, consumer = 'unknown'): Promise<T> {
    const rt = this.families[family];
    const openErr = rt.breaker.isOpen();
    if (openErr) {
      this.consumerSlot(consumer).rateLimitRejects += 1;
      return Promise.reject(openErr);
    }

    const nowMs = this.now();
    const projectedWaitMs =
      Math.max(0, rt.lastCallAt + rt.gapMs - nowMs) + Math.max(0, rt.queueDepth - (rt.config.maxInFlight - 1)) * rt.gapMs;
    if (projectedWaitMs > rt.config.maxWaitMs) {
      rt.queueShed += 1;
      this.consumerSlot(consumer).rateLimitRejects += 1;
      return Promise.reject(
        new DhanUpstreamError(
          'rate-limit',
          429,
          `${family} queue is ${rt.queueDepth} deep; next slot ~${Math.round(projectedWaitMs)}ms away ` +
            `(beyond ${rt.config.maxWaitMs}ms budget). Shed rather than queued.`,
          `${family}-queue`,
        ),
      );
    }

    rt.queueDepth += 1;
    rt.queuedTotal += 1;
    const enqueuedAt = this.now();

    // The turn is over once the call has started; the next one need not wait for its answer.
    const turn = rt.chain.then(async () => {
      while (rt.inFlight >= rt.config.maxInFlight) await new Promise<void>((resolve) => { rt.onEnd = resolve; });
      const wait = Math.max(0, rt.lastCallAt + rt.gapMs - this.now());
      if (wait > 0) await this.sleep(wait);
      const startedAt = this.now();
      const waitedMs = Math.max(0, startedAt - enqueuedAt);
      rt.queueWaitMsTotal += waitedMs;
      rt.queueWaitMsMax = Math.max(rt.queueWaitMsMax, waitedMs);
      this.consumerSlot(consumer).queueWaitMsTotal += waitedMs;

      // Re-check breaker after waiting in queue in case an earlier slot just tripped it.
      const openAfterWait = rt.breaker.isOpen();
      if (openAfterWait) {
        this.consumerSlot(consumer).rateLimitRejects += 1;
        throw openAfterWait;
      }

      rt.lastCallAt = startedAt;
      rt.upstreamCalls += 1;
      rt.inFlight += 1;
      return startedAt;
    });
    rt.chain = turn.then(
      () => undefined,
      () => undefined,
    );

    return turn
      .then(async (startedAt) => {
        try {
          return await fn();
        } finally {
          const elapsed = Math.max(0, this.now() - startedAt);
          rt.upstreamLatencyMsTotal += elapsed;
          rt.upstreamLatencyMsMax = Math.max(rt.upstreamLatencyMsMax, elapsed);
          rt.inFlight -= 1;
          rt.onEnd?.();
          rt.onEnd = null;
        }
      })
      .finally(() => {
        // Also for one that was turned away: it is no longer waiting.
        rt.queueDepth -= 1;
      });
  }

  stats(): CoordinatorStats {
    const familyOut = {} as Record<DhanEndpointFamily, FamilyStats>;
    let totalRateLimitEvents = 0;
    let totalQueueShed = 0;

    for (const family of Object.keys(this.families) as DhanEndpointFamily[]) {
      const rt = this.families[family];
      totalRateLimitEvents += rt.rateLimitEvents;
      totalQueueShed += rt.queueShed;
      familyOut[family] = {
        family,
        breaker: rt.breaker.stats,
        queueDepth: rt.queueDepth,
        inFlight: rt.inFlight,
        gapMs: rt.gapMs,
        queuedTotal: rt.queuedTotal,
        queueShed: rt.queueShed,
        queueWaitMsTotal: rt.queueWaitMsTotal,
        queueWaitMsMean: rt.queuedTotal > 0 ? Math.round(rt.queueWaitMsTotal / rt.queuedTotal) : 0,
        queueWaitMsMax: rt.queueWaitMsMax,
        upstreamCalls: rt.upstreamCalls,
        upstreamSuccesses: rt.upstreamSuccesses,
        upstreamLatencyMsTotal: rt.upstreamLatencyMsTotal,
        upstreamLatencyMsMax: rt.upstreamLatencyMsMax,
        rateLimitEvents: rt.rateLimitEvents,
        lastRateLimitAt: rt.lastRateLimitAt === null ? null : new Date(rt.lastRateLimitAt).toISOString(),
        lastRateLimitEndpoint: rt.lastRateLimitEndpoint,
      };
    }

    return {
      totalRateLimitEvents,
      totalQueueShed,
      families: familyOut,
      consumers: [...this.byConsumer.entries()]
        .map(([consumer, c]) => ({ consumer, ...c }))
        .sort((a, b) => b.requests - a.requests),
    };
  }
}
