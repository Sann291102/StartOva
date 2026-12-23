/**
 * How market prices may be SHOWN: live, or delayed by a fixed number of
 * minutes, and whose data it is.
 *
 * ── WHY THIS EXISTS ───────────────────────────────────────────────────────
 *
 * Which prices StartOva may show its customers is a licensing decision, not
 * an engineering one. An exchange licence for 15-minute delayed data is far
 * cheaper than real-time, and SEBI's price-data circulars restrict how
 * current a price may be for some uses. The owner has not chosen a licence
 * yet, so this is a switch, default OFF (`delayMinutes: 0`), that changes
 * nothing until it is set.
 *
 * When it is on, the live-feed bridge serves every consumer the same delayed
 * view: quotes and the stream from a buffer at least `delayMinutes` old,
 * candles with no bar that ends inside the window, and no option chain at all
 * (a chain is fetched on demand and has no history to delay from). The
 * customer's screen, a paper fill and an agent all see one price, never a
 * mix.
 *
 * ── CONFIGURATION ─────────────────────────────────────────────────────────
 *
 *  MARKET_DATA_DISPLAY_DELAY_MIN  0 (default) = live; 1..60 = delayed minutes.
 *  MARKET_DATA_SOURCE_VIA         Who delivers the data. Default "Dhan".
 *
 * Both are read by the bridge AND services/api (the API counts viewers per
 * mode), so set them to the same values for both services.
 *
 * A malformed value THROWS. A typo must not silently show live prices when
 * the owner meant to switch to delayed ones: that is the licence breach this
 * switch exists to prevent.
 */

export const MAX_DISPLAY_DELAY_MINUTES = 60;

export type DisplayMode = 'live' | 'delayed';

export interface DisplayPolicy {
  mode: DisplayMode;
  /** 0 when live. */
  delayMinutes: number;
  /** Who delivers the data, e.g. "Dhan". Shown to customers. */
  via: string;
}

/** What the bridge attaches to every quote snapshot, and `/status`. */
export interface DisplayStamp extends DisplayPolicy {
  /**
   * True only in delayed mode, when the bridge has not yet held prices for
   * the full delay (just after a restart in market hours). Quotes are then
   * withheld rather than shown early.
   */
  warmingUp: boolean;
}

const VIA_PATTERN = /^[A-Za-z0-9 .&()-]{1,40}$/;

export function loadDisplayPolicy(env: NodeJS.ProcessEnv = process.env): DisplayPolicy {
  const rawDelay = (env.MARKET_DATA_DISPLAY_DELAY_MIN ?? '').trim();
  let delayMinutes = 0;
  if (rawDelay !== '') {
    if (!/^\d+$/.test(rawDelay)) {
      throw new Error(
        `MARKET_DATA_DISPLAY_DELAY_MIN must be a whole number of minutes from 0 to ${MAX_DISPLAY_DELAY_MINUTES}; got "${rawDelay}".`,
      );
    }
    delayMinutes = Number(rawDelay);
    if (delayMinutes > MAX_DISPLAY_DELAY_MINUTES) {
      throw new Error(
        `MARKET_DATA_DISPLAY_DELAY_MIN must be at most ${MAX_DISPLAY_DELAY_MINUTES}; got ${delayMinutes}.`,
      );
    }
  }
  const via = (env.MARKET_DATA_SOURCE_VIA ?? '').trim() || 'Dhan';
  if (!VIA_PATTERN.test(via)) {
    throw new Error('MARKET_DATA_SOURCE_VIA must be 1-40 letters, digits, spaces or . & ( ) -');
  }
  return { mode: delayMinutes > 0 ? 'delayed' : 'live', delayMinutes, via };
}

export function displayStamp(policy: DisplayPolicy, warmingUp = false): DisplayStamp {
  return { ...policy, warmingUp: policy.mode === 'delayed' && warmingUp };
}

/** The delay in milliseconds a stamp (or a missing one) implies. */
export function displayDelayMs(stamp: { mode?: unknown; delayMinutes?: unknown } | null | undefined): number {
  if (!stamp || stamp.mode !== 'delayed') return 0;
  const minutes = typeof stamp.delayMinutes === 'number' && Number.isFinite(stamp.delayMinutes) ? stamp.delayMinutes : 0;
  return Math.max(0, Math.min(MAX_DISPLAY_DELAY_MINUTES, minutes)) * 60_000;
}

/**
 * A rolling store of serialized snapshots, for serving a delayed view.
 *
 * `pick(now)` returns the NEWEST snapshot captured at least `delayMs` before
 * `now`, so what is served is never younger than the delay (it may be older
 * by up to one capture interval). Snapshots are kept as JSON strings: the
 * bridge serves them as-is, and a string is a fraction of the memory of the
 * object graph it came from.
 */
export class DelayedSnapshotBuffer {
  private readonly entries: Array<{ at: number; json: string }> = [];

  constructor(private readonly delayMs: number) {
    if (!(delayMs > 0)) throw new Error('DelayedSnapshotBuffer needs a positive delay');
  }

  capture(at: number, json: string): void {
    const last = this.entries[this.entries.length - 1];
    if (last && at < last.at) return; // the clock went backwards; keep order
    this.entries.push({ at, json });
    this.prune(at);
  }

  pick(now: number): string | null {
    const cutoff = now - this.delayMs;
    let found: string | null = null;
    for (const e of this.entries) {
      if (e.at <= cutoff) found = e.json;
      else break;
    }
    return found;
  }

  get size(): number {
    return this.entries.length;
  }

  /** Drop everything older than the newest entry that is already old enough. */
  private prune(now: number): void {
    const cutoff = now - this.delayMs;
    let keepFrom = 0;
    for (let i = 0; i < this.entries.length; i++) {
      if (this.entries[i].at <= cutoff) keepFrom = i;
      else break;
    }
    if (keepFrom > 0) this.entries.splice(0, keepFrom);
  }
}

type QuoteLike = { updatedAt?: string | number | null };

/**
 * The newest `updatedAt` across a snapshot's quote groups, in ms, or null when
 * no quote carries a usable stamp. When even the newest price is older than
 * the delay, the current snapshot can be served as it is.
 */
export function newestQuoteMs(snapshot: Record<string, unknown>): number | null {
  let newest: number | null = null;
  for (const group of ['indices', 'sectors', 'stocks', 'etfs', 'commodities']) {
    const list = snapshot[group];
    if (!Array.isArray(list)) continue;
    for (const q of list as QuoteLike[]) {
      const raw = q?.updatedAt;
      const at = typeof raw === 'number' ? raw : typeof raw === 'string' ? Date.parse(raw) : NaN;
      if (Number.isFinite(at) && (newest === null || at > newest)) newest = at;
    }
  }
  return newest;
}

const INTERVAL_MS: Record<string, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '1d': 86_400_000,
};

/** Bar length for a bridge candle interval, or null when unknown. */
export function candleIntervalMs(interval: string): number | null {
  return INTERVAL_MS[interval] ?? null;
}

/**
 * Candles with every bar that ends inside the delay window removed.
 *
 * A bar is kept only when it closed at or before `now - delay`: a bar still
 * open at the cutoff carries a high, low and close from inside the window.
 * A daily bar is treated as 24 hours from its stamp, which hides today's bar
 * until midnight plus the delay. That is conservative on purpose: a hidden
 * bar is a missing price, never an early one. An unknown interval returns
 * nothing.
 */
export function trimCandlesForDelay<T extends { timestamp: number }>(
  candles: T[],
  interval: string,
  nowMs: number,
  delayMs: number,
): T[] {
  if (!(delayMs > 0)) return candles;
  const length = candleIntervalMs(interval);
  if (length === null) return [];
  const cutoff = nowMs - delayMs;
  return candles.filter((c) => Number.isFinite(c.timestamp) && c.timestamp + length <= cutoff);
}
