import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { SECTORS, SECTOR_CONSTITUENTS } from '@/lib/reference/instruments';

/**
 * Pure summaries behind Home's breadth bar, sector ranking and freshness
 * line. Every figure is counted or averaged from prices the feed actually
 * sent; an instrument without a known move is left out of the count, never
 * counted as flat (audit P0, 2026-12-22: no invented market data).
 */

export interface Breadth {
  up: number;
  down: number;
  unchanged: number;
  /** Stocks with a known move: up + down + unchanged. */
  counted: number;
  /** Stocks the feed sent, including those with no known move. */
  total: number;
}

/** How many stocks rose, fell or did not move. Null when there is nothing to count. */
export function breadthOf(stocks: readonly DhanLiveQuote[] | null | undefined): Breadth | null {
  if (!stocks || stocks.length === 0) return null;
  let up = 0;
  let down = 0;
  let unchanged = 0;
  for (const q of stocks) {
    if (typeof q.changePct !== 'number' || !Number.isFinite(q.changePct)) continue;
    if (q.changePct > 0) up += 1;
    else if (q.changePct < 0) down += 1;
    else unchanged += 1;
  }
  const counted = up + down + unchanged;
  if (counted === 0) return null;
  return { up, down, unchanged, counted, total: stocks.length };
}

export interface SectorRow {
  key: string;
  name: string;
  changePct: number | null;
  href: string;
}

export interface SectorRanking {
  /** `index`: the NSE sectoral indices themselves. `constituents`: the average move of a few tracked stocks per sector. */
  basis: 'index' | 'constituents';
  /** Best first; sectors with no known move last. */
  rows: SectorRow[];
}

/** Title-case a feed name such as "NIFTY PSU Bank" -> "PSU Bank", dropping the index family prefix. */
function sectorLabel(displayName: string): string {
  const name = displayName.replace(/^nifty\s+/i, '').trim();
  if (!name) return displayName;
  if (/^[A-Z]{2,5}$/.test(name)) return name; // IT, FMCG
  return name
    .split(/\s+/)
    .map((w) => (/^[A-Z]{2,4}$/.test(w) ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
}

/** The Markets sector filter (`SECTORS` key) for each NSE sectoral index the bridge publishes. */
const SECTOR_KEY_BY_INDEX: Record<string, string> = {
  NIFTYIT: 'it',
  BANKNIFTY: 'bank',
  'NIFTY AUTO': 'auto',
  'NIFTY PHARMA': 'pharma',
  'NIFTY FMCG': 'fmcg',
  'NIFTY METAL': 'metal',
  'NIFTY REALTY': 'realty',
  'NIFTY PSU BANK': 'psu',
};

/** Where a sector row leads: that sector's stocks on Markets, or the indices list when StartOva tracks no stocks for it. */
function sectorIndexHref(symbol: string): string {
  const key = SECTOR_KEY_BY_INDEX[symbol.toUpperCase()];
  return key ? `/markets?sector=${key}` : '/markets?cat=indices';
}

function sortBestFirst(rows: SectorRow[]): SectorRow[] {
  return [...rows].sort((a, b) => {
    if (a.changePct === null && b.changePct === null) return a.name.localeCompare(b.name);
    if (a.changePct === null) return 1;
    if (b.changePct === null) return -1;
    return b.changePct - a.changePct;
  });
}

/**
 * Sectors, best to worst.
 *
 * Prefers the NSE sectoral indices the bridge publishes: they are the
 * exchange's own measure of a sector. A bridge build older than 2026-12-09
 * does not send them; then each sector is the average move of its tracked
 * constituents, and `basis` says so, so the page can label it honestly.
 * Without live stocks either, every sector is listed with no value.
 */
export function rankSectors(
  sectors: readonly DhanLiveQuote[] | null | undefined,
  stocks: readonly DhanLiveQuote[] | null | undefined,
): SectorRanking {
  if (sectors && sectors.length > 0) {
    return {
      basis: 'index',
      rows: sortBestFirst(
        sectors.map((q) => ({
          key: q.symbol,
          name: sectorLabel(q.displayName),
          changePct: typeof q.changePct === 'number' && Number.isFinite(q.changePct) ? q.changePct : null,
          href: sectorIndexHref(q.symbol),
        })),
      ),
    };
  }
  const bySymbol = new Map((stocks ?? []).map((q) => [q.symbol, q.changePct]));
  return {
    basis: 'constituents',
    rows: sortBestFirst(
      SECTORS.map((s) => {
        const moves = (SECTOR_CONSTITUENTS[s.key] ?? [])
          .map((c) => bySymbol.get(c.symbol))
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
        const changePct = moves.length === 0 ? null : Number((moves.reduce((a, v) => a + v, 0) / moves.length).toFixed(2));
        return { key: s.key, name: s.name, changePct, href: `/markets?sector=${s.key}` };
      }),
    ),
  };
}

/** The newest `updatedAt` among the quotes, or null when none carries one. */
export function latestUpdate(quotes: readonly DhanLiveQuote[] | null | undefined): Date | null {
  let best: number | null = null;
  for (const q of quotes ?? []) {
    if (!q.updatedAt) continue;
    const t = Date.parse(q.updatedAt);
    if (Number.isFinite(t) && (best === null || t > best)) best = t;
  }
  return best === null ? null : new Date(best);
}

/** "22 Dec, 18:21 IST": when the newest price on the page was observed. */
export function fmtAsOfIst(at: Date): string {
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(at);
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  }).format(at);
  return `${day}, ${time} IST`;
}

/** Stocks ranked for the movers list. Unknown moves (or volumes) are left out, never ranked as zero. */
export function rankMovers(
  stocks: readonly DhanLiveQuote[] | null | undefined,
  by: 'gainers' | 'losers' | 'active',
  limit = 5,
): DhanLiveQuote[] {
  const list = [...(stocks ?? [])];
  if (by === 'active') {
    return list
      .filter((q) => typeof q.volume === 'number' && q.volume > 0)
      .sort((a, b) => (b.volume as number) - (a.volume as number))
      .slice(0, limit);
  }
  return list
    .filter((q): q is DhanLiveQuote & { changePct: number } => typeof q.changePct === 'number' && Number.isFinite(q.changePct))
    .filter((q) => (by === 'gainers' ? q.changePct > 0 : q.changePct < 0))
    .sort((a, b) => (by === 'gainers' ? b.changePct - a.changePct : a.changePct - b.changePct))
    .slice(0, limit);
}
