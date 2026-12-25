import { istDateKey, istMidnightUtc, isWeekend } from '../../calendar/nse-calendar';
import { DhanUpstreamError } from './dhan-fault';

/**
 * The option chain as it stood at the last close, put together from Dhan's
 * daily bars of the single contracts.
 *
 * On 2026-12-25 Dhan's option chain endpoints were down for hours and its charts
 * were not. A daily bar of a contract carries the closing price, the volume and
 * the open interest, so the page can show real strikes meanwhile. Implied
 * volatility, Greeks, bid and ask are not in a bar: they stay missing and are
 * never worked out here.
 *
 * Like `saved-chains.ts` this is for LOOKING AT, never for pricing.
 */

/** One request a contract, two a strike, so only the strikes around the price. */
export const CLOSING_STRIKES = 21;

const CLOSE_AFTER_MIDNIGHT_MS = (15 * 60 + 30) * 60_000;
const DAY_MS = 86_400_000;

/** 15:30 IST of an IST day. */
export const closeOf = (day: string): number => istMidnightUtc(day).getTime() + CLOSE_AFTER_MIDNIGHT_MS;

/** The last weekday 15:30 IST before `now`. Of a holiday it says too much, which costs a look and no wrong figure. */
export function lastCloseBefore(now: number): number {
  for (let at = now; ; at -= DAY_MS) {
    const close = closeOf(istDateKey(new Date(at)));
    if (close <= now && !isWeekend(new Date(close))) return close;
  }
}

/** The strikes closest to the price, in order. */
export function nearestStrikes(strikes: Iterable<number>, spot: number, count = CLOSING_STRIKES): number[] {
  return [...new Set(strikes)]
    .sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot))
    .slice(0, count)
    .sort((a, b) => a - b);
}

/** Dhan's `/charts/historical` answer with `oi: true`. */
export interface DailyBars {
  timestamp?: number[];
  close?: number[];
  volume?: number[];
  open_interest?: number[];
}

/** The bridge's leg. What a bar does not know is 0 or null, which readers show as missing. */
export interface ClosingLeg {
  ltp: number;
  previousClose: number;
  oi: number;
  previousOi: number;
  volume: number;
  previousVolume: number;
  iv: number;
  bid: number;
  ask: number;
  delta: null;
  theta: null;
  gamma: null;
  vega: null;
}

/** The last finished day of a contract, or null. The bar of a running session is left out. */
export function closingLeg(bars: DailyBars | null, now: number): { day: string; leg: ClosingLeg } | null {
  const days = (bars?.timestamp ?? [])
    .map((seconds, i) => ({
      day: istDateKey(new Date(seconds * 1000)),
      close: bars?.close?.[i] ?? 0,
      volume: bars?.volume?.[i] ?? 0,
      oi: bars?.open_interest?.[i] ?? 0,
    }))
    .filter((b) => b.close > 0 && closeOf(b.day) <= now)
    .sort((a, b) => a.day.localeCompare(b.day));
  const last = days[days.length - 1];
  if (!last) return null;
  const before = days[days.length - 2];
  return {
    day: last.day,
    leg: {
      ltp: last.close,
      previousClose: before?.close ?? 0,
      oi: last.oi,
      previousOi: before?.oi ?? 0,
      volume: last.volume,
      previousVolume: before?.volume ?? 0,
      iv: 0,
      bid: 0,
      ask: 0,
      delta: null,
      theta: null,
      gamma: null,
      vega: null,
    },
  };
}

export interface ClosingChain {
  /** The day whose close this is. */
  day: string;
  strikes: Array<{ strike: number; ce: ClosingLeg | null; pe: ClosingLeg | null }>;
}

export type ReadBars = (strike: number, type: 'CE' | 'PE') => Promise<DailyBars | null>;

/**
 * Reads the contracts one after the other, which leaves more than half of the
 * account's five requests a second to everyone's charts. A fault ends it: a chain
 * with holes made by faults would look like strikes that did not trade.
 */
export async function buildClosingChain(strikes: readonly number[], read: ReadBars, now: number): Promise<ClosingChain | null> {
  const found = new Map<string, { day: string; leg: ClosingLeg }>();
  for (const strike of strikes) {
    for (const type of ['CE', 'PE'] as const) {
      const leg = closingLeg(await read(strike, type), now);
      if (leg) found.set(`${strike}|${type}`, leg);
    }
  }
  const day = [...found.values()].map((f) => f.day).sort().pop();
  if (!day) return null;
  // A contract that last traded on an earlier day has no price at this close.
  const at = (strike: number, type: 'CE' | 'PE') => {
    const hit = found.get(`${strike}|${type}`);
    return hit?.day === day ? hit.leg : null;
  };
  return { day, strikes: strikes.map((strike) => ({ strike, ce: at(strike, 'CE'), pe: at(strike, 'PE') })).filter((s) => s.ce || s.pe) };
}

export interface ClosingChainsOptions {
  /** How many builds may start in `windowMs`. The route that asks is public. */
  maxBuilds?: number;
  windowMs?: number;
  /** How many may wait behind the one that runs. */
  maxWaiting?: number;
  /** Told of a build that failed. */
  onFault?: (err: unknown) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const KEPT = 250;
/** After a build failed, and when the last close was not in Dhan's bars yet. */
const AGAIN_AFTER_FAULT_MS = 30_000;
const AGAIN_AFTER_OLD_DAY_MS = 60 * 60_000;
/** Longer than the shared breaker's first rest of 15 s. */
const RATE_LIMIT_REST_MS = 16_000;
const RATE_LIMIT_RESTS = 4;

/**
 * Closing chains, each built once and in the background: some forty requests of
 * the one Dhan account take about twenty seconds, longer than a page should wait
 * for one answer. One build at a time, and only so many in a stretch of time, so
 * that opening many expiries does not take the charts away from everyone.
 */
export class ClosingChains {
  private readonly kept = new Map<string, { chain: ClosingChain | null; until: number }>();
  private readonly building = new Set<string>();
  private started: number[] = [];
  private turn: Promise<void> = Promise.resolve();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: ClosingChainsOptions = {}) {
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** What there is now. `building` says that asking again in some seconds is worth it. */
  ask(name: string, strikes: () => number[], read: ReadBars): { chain: ClosingChain | null; building: boolean } {
    const now = this.now();
    const wanted = lastCloseBefore(now);
    const key = `${name}|${wanted}`;
    const kept = this.kept.get(key);
    if (this.building.has(key)) return { chain: kept?.chain ?? null, building: true };
    if (kept && now < kept.until) return { chain: kept.chain, building: false };

    const { maxBuilds = 12, windowMs = 10 * 60_000, maxWaiting = 3 } = this.options;
    this.started = this.started.filter((at) => now - at < windowMs);
    if (this.started.length >= maxBuilds || this.building.size > maxWaiting) return { chain: kept?.chain ?? null, building: false };
    const list = strikes();
    if (list.length === 0) return { chain: null, building: false };

    this.started.push(now);
    this.building.add(key);
    this.turn = this.turn.then(async () => {
      try {
        const chain = await buildClosingChain(list, this.patient(read), this.now());
        const done = chain !== null && closeOf(chain.day) >= wanted;
        this.keep(key, chain, done ? Infinity : this.now() + AGAIN_AFTER_OLD_DAY_MS);
      } catch (err) {
        this.keep(key, kept?.chain ?? null, this.now() + AGAIN_AFTER_FAULT_MS);
        this.options.onFault?.(err);
      } finally {
        this.building.delete(key);
      }
    });
    return { chain: kept?.chain ?? null, building: true };
  }

  /** The account is shared, so a rate limit is waited out and the build goes on where it was. */
  private patient(read: ReadBars): ReadBars {
    let rests = 0;
    return async (strike, type) => {
      for (;;) {
        try {
          return await read(strike, type);
        } catch (err) {
          if (!(err instanceof DhanUpstreamError) || err.kind !== 'rate-limit' || ++rests > RATE_LIMIT_RESTS) throw err;
          await this.sleep(RATE_LIMIT_REST_MS);
        }
      }
    };
  }

  private keep(key: string, chain: ClosingChain | null, until: number): void {
    this.kept.delete(key);
    this.kept.set(key, { chain, until });
    while (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!);
  }
}
