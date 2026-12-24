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
export const FOOTPRINT_TIMEFRAMES = [1, 5, 15] as const;
export type FootprintTimeframe = (typeof FOOTPRINT_TIMEFRAMES)[number];

/** One packet of a source, for one stock on one exchange. */
export interface FootprintTick {
  /** `NSE:RELIANCE`. The exchange is part of it, so NSE and BSE never mix. */
  key: string;
  price: number;
  /** Shares traded since the start of the day, as the exchange counts them. */
  dayVolume: number;
  /** Best bid and ask in this packet. Absent when that side of the book is empty. */
  bid?: number;
  ask?: number;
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

  /** After a reconnect: what traded meanwhile has no known price, so it is left out. */
  reset(): void {
    this.last.clear();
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
    return {
      key: tick.key,
      time: Math.floor(tick.tradedAt / MINUTE) * MINUTE,
      price: tick.price,
      sellVolume: buy ? 0 : volume,
      buyVolume: buy ? volume : 0,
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
  const { price, sellVolume, buyVolume } = trade;
  return mergeBars(bar, { time: bar?.time ?? trade.time, open: price, high: price, low: price, close: price, levels: [{ price, sellVolume, buyVolume }] });
}

/** Two parts of one candle, the earlier one first. */
export function mergeBars(first: FootprintBar | null, next: FootprintBar): FootprintBar {
  if (!first) return next;
  const rows = new Map<number, FootprintLevel>();
  for (const l of [...first.levels, ...next.levels]) {
    const row = rows.get(l.price);
    rows.set(l.price, row ? { price: l.price, sellVolume: row.sellVolume + l.sellVolume, buyVolume: row.buyVolume + l.buyVolume } : l);
  }
  return {
    time: first.time,
    open: first.open,
    high: Math.max(first.high, next.high),
    low: Math.min(first.low, next.low),
    close: next.close,
    levels: [...rows.values()].sort((a, b) => a.price - b.price),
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
