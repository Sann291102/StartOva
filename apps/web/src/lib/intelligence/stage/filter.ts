import type { StageSide, StageStock } from './model';

export interface StageFilter {
  query: string;
  side: StageSide | null;
  sector: string | null;
  /** Setup state words, or null for any. */
  setup: string | null;
}

export const NO_FILTER: StageFilter = { query: '', side: null, sector: null, setup: null };

/** "Watching (older scan)" and "Watching" are one state to someone filtering. */
export const setupOf = (s: StageStock): string | null => s.state?.replace(/ \(older scan\)$/, '') ?? null;

/** The stocks a filter keeps, or null when nothing is filtered. */
export function matchStocks(stocks: readonly StageStock[], f: StageFilter): Set<string> | null {
  const q = f.query.trim().toUpperCase();
  if (!q && !f.side && !f.sector && !f.setup) return null;
  return new Set(
    stocks
      .filter(
        (s) =>
          (!q || s.symbol.startsWith(q) || s.name.toUpperCase().includes(q)) &&
          (!f.side || (f.side === 'bull' ? s.pct > 0 : s.pct < 0)) &&
          (!f.sector || s.sector === f.sector) &&
          (!f.setup || setupOf(s) === f.setup),
      )
      .map((s) => s.symbol),
  );
}

export interface SectorMove {
  sector: string;
  count: number;
  /** Median percent move of its F&O stocks: this screen's own figure, not an index. */
  median: number;
}

/** Every known sector with its F&O stocks' median move, strongest first. */
export function sectorMoves(stocks: readonly StageStock[]): SectorMove[] {
  const by = new Map<string, number[]>();
  for (const s of stocks) if (s.sector) by.set(s.sector, [...(by.get(s.sector) ?? []), s.pct]);
  return Array.from(by, ([sector, moves]) => {
    moves.sort((a, b) => a - b);
    const mid = moves.length >> 1;
    return { sector, count: moves.length, median: moves.length % 2 ? moves[mid] : (moves[mid - 1] + moves[mid]) / 2 };
  }).sort((a, b) => b.median - a.median || (a.sector < b.sector ? -1 : 1));
}

/** Setup states present right now, with how many stocks are in each. */
export function setupCounts(stocks: readonly StageStock[]): { setup: string; count: number }[] {
  const by = new Map<string, number>();
  for (const s of stocks) {
    const k = setupOf(s);
    if (k) by.set(k, (by.get(k) ?? 0) + 1);
  }
  return Array.from(by, ([setup, count]) => ({ setup, count })).sort((a, b) => b.count - a.count || (a.setup < b.setup ? -1 : 1));
}

export type ListSort = 'move' | 'symbol' | 'sector' | 'setup' | 'checks' | 'price';

/** List order. Unknown values go last whichever way the column is sorted; ties break by symbol. */
export function sortStocks(stocks: readonly StageStock[], key: ListSort, descending: boolean): StageStock[] {
  const value = (s: StageStock): string | number | null =>
    key === 'move' ? s.pct : key === 'price' ? s.ltp : key === 'symbol' ? s.symbol : key === 'sector' ? s.sector : key === 'setup' ? setupOf(s) : s.checks ? s.checks.held / s.checks.of : null;
  return [...stocks].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    const tie = a.symbol < b.symbol ? -1 : 1;
    if (x === null || y === null) return x === y ? tie : x === null ? 1 : -1;
    if (x === y) return tie;
    return (x < y ? -1 : 1) * (descending ? -1 : 1);
  });
}
