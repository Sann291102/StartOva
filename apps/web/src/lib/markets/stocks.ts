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
  changePct: number | null;
  /** How `changePct` was worked out; null when it is. */
  basis: 'value' | 'plain' | null;
}

/**
 * How a sector moved: the change of each stock, weighed by its market value
 * (Σ value × change ÷ Σ value), so a large company counts for more. The values
 * are Dhan's full market values, read weekly, not NSE's free-float weights, so a
 * sector here is close to an NSE sector index and not equal to it. When the
 * value of any counted stock is missing, a weighed figure would silently leave
 * that stock out, so the whole sector falls back to the plain average, and
 * `basis` says so.
 *
 * Best first. A stock without a sector is left out. One without a move that
 * `counts` (no price, or a price of an earlier session) counts as a stock and
 * nothing else.
 */
export function sectorMoves(
  stocks: readonly DhanLiveQuote[],
  sectorOf: Readonly<Record<string, string>>,
  capOf: Readonly<Record<string, number>> = {},
  counts: (q: DhanLiveQuote) => boolean = (q) => known(q.changePct),
): SectorMove[] {
  const groups = new Map<string, DhanLiveQuote[]>();
  for (const q of stocks) {
    const sector = sectorOf[q.symbol];
    if (sector) groups.set(sector, [...(groups.get(sector) ?? []), q]);
  }
  return Array.from(groups, ([sector, list]) => {
    const counted = list.filter((q) => known(q.changePct) && counts(q));
    const moves = counted.map((q) => q.changePct!);
    const caps = counted.map((q) => capOf[q.symbol]);
    const weighed = caps.length > 0 && caps.every((c) => known(c) && c > 0);
    const weights = moves.map((_, i) => (weighed ? caps[i]! : 1));
    const total = weights.reduce((a, w) => a + w, 0);
    return {
      sector,
      stocks: list.length,
      up: moves.filter((m) => m > 0).length,
      unchanged: moves.filter((m) => m === 0).length,
      down: moves.filter((m) => m < 0).length,
      changePct: moves.length ? moves.reduce((a, m, i) => a + m * weights[i]!, 0) / total : null,
      basis: moves.length === 0 ? null : weighed ? ('value' as const) : ('plain' as const),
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
