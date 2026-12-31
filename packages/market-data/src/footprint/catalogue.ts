import type { FootprintInstrumentType, FootprintOptionSide } from './footprint';
import type { FootprintInstrument } from './recorder';

/**
 * Everything a footprint can be made of: shares, futures and options, whether they
 * are collected at the moment or not. It finds a contract from what a chart knows
 * of it, and from the words a person types. Pure: a source fills it once.
 */

export type FootprintKind = 'SHARE' | 'FUTURE' | 'OPTION';
export const kindOfFootprint = (type: FootprintInstrumentType | undefined): FootprintKind =>
  type === 'INDEX_FUT' || type === 'STOCK_FUT' ? 'FUTURE' : type === 'OPTIDX' || type === 'OPTSTK' ? 'OPTION' : 'SHARE';

/** What a chart says about the instrument on it. Never an id of the provider. */
export interface FootprintAsk {
  /** The whole key, where it is known already. */
  key?: string;
  /** The share or the underlying, as the app names it. */
  symbol?: string;
  /** ISO day, strike and side together name an option. */
  expiry?: string;
  strike?: number;
  side?: FootprintOptionSide;
}

export type FootprintFound<T> =
  | {
      ok: true;
      item: T;
      /** The chart showed an index, which has no trades: this is its nearest future. */
      insteadOfIndex: boolean;
      /** The nearest future of the same underlying, when it is another instrument. */
      future: T | null;
    }
  | { ok: false; reason: 'unknown' | 'no-contract' | 'expired' };

export interface FootprintSearch {
  words?: string;
  kind?: FootprintKind;
  underlying?: string;
  expiry?: string;
  strike?: number;
  side?: FootprintOptionSide;
  /** ISO day: contracts that ended before it are not found. */
  day: string;
  limit?: number;
}

export interface FootprintSearchAnswer<T> {
  matched: number;
  items: T[];
  /** What can be chosen next, for options only. */
  underlyings: string[];
  expiries: string[];
  strikes: number[];
}

const MONTHS = 'JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC';
const MONTH_NAMES = MONTHS.split('|');
const DAY_MONTH = new RegExp(`^(\\d{1,2})(${MONTHS})(\\d{4})?$`);
const STRIKE_SIDE = /^(\d+(?:\.\d+)?)(CE|PE)$/;
const MOST = 200;

/** The words of a search as a person types them: "BANKNIFTY 25 Jan 62,300" is four words. */
export function footprintWords(text: string): string[] {
  return text
    .toUpperCase()
    // A comma inside a number belongs to the number, any other one parts two words.
    .replace(/(\d),(?=\d)/g, '$1')
    .split(/[\s,·|/]+/)
    .filter(Boolean)
    .flatMap((w) => {
      const day = DAY_MONTH.exec(w);
      if (day) return [day[1]!, day[2]!, ...(day[3] ? [day[3]] : [])];
      const strike = STRIKE_SIDE.exec(w);
      return strike ? [strike[1]!, strike[2]!] : [w];
    })
    .slice(0, 8);
}

/** The words a contract answers to, each between two spaces: a search reads a hundred thousand of them. */
function namesOf(i: FootprintInstrument): string {
  const out = [i.symbol, ...i.name.toUpperCase().split(/\s+/)];
  if (i.underlying) out.push(i.underlying);
  if (i.expiry) {
    const [year, month, day] = i.expiry.split('-') as [string, string, string];
    out.push(String(Number(day)), day, MONTH_NAMES[Number(month) - 1] ?? '', year);
  }
  if (i.strike !== undefined) out.push(String(i.strike));
  if (i.optionType) out.push(i.optionType, i.optionType === 'CE' ? 'CALL' : 'PUT');
  if (kindOfFootprint(i.instrumentType) === 'FUTURE') out.push('FUT', 'FUTURE');
  return ` ${out.join(' ')} `;
}

/** How many words are met exactly; -1 when one of them fits nowhere. */
function fit(words: readonly string[], names: string): number {
  let exact = 0;
  for (const w of words) {
    if (names.includes(` ${w} `)) exact += 1;
    else if (!names.includes(` ${w}`)) return -1;
  }
  return exact;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
type Pair<T> = Partial<Record<FootprintOptionSide, T>>;

export class FootprintCatalogue<T extends FootprintInstrument = FootprintInstrument> {
  private readonly byKey = new Map<string, T>();
  /** In the order they are listed, so that a search sorts nothing. */
  private readonly listed: Array<{ item: T; names: string }> = [];
  /** The same list for each underlying: a search that names one reads thousands and not a hundred thousand. */
  private readonly contracts = new Map<string, Array<{ item: T; names: string }>>();
  private readonly futures = new Map<string, T[]>();
  private readonly options = new Map<string, Map<string, Map<number, Pair<T>>>>();

  constructor(items: Iterable<T>) {
    for (const i of items) {
      if (this.byKey.has(i.key)) continue;
      this.byKey.set(i.key, i);
      if (!i.underlying || !i.expiry) continue;
      if (kindOfFootprint(i.instrumentType) === 'FUTURE') {
        const list = this.futures.get(i.underlying) ?? [];
        list.push(i);
        this.futures.set(i.underlying, list);
      } else if (i.strike !== undefined && i.optionType) {
        const expiries = this.options.get(i.underlying) ?? new Map<string, Map<number, Pair<T>>>();
        this.options.set(i.underlying, expiries);
        const strikes = expiries.get(i.expiry) ?? new Map<number, Pair<T>>();
        expiries.set(i.expiry, strikes);
        const pair = strikes.get(i.strike) ?? {};
        pair[i.optionType] = i;
        strikes.set(i.strike, pair);
      }
    }
    for (const list of this.futures.values()) list.sort((a, b) => compare(a.expiry!, b.expiry!));
    for (const item of this.byKey.values()) this.listed.push({ item, names: namesOf(item) });
    this.listed.sort(({ item: a }, { item: b }) => compare(a.expiry ?? '', b.expiry ?? '') || compare(a.underlying ?? a.symbol, b.underlying ?? b.symbol) || (a.strike ?? 0) - (b.strike ?? 0) || compare(a.key, b.key));
    for (const entry of this.listed) {
      const { underlying } = entry.item;
      if (!underlying) continue;
      const own = this.contracts.get(underlying);
      if (own) own.push(entry); else this.contracts.set(underlying, [entry]);
    }
  }

  get size(): number {
    return this.byKey.size;
  }

  get(key: string): T | undefined {
    return this.byKey.get(key);
  }

  /** Futures of an underlying that still trade on `day`, the nearest first. */
  futuresOf(underlying: string, day: string): T[] {
    return (this.futures.get(underlying) ?? []).filter((f) => f.expiry! >= day);
  }

  /** Underlyings with futures of one type, in alphabetical order. */
  futureUnderlyings(type: 'INDEX_FUT' | 'STOCK_FUT'): string[] {
    return [...this.futures].filter(([, list]) => list[0]?.instrumentType === type).map(([u]) => u).sort();
  }

  optionUnderlyings(): string[] {
    return [...this.options.keys()].sort();
  }

  expiriesOf(underlying: string, day: string): string[] {
    return [...(this.options.get(underlying)?.keys() ?? [])].filter((e) => e >= day).sort();
  }

  strikesOf(underlying: string, expiry: string): number[] {
    return [...(this.options.get(underlying)?.get(expiry)?.keys() ?? [])].sort((a, b) => a - b);
  }

  option(underlying: string, expiry: string, strike: number, side: FootprintOptionSide): T | undefined {
    return this.options.get(underlying)?.get(expiry)?.get(strike)?.[side];
  }

  /** The instrument on a chart. An index leads to its nearest future, because only that one trades. */
  find(ask: FootprintAsk, day: string): FootprintFound<T> {
    const answer = (item: T | undefined, unknown: 'unknown' | 'no-contract', insteadOfIndex = false): FootprintFound<T> => {
      if (!item) return { ok: false, reason: unknown };
      if (item.expiry !== undefined && item.expiry < day) return { ok: false, reason: 'expired' };
      const nearest = this.futuresOf(item.underlying ?? item.symbol, day)[0] ?? null;
      return { ok: true, item, insteadOfIndex, future: nearest && nearest.key !== item.key ? nearest : null };
    };
    if (ask.key) return answer(this.byKey.get(ask.key), 'unknown');
    const symbol = (ask.symbol ?? '').trim().toUpperCase();
    if (ask.strike !== undefined || ask.side || ask.expiry) {
      return answer(ask.expiry && ask.strike !== undefined && ask.side ? this.option(symbol, ask.expiry, ask.strike, ask.side) : undefined, 'no-contract');
    }
    const share = this.byKey.get(`NSE:${symbol}`) ?? this.byKey.get(`BSE:${symbol}`);
    return share ? answer(share, 'unknown') : answer(this.futuresOf(symbol, day)[0], 'unknown', true);
  }

  /**
   * What fits the words best comes first, and among equals what is collected. Without a
   * word or a choice only that is listed. It runs beside the live prices, so it reads the
   * list once and sorts nothing.
   */
  search(ask: FootprintSearch, collected: (key: string) => boolean): FootprintSearchAnswer<T> {
    const words = footprintWords(ask.words ?? '');
    const named = ask.underlying ?? (ask.kind && ask.kind !== 'SHARE' ? words.find((w) => this.contracts.has(w)) : undefined);
    const own = named ? this.scan(ask, words, this.contracts.get(named) ?? [], collected) : null;
    const { matched, items } = own && (own.matched > 0 || ask.underlying) ? own : this.scan(ask, words, this.listed, collected);
    const options = ask.kind === 'OPTION';
    return {
      matched,
      items,
      underlyings: options ? this.optionUnderlyings() : [],
      expiries: options && ask.underlying ? this.expiriesOf(ask.underlying, ask.day) : [],
      strikes: options && ask.underlying && ask.expiry ? this.strikesOf(ask.underlying, ask.expiry) : [],
    };
  }

  private scan(ask: FootprintSearch, words: readonly string[], list: ReadonlyArray<{ item: T; names: string }>, collected: (key: string) => boolean): { matched: number; items: T[] } {
    const narrowed = words.length > 0 || !!ask.underlying || !!ask.expiry || ask.strike !== undefined;
    const limit = Math.min(MOST, Math.max(1, ask.limit ?? 50));
    const places: T[][] = Array.from({ length: (words.length + 1) * 2 }, () => []);
    let matched = 0;
    for (const { item, names } of list) {
      if (ask.kind && kindOfFootprint(item.instrumentType) !== ask.kind) continue;
      if (item.expiry && item.expiry < ask.day) continue;
      if (ask.underlying && item.underlying !== ask.underlying) continue;
      if (ask.expiry && item.expiry !== ask.expiry) continue;
      if (ask.strike !== undefined && item.strike !== ask.strike) continue;
      if (ask.side && item.optionType !== ask.side) continue;
      const exact = fit(words, names);
      if (exact < 0) continue;
      const has = collected(item.key);
      if (!narrowed && !has) continue;
      matched += 1;
      const place = places[(words.length - exact) * 2 + (has ? 0 : 1)]!;
      if (place.length < limit) place.push(item);
    }
    return { matched, items: places.flat().slice(0, limit) };
  }
}
