import { isTradingDay, istClockParts, istDateKey, istMidnightUtc } from '@startova/market-data';

/** The six bots, in the order of the screen. */
export const KINDS = ['trend', 'dip', 'steady', 'range', 'spread', 'straddle'] as const;
export type Kind = (typeof KINDS)[number];
export const INDEX_KINDS: readonly Kind[] = ['trend', 'dip', 'steady'];
/** An index cannot be bought, so the three index bots trade this fund, which follows NIFTY. */
export const FUND = 'NIFTYBEES';

export const LIMITS = { potPct: 10, openTrades: 3, lossPerDay: 5_000, lots: 1 } as const;

/** Its own switch. Not set: on while developing, off in production. */
export function quantBotsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const set = (env.QUANT_BOTS ?? '').trim().toLowerCase();
  return set ? set === 'on' : env.NODE_ENV !== 'production';
}

const DAY = 86_400_000;
const noon = (key: string) => new Date(istMidnightUtc(key).getTime() + DAY / 2);
const step = (key: string, days: number) => istDateKey(new Date(noon(key).getTime() + days * DAY));
const trades = (key: string) => isTradingDay(noon(key));

export function tradingDayBefore(key: string): string {
  let k = step(key, -1);
  while (!trades(k)) k = step(k, -1);
  return k;
}
/** Trading days after `key`, up to and with `last`. */
export function tradingDaysTo(key: string, last: string): number {
  let n = 0;
  for (let k = step(key, 1); k <= last; k = step(k, 1)) if (trades(k)) n += 1;
  return n;
}
/** NIFTY's weekly options end on Tuesday, or on the trading day before when Tuesday is a holiday. */
export function isWeeklyExpiry(key: string): boolean {
  if (!trades(key)) return false;
  for (let k = key, i = 0; i < 7; k = step(k, 1), i += 1) {
    if (noon(k).getUTCDay() === 2) return true;
    if (trades(step(k, 1))) return false;
  }
  return false;
}

/** The index bots act on finished days, so they trade the next morning. The option bots act at the time they were tested at. */
export function phaseOf(now: Date): 'index' | 'options' | null {
  if (!isTradingDay(now)) return null;
  const c = istClockParts(now), m = c.hour * 60 + c.minute;
  if (m >= 9 * 60 + 20 && m < 10 * 60 + 30) return 'index';
  // Before 15:15, when the paper account itself begins to close what ends today.
  if (m >= 15 * 60 + 5 && m < 15 * 60 + 15) return 'options';
  return null;
}

// ---------------------------------------------------------------- the book of a trade, from its orders

export interface Fill { symbol: string; side: 'BUY' | 'SELL'; quantity: number; price: number; charges: number }
export interface Book { open: Map<string, number>; cash: number }
/** Money in less money out, and what is still held. Shorts are below zero. */
export function bookOf(fills: readonly Fill[]): Book {
  const open = new Map<string, number>();
  let cash = 0;
  for (const f of fills) {
    const way = f.side === 'BUY' ? 1 : -1;
    open.set(f.symbol, (open.get(f.symbol) ?? 0) + way * f.quantity);
    cash -= way * f.quantity * f.price + f.charges;
  }
  for (const [s, q] of open) if (q === 0) open.delete(s);
  return { open, cash };
}
/** What it would bring if everything were closed at these prices. Null when one is missing. */
export function worthOf(book: Book, prices: ReadonlyMap<string, number>): number | null {
  let worth = book.cash;
  for (const [s, q] of book.open) {
    const p = prices.get(s);
    if (p === undefined) return null;
    worth += q * p;
  }
  return worth;
}
