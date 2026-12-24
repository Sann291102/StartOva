import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';

/**
 * Figures the Markets screens work out from the feed. Pure. What the feed does
 * not know stays null and is never counted as zero.
 */
export const known = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);

/** The feed carries some stocks under two names. Each instrument once. */
export function eachOnce(stocks: readonly DhanLiveQuote[] | null | undefined): DhanLiveQuote[] {
  const seen = new Set<string>();
  return (stocks ?? []).filter((q) => {
    const id = q.instrumentId || q.symbol;
    return seen.has(id) ? false : !!seen.add(id);
  });
}

/** Shares traded today times the last price, in crore rupees. */
export function valueCr(q: Pick<DhanLiveQuote, 'ltp' | 'volume'>): number | null {
  return known(q.ltp) && known(q.volume) ? (q.ltp * q.volume) / 1e7 : null;
}

export interface SectorMove {
  sector: string;
  stocks: number;
  up: number;
  unchanged: number;
  down: number;
  /** The plain average of its stocks with a known move. */
  changePct: number | null;
}

/** Best first. A stock without a sector is left out; without a known move it counts as a stock and nothing else. */
export function sectorMoves(stocks: readonly DhanLiveQuote[], sectorOf: Readonly<Record<string, string>>): SectorMove[] {
  const groups = new Map<string, DhanLiveQuote[]>();
  for (const q of stocks) {
    const sector = sectorOf[q.symbol];
    if (sector) groups.set(sector, [...(groups.get(sector) ?? []), q]);
  }
  return Array.from(groups, ([sector, list]) => {
    const moves = list.map((q) => q.changePct).filter(known);
    return {
      sector,
      stocks: list.length,
      up: moves.filter((m) => m > 0).length,
      unchanged: moves.filter((m) => m === 0).length,
      down: moves.filter((m) => m < 0).length,
      changePct: moves.length ? moves.reduce((a, m) => a + m, 0) / moves.length : null,
    };
  }).sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity) || a.sector.localeCompare(b.sector));
}

/** Ends of a company name that a headline leaves out. */
const ENDS = /\s+(?:ltd|limited|ind|industries|corporation|corp|company|co|india|\(india\))\.?$/i;
/** Names that are also ordinary words or other institutions in a headline. */
const TOO_COMMON = new Set(['Indian Bank', 'Union Bank', 'Page', 'Oil India', 'Central Bank']);
const NOT_LISTED = /(?:Reserve|Central|Export-Import|EXIM) Bank of India/g;

/**
 * Says which stocks a headline names. Only a whole name with its capitals, or a
 * symbol of five letters or more in capitals, counts, and a name inside a longer
 * one does not: "State Bank of India" is not Bank of India. A wrong stock beside a
 * headline is worse than none. The first one named comes first.
 */
export function namesIn(stocks: ReadonlyArray<Pick<DhanLiveQuote, 'symbol' | 'displayName'>>): (headline: string) => string[] {
  const words = new Map<string, string>();
  for (const { symbol, displayName } of stocks) {
    const full = displayName.trim();
    const short = full.replace(ENDS, '');
    // "Bank of India" without its end is "Bank of", which is every central bank.
    for (const n of [full, /\b(?:of|and|&)$/i.test(short) ? full : short]) if (n.length >= 5 && /^[A-Z0-9]/.test(n) && !TOO_COMMON.has(n) && !words.has(n)) words.set(n, symbol);
    if (symbol.length >= 5 && !words.has(symbol)) words.set(symbol, symbol);
  }
  if (words.size === 0) return () => [];
  // The longest first: at one place of the headline the longest name wins.
  const any = Array.from(words.keys()).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const find = new RegExp(`(^|[^\\p{L}\\p{N}])(${any})(?![\\p{L}\\p{N}])`, 'gu');
  const known = new Map<string, string[]>();
  return (headline) => {
    const before = known.get(headline);
    if (before) return before;
    const found = new Set<string>();
    headline.replace(NOT_LISTED, ' ').replace(find, (all, _start, name: string) => { found.add(words.get(name)!); return all; });
    const answer = Array.from(found);
    known.set(headline, answer);
    return answer;
  };
}

/** Names of the instruments that stand on a list, also when the feed knows one by two names. */
export function onList(stocks: readonly DhanLiveQuote[] | null | undefined, symbols: ReadonlySet<string>): Set<string> {
  return new Set((stocks ?? []).filter((q) => symbols.has(q.symbol)).map((q) => q.instrumentId || q.symbol));
}
