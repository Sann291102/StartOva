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
      down: moves.filter((m) => m < 0).length,
      changePct: moves.length ? moves.reduce((a, m) => a + m, 0) / moves.length : null,
    };
  }).sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity) || a.sector.localeCompare(b.sector));
}

/** Ends of a company name that a headline leaves out. */
const ENDS = /\s+(?:ltd|limited|ind|industries|corporation|corp|company|co|india|\(india\))\.?$/i;
/** Company names that are also ordinary words or groups in a headline. */
const TOO_COMMON = new Set(['Indian Bank', 'Union Bank', 'Page', 'Oil India', 'Central Bank']);

/**
 * Stocks a headline names. Only a whole name with its capitals, or a symbol of
 * five letters or more in capitals, counts: a wrong stock beside a headline is
 * worse than none.
 */
export function stocksNamed(headline: string, stocks: ReadonlyArray<Pick<DhanLiveQuote, 'symbol' | 'displayName'>>): string[] {
  const has = (words: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(headline);
  return stocks
    .filter(({ symbol, displayName }) => {
      if (symbol.length >= 5 && has(symbol)) return true;
      const full = displayName.trim();
      const short = full.replace(ENDS, '');
      return [full, short].some((n) => n.length >= 5 && /^[A-Z0-9]/.test(n) && !TOO_COMMON.has(n) && has(n));
    })
    .map((s) => s.symbol);
}
