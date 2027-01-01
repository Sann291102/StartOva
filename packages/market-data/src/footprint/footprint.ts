/**
 * Footprint: how much was sold and bought at each price inside a candle.
 *
 * Pure: no clock, no network, no vendor. A source (Dhan today, a licensed vendor
 * later) turns its packets into `FootprintTick`s; everything after that is here.
 *
 * The side is an ESTIMATE. No Indian retail feed reports which side started a
 * trade, so each step of the day volume is given to one side from its price and
 * the quote that stood just before it (the "tick rule" between bid and ask).
 */

export const FOOTPRINT_EXCHANGES = ['NSE', 'BSE'] as const;
export type FootprintExchange = (typeof FOOTPRINT_EXCHANGES)[number];
/** All exchange segments supported by the footprint pipeline (cash + F&O). */
export const FOOTPRINT_SEGMENTS = ['NSE', 'BSE', 'NSE_FNO', 'BSE_FNO'] as const;
export type FootprintSegment = (typeof FOOTPRINT_SEGMENTS)[number];
export type FootprintInstrumentType = 'EQUITY' | 'INDEX_FUT' | 'STOCK_FUT' | 'OPTIDX' | 'OPTSTK';
export type FootprintOptionSide = 'CE' | 'PE';
/** Aggressor-side provenance. Dhan retail feed is always ESTIMATED_TICK_RULE. */
export type FootprintSideMethod = 'ESTIMATED_TICK_RULE' | 'EXCHANGE_REPORTED';
export type FootprintDataKind = 'REALTIME_RECORDED' | 'HISTORICAL_BACKFILL' | 'UNKNOWN';
/** Live coverage state for every discovered instrument. Never blank or silent. */
export type FootprintCoverageState =
  | 'RECORDING'
  | 'SUBSCRIBED_NO_TICKS'
  | 'UNSUBSCRIBED_BUDGET'
  | 'UNAVAILABLE_PROVIDER'
  | 'MARKET_CLOSED'
  | 'HIST_ONLY'
  /** On the provider's list and not asked for: outside the plan, or a share that is neither on the stage nor on the list. */
  | 'NOT_COLLECTED';
export const FOOTPRINT_TIMEFRAMES = [1, 5, 15, 60] as const;
export type FootprintTimeframe = (typeof FOOTPRINT_TIMEFRAMES)[number];

/** One packet of a source, for one stock or F&O contract on one exchange segment. */
export interface FootprintTick {
  /** `NSE:RELIANCE` or `NSE_FNO:NIFTY-Dec2026-24000-CE`. Segment is part of the key, so exchanges never mix. */
  key: string;
  price: number;
  /** Shares or contracts traded since the start of the day, as the exchange counts them. */
  dayVolume: number;
  /** Best bid and ask in this packet. Absent when that side of the book is empty. */
  bid?: number;
  ask?: number;
  /** Open interest reported in this packet (F&O only). */
  openInterest?: number;
  /** When the last trade happened, epoch ms. */
  tradedAt: number;
}

export interface FootprintTrade {
  key: string;
  /** Start of its minute, epoch ms. */
  time: number;
  price: number;
  sellVolume: number;
  buyVolume: number;
  /** Latest open interest on this trade packet (F&O only). */
  openInterest?: number;
  /** Change in open interest since the previous packet (F&O only). */
  oiDelta?: number;
  /** The quote that stood right after it. */
  bid?: number;
  ask?: number;
}

export interface FootprintLevel {
  price: number;
  sellVolume: number;
  buyVolume: number;
}

export interface FootprintBar {
  /** Start of the candle, epoch ms. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** From the lowest price to the highest; a price without volume is absent. */
  levels: FootprintLevel[];
  /** Provenance of buy/sell side split. Defaults to ESTIMATED_TICK_RULE when absent. */
  sideMethod?: FootprintSideMethod;
  /** Whether bar came from live recording or historical backfill. */
  dataKind?: FootprintDataKind;
  /** Latest open interest in this candle (F&O only). */
  openInterest?: number;
  /** Net change in open interest across this candle (F&O only). */
  oiDelta?: number;
  /** Count of trade-volume updates folded into this candle. */
  tradeCount?: number;
  /** The last quote of this candle. */
  bid?: number;
  ask?: number;
  /**
   * What the exchange counted while nothing was heard, up to the first trade of this
   * candle: the line was down, or the recording began. 0 is a candle without a hole;
   * absent is not known. This volume has no price, so it is in no row.
   */
  missedVolume?: number;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const IST = 330 * MINUTE;
const OPEN = (9 * 60 + 15) * MINUTE;
const CLOSE = (15 * 60 + 30) * MINUTE;

/** IST calendar day, as a number that grows by one a day. */
const istDay = (ms: number) => Math.floor((ms + IST) / DAY);

/** 09:15 IST of the day `ms` falls in. */
export const sessionStart = (ms: number) => istDay(ms) * DAY - IST + OPEN;

/** From 09:15:00 up to, not including, 15:30:00 IST. */
export function inSession(ms: number): boolean {
  const at = (ms + IST) % DAY;
  return at >= OPEN && at < CLOSE;
}

interface Last {
  tick: FootprintTick;
  /** The last price change: 1 up, -1 down, 0 none seen yet. */
  direction: 1 | -1 | 0;
}

/** Turns packets into trades with a side. Holds the previous packet of every stock. */
export class FootprintSplitter {
  private readonly last = new Map<string, Last>();
  private readonly gone = new Map<string, FootprintTick>();

  /** After a reconnect: what traded meanwhile has no known price, so it is left out. */
  reset(): void {
    for (const [key, { tick }] of this.last) this.gone.set(key, tick);
    this.last.clear();
  }

  /** Nothing is asked for this stock any more: when it comes back it begins anew. */
  forget(key: string): void {
    const was = this.last.get(key);
    if (was) this.gone.set(key, was.tick);
    this.last.delete(key);
  }

  /**
   * To be asked before `push`: what the exchange counted since the last packet that was
   * heard, when this one is the first after a break. `known` is the count at that packet;
   * without one of the same day it is null, and `counted` is everything of the day.
   */
  breakBefore(tick: FootprintTick): { counted: number; known: number | null } | null {
    const sameDay = (was: FootprintTick | undefined) => !!was && istDay(was.tradedAt) === istDay(tick.tradedAt);
    const held = this.last.get(tick.key)?.tick;
    if (!inSession(tick.tradedAt) || sameDay(held)) return null;
    const was = this.gone.get(tick.key);
    this.gone.delete(tick.key);
    return { counted: tick.dayVolume, known: !held && sameDay(was) ? was!.dayVolume : null };
  }

  push(tick: FootprintTick): FootprintTrade | null {
    const before = this.last.get(tick.key);
    const was = before?.tick;
    const direction = !was || tick.price === was.price ? (before?.direction ?? 0) : tick.price > was.price ? 1 : -1;
    this.last.set(tick.key, { tick, direction });

    if (!was || !inSession(tick.tradedAt) || istDay(was.tradedAt) !== istDay(tick.tradedAt)) return null;
    // Until a packet has shown the auction's volume, the step may hold all of it.
    if (!inSession(was.tradedAt) && was.dayVolume <= 0) return null;
    const volume = tick.dayVolume - was.dayVolume;
    // Zero: only the quote moved. Below zero: the count began again, so this is a new start.
    if (volume <= 0) return null;

    const buy = isBuy(tick.price, was, direction);
    const hasOi = tick.openInterest !== undefined;
    const oiDelta = hasOi && was.openInterest !== undefined ? tick.openInterest! - was.openInterest : undefined;
    return {
      key: tick.key,
      time: Math.floor(tick.tradedAt / MINUTE) * MINUTE,
      price: tick.price,
      sellVolume: buy ? 0 : volume,
      buyVolume: buy ? volume : 0,
      ...(hasOi ? { openInterest: tick.openInterest } : {}),
      ...(oiDelta !== undefined ? { oiDelta } : {}),
      ...(tick.bid !== undefined ? { bid: tick.bid } : {}),
      ...(tick.ask !== undefined ? { ask: tick.ask } : {}),
    };
  }
}

function isBuy(price: number, was: FootprintTick, direction: 1 | -1 | 0): boolean {
  if (was.ask !== undefined && price >= was.ask) return true;
  if (was.bid !== undefined && price <= was.bid) return false;
  if (direction !== 0) return direction > 0;
  // No price change seen yet: the nearer side of the quote, or a buy when there is no quote.
  if (was.bid === undefined || was.ask === undefined) return true;
  return price >= (was.bid + was.ask) / 2;
}

/** A new candle with the trade added; the given one is not changed. */
export function addTrade(bar: FootprintBar | null, trade: FootprintTrade): FootprintBar {
  const { price, sellVolume, buyVolume, openInterest, oiDelta, bid, ask } = trade;
  const next: FootprintBar = {
    time: bar?.time ?? trade.time,
    open: price,
    high: price,
    low: price,
    close: price,
    levels: [{ price, sellVolume, buyVolume }],
    ...(openInterest !== undefined ? { openInterest } : {}),
    ...(oiDelta !== undefined ? { oiDelta } : {}),
    ...(bid !== undefined ? { bid } : {}),
    ...(ask !== undefined ? { ask } : {}),
    ...(bar?.tradeCount !== undefined ? { tradeCount: 1 } : {}),
  };
  return mergeBars(bar, next);
}

/** Derived totals for one bar: volume-at-price sum and estimated delta. */
export function summarizeBar(bar: FootprintBar): { totalVolume: number; delta: number } {
  let totalVolume = 0;
  let delta = 0;
  for (const l of bar.levels) {
    totalVolume += l.sellVolume + l.buyVolume;
    delta += l.buyVolume - l.sellVolume;
  }
  return { totalVolume, delta };
}

/** Two parts of one candle, the earlier one first. */
export function mergeBars(first: FootprintBar | null, next: FootprintBar): FootprintBar {
  if (!first) return next;
  const rows = new Map<number, FootprintLevel>();
  for (const l of [...first.levels, ...next.levels]) {
    const row = rows.get(l.price);
    rows.set(l.price, row ? { price: l.price, sellVolume: row.sellVolume + l.sellVolume, buyVolume: row.buyVolume + l.buyVolume } : l);
  }
  const hasOi = next.openInterest !== undefined || first.openInterest !== undefined;
  const hasOiDelta = next.oiDelta !== undefined || first.oiDelta !== undefined;
  const hasCount = next.tradeCount !== undefined || first.tradeCount !== undefined;
  const hasMissed = next.missedVolume !== undefined || first.missedVolume !== undefined;
  const bid = next.bid ?? first.bid, ask = next.ask ?? first.ask;
  const sideMethod = first.sideMethod ?? next.sideMethod;
  const dataKind = first.dataKind ?? next.dataKind;
  return {
    time: first.time,
    open: first.open,
    high: Math.max(first.high, next.high),
    low: Math.min(first.low, next.low),
    close: next.close,
    levels: [...rows.values()].sort((a, b) => a.price - b.price),
    ...(sideMethod ? { sideMethod } : {}),
    ...(dataKind ? { dataKind } : {}),
    ...(hasOi ? { openInterest: next.openInterest ?? first.openInterest } : {}),
    ...(hasOiDelta ? { oiDelta: (first.oiDelta ?? 0) + (next.oiDelta ?? 0) } : {}),
    ...(hasCount ? { tradeCount: (first.tradeCount ?? 0) + (next.tradeCount ?? 0) } : {}),
    ...(bid !== undefined ? { bid } : {}),
    ...(ask !== undefined ? { ask } : {}),
    ...(hasMissed ? { missedVolume: (first.missedVolume ?? 0) + (next.missedVolume ?? 0) } : {}),
  };
}

/** The start of the candle a minute belongs to, counted from 09:15 IST. */
export function candleStart(ms: number, minutes: FootprintTimeframe): number {
  const start = sessionStart(ms);
  return start + Math.floor((ms - start) / (minutes * MINUTE)) * minutes * MINUTE;
}

/** Longer candles from the saved minutes, which must be in time order. */
export function mergeTimeframe(minutes: readonly FootprintBar[], timeframe: FootprintTimeframe): FootprintBar[] {
  const out: FootprintBar[] = [];
  for (const m of minutes) {
    const time = candleStart(m.time, timeframe);
    const open = out[out.length - 1];
    if (open?.time === time) out[out.length - 1] = mergeBars(open, m);
    else out.push({ ...m, time });
  }
  return out;
}
