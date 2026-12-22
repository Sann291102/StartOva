/**
 * The zone agent's paper book: pure aggregation over its closed paper trades
 * (M4-B phase 4). Owner and admins only — it is served under `/admin` and
 * shows levels and per-stock paper results, which customers never see.
 *
 * Nothing here is a score. Win rates are counts divided by counts, shown with
 * the count beside them, and a sample below `CALIBRATION_MIN_TRADES` is
 * labelled as too small to judge. No row is ever filled in when its data is
 * missing: an unknown R multiple stays null, never 0.
 */

/** Closed trades needed before any per-check number may be treated as evidence. */
export const CALIBRATION_MIN_TRADES = 200;

/** Below this many trades a single row (one stock, one check result) is flagged as a small sample. */
export const ROW_MIN_TRADES = 30;

export type BookResult = 'WIN' | 'LOSS' | 'SCRATCH' | 'OPEN' | 'PENDING';

/** The nine record checks, in the evidence panel's order. */
export const BOOK_CHECKS: { key: string; label: string; gating: boolean }[] = [
  // Gated entries until 2026-12-22; evidence only since (see ZONE_GATING_CHECKS).
  { key: 'board_rank', label: 'Board rank', gating: false },
  { key: 'vwap_side', label: 'VWAP side', gating: false },
  { key: 'latest_bos', label: 'Latest break of structure', gating: true },
  { key: 'zone_unbroken', label: 'Unbroken zone on a closed candle', gating: true },
  { key: 'impulse_gap', label: 'Gap left by the move', gating: false },
  { key: 'recent_sweep', label: 'Sweep in the last hour', gating: false },
  { key: 'zone_fresh', label: 'Zone fresh', gating: true },
  { key: 'sector_agrees', label: 'Sector agrees', gating: false },
  { key: 'timeframes_agree', label: 'Higher timeframes agree', gating: false },
  { key: 'volume_participation', label: 'Volume participation', gating: false },
];

export interface ClosedTrade {
  symbol: string;
  side: 'long' | 'short';
  result: string;
  realizedPnl: number;
  charges: number;
  /** Realized P&L over the planned risk; null when the planned stop is unknown. */
  rMultiple: number | null;
  /** The record's checks as they stood at entry: key → 'pass' | 'fail' | 'not_assessed'. */
  checks: Record<string, string>;
}

export interface Tally {
  trades: number;
  wins: number;
  losses: number;
  scratches: number;
  netPnl: number;
  charges: number;
  /** wins / (wins + losses); null when there is no decided trade. */
  winRate: number | null;
  /** Mean R over the trades that have one; null when none do. */
  avgR: number | null;
  smallSample: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function tally(trades: ClosedTrade[]): Tally {
  let wins = 0;
  let losses = 0;
  let scratches = 0;
  let net = 0;
  let charges = 0;
  let rSum = 0;
  let rCount = 0;
  for (const t of trades) {
    if (t.result === 'WIN') wins += 1;
    else if (t.result === 'LOSS') losses += 1;
    else if (t.result === 'SCRATCH') scratches += 1;
    net += t.realizedPnl;
    charges += t.charges;
    if (t.rMultiple != null && Number.isFinite(t.rMultiple)) {
      rSum += t.rMultiple;
      rCount += 1;
    }
  }
  const decided = wins + losses;
  return {
    trades: trades.length,
    wins,
    losses,
    scratches,
    netPnl: round2(net),
    charges: round2(charges),
    winRate: decided === 0 ? null : Math.round((wins / decided) * 1000) / 10,
    avgR: rCount === 0 ? null : Math.round((rSum / rCount) * 100) / 100,
    smallSample: trades.length < ROW_MIN_TRADES,
  };
}

/** R multiple of a closed trade: realized P&L over the planned risk. */
export function rMultipleOf(realizedPnl: number, entryPrice: number, plannedStop: number | null, quantity: number): number | null {
  if (plannedStop == null || !Number.isFinite(plannedStop) || quantity <= 0) return null;
  const risk = Math.abs(entryPrice - plannedStop) * quantity;
  if (!(risk > 0)) return null;
  return Math.round((realizedPnl / risk) * 1000) / 1000;
}

/** Read the record checks stored on the intent's evidence JSON. Unknown shapes give an empty map. */
export function checksFromEvidence(evidence: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!evidence || typeof evidence !== 'object') return out;
  const list = (evidence as { recordChecks?: unknown }).recordChecks;
  if (!Array.isArray(list)) return out;
  for (const c of list) {
    if (c && typeof c === 'object' && typeof (c as { key?: unknown }).key === 'string' && typeof (c as { result?: unknown }).result === 'string') {
      out[(c as { key: string }).key] = (c as { result: string }).result;
    }
  }
  return out;
}

export interface StockRow extends Tally {
  symbol: string;
}

/** One row per stock, most trades first, then by symbol. */
export function perStock(trades: ClosedTrade[]): StockRow[] {
  const groups = new Map<string, ClosedTrade[]>();
  for (const t of trades) {
    const g = groups.get(t.symbol);
    if (g) g.push(t);
    else groups.set(t.symbol, [t]);
  }
  return [...groups.entries()]
    .map(([symbol, g]) => ({ symbol, ...tally(g) }))
    .sort((a, b) => b.trades - a.trades || a.symbol.localeCompare(b.symbol));
}

export interface CheckRow {
  key: string;
  label: string;
  /** True for the four checks that must pass before an entry (they read 100% pass by construction). */
  gating: boolean;
  pass: Tally;
  fail: Tally;
  notAssessed: Tally;
  /** Trades whose stored evidence has no entry for this check (older rule versions). */
  missing: number;
}

/**
 * Wins and losses split by what each record check said at entry.
 *
 * The three gating checks read "pass" on every trade, because a trade cannot
 * open without them; their rows are kept so the operator can see that, not
 * hidden. The others are recorded but never gate, so their pass/fail split
 * is the measurement this book exists for. Board rank gated until 2026-12-22,
 * so trades from before then all read "pass" on it.
 */
export function perCheck(trades: ClosedTrade[]): CheckRow[] {
  return BOOK_CHECKS.map(({ key, label, gating }) => {
    const pass: ClosedTrade[] = [];
    const fail: ClosedTrade[] = [];
    const notAssessed: ClosedTrade[] = [];
    let missing = 0;
    for (const t of trades) {
      const r = t.checks[key];
      if (r === 'pass') pass.push(t);
      else if (r === 'fail') fail.push(t);
      else if (r === 'not_assessed') notAssessed.push(t);
      else missing += 1;
    }
    return { key, label, gating, pass: tally(pass), fail: tally(fail), notAssessed: tally(notAssessed), missing };
  });
}

export interface BookSummary {
  all: Tally;
  long: Tally;
  short: Tally;
  /** False until `CALIBRATION_MIN_TRADES` closed trades exist; the console says so beside every split. */
  enoughToJudge: boolean;
  minTrades: number;
}

export function summarize(trades: ClosedTrade[]): BookSummary {
  return {
    all: tally(trades),
    long: tally(trades.filter((t) => t.side === 'long')),
    short: tally(trades.filter((t) => t.side === 'short')),
    enoughToJudge: trades.length >= CALIBRATION_MIN_TRADES,
    minTrades: CALIBRATION_MIN_TRADES,
  };
}
