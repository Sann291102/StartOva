import { FOOTPRINT_TIER, allocateFootprintBudget, selectAtmStrikes, shouldRecenterAtm, type FootprintBudgetSummary, type FootprintPriorityTier } from './budget';
import { kindOfFootprint, type FootprintCatalogue } from './catalogue';
import { inSession, sessionStart, type FootprintInstrumentType } from './footprint';
import type { FootprintInstrument } from './recorder';

/**
 * Which contracts are collected, worked out from the room on the connection: F&O
 * first, shares last. Pure: no clock, no network, no provider.
 */

/** The indices whose futures and options come before all others, in this order. */
export const MAJOR_FNO_INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'SENSEX', 'MIDCPNIFTY', 'BANKEX'] as const;

/** The 50 leading F&O stocks: their options come before those of other stocks, and they are the first list of shares. */
export const LEADING_FNO_STOCKS = [
  'HDFCBANK', 'ICICIBANK', 'RELIANCE', 'INFY', 'TCS', 'SBIN', 'AXISBANK', 'KOTAKBANK', 'LT', 'BHARTIARTL',
  'ITC', 'BAJFINANCE', 'HINDUNILVR', 'MARUTI', 'SUNPHARMA', 'M&M', 'NTPC', 'POWERGRID', 'ULTRACEMCO', 'ASIANPAINT',
  'HCLTECH', 'WIPRO', 'TECHM', 'TITAN', 'BAJAJFINSV', 'ADANIENT', 'ADANIPORTS', 'TATASTEEL', 'HINDALCO', 'JSWSTEEL',
  'ONGC', 'COALINDIA', 'BPCL', 'GRASIM', 'DRREDDY', 'CIPLA', 'DIVISLAB', 'APOLLOHOSP', 'EICHERMOT', 'HEROMOTOCO',
  'BAJAJ-AUTO', 'INDUSINDBK', 'SHRIRAMFIN', 'TRENT', 'BEL', 'HAL', 'SIEMENS', 'DLF', 'TATAPOWER', 'VEDL',
] as const;

/** What an operator can set. */
export interface FootprintSettings {
  /** Futures of the indices and of the F&O stocks. */
  futures: boolean;
  /** Calls and puts. */
  options: boolean;
  /** Ordinary shares: the stocks of the stage, and those of `shareList`. */
  shares: boolean;
  /** "RELIANCE" is the share on NSE, "BSE:RELIANCE" the one on BSE. */
  shareList: string[];
  /** Strikes on each side of the price, for every expiry of an index. */
  indexStrikes: number;
  indexExpiries: number;
  /** Strikes on each side of the price, nearest expiry of a stock. */
  stockStrikes: number;
}

export const FOOTPRINT_LIMITS = { indexStrikes: [1, 60], indexExpiries: [1, 6], stockStrikes: [0, 20], shareList: 500 } as const;
export const FIRST_FOOTPRINT_SETTINGS: FootprintSettings = { futures: true, options: true, shares: true, shareList: [...LEADING_FNO_STOCKS], indexStrikes: 10, indexExpiries: 3, stockStrikes: 3 };
/** Places kept for what people open or look at, so that a full ladder neither refuses the first of them nor loses a contract to them. */
export const REQUEST_PLACES = 150;

const SHARE = /^(?:BSE:)?[A-Z0-9&_-]{1,30}$/;
/** One name of the list, or null when it is none. */
export function shareName(raw: unknown): string | null {
  const name = typeof raw === 'string' ? raw.trim().toUpperCase().replace(/^NSE:/, '') : '';
  return SHARE.test(name) ? name : null;
}
export const shareKey = (name: string) => (name.includes(':') ? name : `NSE:${name}`);

/** Settings from a place that may hold anything: what is missing or wrong falls back. */
export function readFootprintSettings(raw: unknown, fallback: FootprintSettings = FIRST_FOOTPRINT_SETTINGS): FootprintSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof FootprintSettings, unknown>>;
  const yes = (v: unknown, first: boolean) => (typeof v === 'boolean' ? v : first);
  const number = (v: unknown, [low, high]: readonly [number, number], first: number) => (typeof v === 'number' && Number.isInteger(v) && v >= low && v <= high ? v : first);
  return {
    futures: yes(r.futures, fallback.futures),
    options: yes(r.options, fallback.options),
    shares: yes(r.shares, fallback.shares),
    shareList: Array.isArray(r.shareList) ? [...new Set(r.shareList.map(shareName).filter((n): n is string => n !== null))].slice(0, FOOTPRINT_LIMITS.shareList) : [...fallback.shareList],
    indexStrikes: number(r.indexStrikes, FOOTPRINT_LIMITS.indexStrikes, fallback.indexStrikes),
    indexExpiries: number(r.indexExpiries, FOOTPRINT_LIMITS.indexExpiries, fallback.indexExpiries),
    stockStrikes: number(r.stockStrikes, FOOTPRINT_LIMITS.stockStrikes, fallback.stockStrikes),
  };
}

/** Whether the switches allow this instrument at all. `stage`: see `FootprintPlanInput`. */
export function collects(s: FootprintSettings, i: Pick<FootprintInstrument, 'instrumentType' | 'key'>, stage: readonly string[] = []): boolean {
  const kind = kindOfFootprint(i.instrumentType);
  return kind === 'FUTURE' ? s.futures : kind === 'OPTION' ? s.options : s.shares && [s.shareList, stage].some((names) => names.some((n) => shareKey(n) === i.key));
}

export type Planned<T> = T & { instrumentType: FootprintInstrumentType; priorityTier: FootprintPriorityTier; rank: number };

export interface FootprintPlanInput<T extends FootprintInstrument> {
  catalogue: FootprintCatalogue<T>;
  settings: FootprintSettings;
  /** ISO day the plan is for. Contracts that ended before it are left out. */
  day: string;
  /** The price in the middle of the strikes, by underlying. Without one no strike is guessed. */
  centres: ReadonlyMap<string, number>;
  /**
   * The stocks of the Intelligence stage. They are collected with the shares whatever the list of the
   * operator says, and are kept apart from it: that list is saved, and this one follows the exchange.
   */
  stage?: readonly string[];
  /** What people opened, the newest first. */
  requested?: readonly string[];
  /** Collected already on this day, with the step it came in by. It stays unless an earlier step needs the place. */
  held?: ReadonlyMap<string, FootprintPriorityTier>;
  /** The connection: all places, those kept free, and those used by the prices of the app. */
  limit: number;
  headroom: number;
  external: number;
  /** Contracts that are there only because somebody looks at an option chain. They use the places kept for people. */
  viewed?: number;
  /** On the connection already for the prices of the app: its footprint takes no place. */
  free?: (item: T) => boolean;
}

export interface FootprintPlan<T> {
  collect: Planned<T>[];
  /** Wanted, and no place left. */
  noRoom: Array<{ item: Planned<T>; reason: string }>;
  /** Wanted, and not possible: no contract, no price, or not on the provider's list. */
  missing: Array<{ key: string; type: FootprintInstrumentType; reason: string }>;
  budget: FootprintBudgetSummary;
}

/** `first` in its own order, then the others. */
function inOrder(first: readonly string[], all: readonly string[]): string[] {
  const there = new Set(all), front = first.filter((u) => there.has(u)), taken = new Set(front);
  return [...front, ...all.filter((u) => !taken.has(u))];
}

export function planFootprints<T extends FootprintInstrument>(input: FootprintPlanInput<T>): FootprintPlan<T> {
  const { catalogue: c, settings: s, day, centres, held, stage = [] } = input;
  const wanted = new Map<string, Planned<T>>();
  const missing: FootprintPlan<T>['missing'] = [];
  /** The first step that wants a contract keeps it. Within a step, what is collected already comes first. */
  const want = (item: T | undefined, priorityTier: FootprintPriorityTier, rank: number) => {
    if (item && !wanted.has(item.key)) wanted.set(item.key, { ...item, instrumentType: item.instrumentType ?? 'EQUITY', priorityTier, rank: held?.has(item.key) ? rank - 1e6 : rank });
  };
  const alive = (item: T | undefined): item is T => !!item && (!item.expiry || item.expiry >= day) && collects(s, item, stage);
  const stocks = inOrder(LEADING_FNO_STOCKS, c.futureUnderlyings('STOCK_FUT'));

  if (s.futures) {
    inOrder(MAJOR_FNO_INDICES, c.futureUnderlyings('INDEX_FUT')).forEach((u, at) => c.futuresOf(u, day).slice(0, 2).forEach((f, n) => want(f, FOOTPRINT_TIER.INDEX_FUTURES, n * 1_000 + at)));
    stocks.forEach((u, at) => want(c.futuresOf(u, day)[0], FOOTPRINT_TIER.STOCK_FUTURES, at));
    for (const u of MAJOR_FNO_INDICES) if (c.futuresOf(u, day).length === 0) missing.push({ key: `${u} future`, type: 'INDEX_FUT', reason: `The provider lists no future of ${u}.` });
  }
  (input.requested ?? []).forEach((key, at) => {
    const item = c.get(key);
    if (alive(item)) want(item, FOOTPRINT_TIER.REQUESTED, at);
  });
  if (s.options) {
    // From the price outwards: when the room ends, the farthest strikes of all are the ones left out.
    const legs = (u: string, expiry: string, centre: number, radius: number, tier: FootprintPriorityTier, base: number, at: number) => {
      const strikes = selectAtmStrikes(c.strikesOf(u, expiry), centre, radius);
      const middle = strikes.indexOf(selectAtmStrikes(strikes, centre, 0)[0]!);
      strikes.forEach((k, i) => (['CE', 'PE'] as const).forEach((side) => want(c.option(u, expiry, k, side), tier, base + Math.abs(i - middle) * 1_000 + at)));
    };
    const noPrice = (u: string) => `There is no price of ${u} yet, so its strikes cannot be chosen.`;
    MAJOR_FNO_INDICES.forEach((u, at) => {
      const centre = centres.get(u), expiries = c.expiriesOf(u, day).slice(0, s.indexExpiries);
      if (expiries.length === 0) missing.push({ key: `${u} options`, type: 'OPTIDX', reason: `The provider lists no option of ${u}.` });
      else if (centre === undefined) missing.push({ key: `${u} options`, type: 'OPTIDX', reason: noPrice(u) });
      else expiries.forEach((e, n) => legs(u, e, centre, s.indexStrikes, n === 0 ? FOOTPRINT_TIER.INDEX_OPTIONS : FOOTPRINT_TIER.LATER_INDEX_OPTIONS, n * 100_000, at));
    });
    stocks.forEach((u, at) => {
      const centre = centres.get(u), expiry = c.expiriesOf(u, day)[0];
      if (!expiry) return;
      if (centre === undefined) missing.push({ key: `${u} options`, type: 'OPTSTK', reason: noPrice(u) });
      else legs(u, expiry, centre, s.stockStrikes, FOOTPRINT_TIER.STOCK_OPTIONS, 0, at);
    });
  }
  if (s.shares) {
    [...new Set([...s.shareList, ...stage])].forEach((name, at) => {
      const item = c.get(shareKey(name));
      if (item) want(item, FOOTPRINT_TIER.SHARES, at);
      else missing.push({ key: shareKey(name), type: 'EQUITY', reason: `${name} is not on the provider's list of shares.` });
    });
  }
  // Within a day nothing is dropped because the price moved on: a record with a hole in it explains nothing.
  for (const [key, tier] of held ?? []) {
    const item = c.get(key);
    if (alive(item)) want(item, tier, 0);
  }

  const all = [...wanted.values()], isFree = input.free ?? (() => false);
  const paid = all.filter((i) => !isFree(i));
  const requests = paid.filter((i) => i.priorityTier === FOOTPRINT_TIER.REQUESTED).length;
  const { subscribed, excluded, summary } = allocateFootprintBudget(paid as Array<Planned<T> & { exchange: never }>, {
    limit: input.limit,
    headroom: input.headroom,
    reservedExternal: input.external + Math.max(input.viewed ?? 0, REQUEST_PLACES - requests),
  });
  return { collect: [...subscribed, ...all.filter(isFree)], noRoom: excluded.map((e) => ({ item: e.item, reason: e.coverageReason })), missing, budget: summary };
}

/**
 * The middle of the strikes follows the price only when it has moved by a whole
 * strike, so a price that goes to and fro around one strike changes nothing.
 * True when one of them moved.
 */
export function moveCentres<T extends FootprintInstrument>(centres: Map<string, number>, prices: ReadonlyMap<string, number>, catalogue: FootprintCatalogue<T>, day: string): boolean {
  let moved = false;
  for (const [underlying, price] of prices) {
    if (!Number.isFinite(price) || price <= 0) continue;
    const near = selectAtmStrikes(catalogue.strikesOf(underlying, catalogue.expiriesOf(underlying, day)[0] ?? ''), price, 1);
    if (near.length < 2 || !shouldRecenterAtm(centres.get(underlying) ?? null, price, near[1]! - near[0]!)) continue;
    centres.set(underlying, price);
    moved = true;
  }
  return moved;
}

const IST = 330 * 60_000;
const DAY = 86_400_000;
const SESSION = 375 * 60_000;
const isoDay = (ms: number) => new Date(ms + IST).toISOString().slice(0, 10);

/** The day whose session runs or comes next, in India: after half past three it is tomorrow. */
export const footprintDay = (now: number) => isoDay(now >= sessionStart(now) && !inSession(now) ? now + DAY : now);

/** What a person opened is collected to the end of the session it was opened in, or of the next one. */
export function requestHoldsUntil(at: number, tradingDay: (d: Date) => boolean): number {
  let open = sessionStart(at);
  // A month is longer than any run of holidays; it only keeps a wrong calendar from looping.
  for (let i = 0; i < 31 && (open + SESSION <= at || !tradingDay(new Date(open))); i += 1) open += DAY;
  return open + SESSION;
}
