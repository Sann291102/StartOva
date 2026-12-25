/**
 * StartOva Intelligence, milestone 2: market breadth, sector strength and the
 * ranking behind the Bullish Strength and Bearish Strength boards.
 *
 * Pure functions over ONE snapshot of the live-feed bridge's `/quotes`
 * (services/market-data/scripts/live-feed-server.ts). Every figure in the
 * output is computed here from the raw fields of that one snapshot, and each
 * board row carries the inputs it was computed from, so a number on screen can
 * be traced back to the prices that produced it.
 *
 * What this deliberately does NOT do (ADR-002 and CLAUDE.md product rules):
 * - It never says what to trade. Rows describe evidence (where price sits
 *   against its previous close, its open, its day range and NIFTY 50). There
 *   is no entry, stop, target or quantity anywhere in this module.
 * - It never fills a gap. A stock with a missing price, previous close or day
 *   range is excluded and counted under its reason, never estimated.
 * - No confidence percentage. The composite score is a mean of published
 *   percentile ranks inside today's universe, not a probability.
 *
 * Not available from this snapshot, and reported as such in `unavailable`:
 * relative volume (no per-stock volume baseline), VWAP (no intraday candles
 * for the stock universe), a stock's sector (no classification source), and
 * structure states such as "waiting for retest" (the structure engine, M3).
 */

/** Bump when a rule below changes, so a stored or screenshotted figure can be matched to its rules. */
export const MARKET_RULES_VERSION = 'market-intel-v1';

/** Rows per board. Fixed, so the endpoint has no size parameter to abuse. */
export const BOARD_SIZE = 25;

/** A move inside this many percent of the day's range from an extreme counts as "near" it. */
export const NEAR_EXTREME = 0.1;
/** Upper / lower third of the day range. */
export const RANGE_THIRD = 2 / 3;
/** Share of advancers (of advancers + decliners) that makes a broad advance; mirrored for a decline. */
export const BROAD_SHARE = 0.65;
/** The feed counts as stale when the market is open and no stock has ticked for this long. */
export const STALE_AFTER_MS = 120_000;

/** Benchmark for relative strength. */
export const BENCHMARK = 'NIFTY';
/** Headline indices shown under Index strength, in this order. India VIX is not a price index and is left out. */
export const STRENGTH_INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX'] as const;
/**
 * Bridge rows that are not part of the F&O universe: older dashboard names the
 * bridge keeps as aliases (ZOMATO is ETERNAL under its old name; TATAMOTORS is
 * TMCV, which is not F&O-eligible; ICICIPRULI is ICICILIFE). See LEGACY_STOCK_ALIASES in the bridge.
 */
export const LEGACY_ALIAS_SYMBOLS = new Set(['ZOMATO', 'TATAMOTORS', 'ICICIPRULI']);

/** Upper bound on rows read from any one bridge group, whatever the bridge sends. */
const MAX_GROUP_ROWS = 2_000;

// ------------------------------------------------------------------ input

/** The subset of a bridge quote this module reads. Fields are untrusted until `clean()` has run. */
export interface FeedQuote {
  instrumentId?: unknown;
  symbol?: unknown;
  displayName?: unknown;
  ltp?: unknown;
  previousClose?: unknown;
  open?: unknown;
  high?: unknown;
  low?: unknown;
  volume?: unknown;
  session?: unknown;
  updatedAt?: unknown;
}

export interface FeedSnapshot {
  marketOpen?: unknown;
  indices?: unknown;
  sectors?: unknown;
  stocks?: unknown;
}

/** One quote after validation. Prices are finite and positive or null; nothing is defaulted. */
export interface CleanQuote {
  instrumentId: string | null;
  symbol: string;
  name: string;
  ltp: number | null;
  previousClose: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  session: string | null;
  updatedAt: string | null;
}

const SESSION_RE = /^\d{4}-\d{2}-\d{2}$/;
const SYMBOL_RE = /^[A-Z0-9&\- ]{1,40}$/;

function price(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

function text(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null;
}

function isoOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function clean(q: FeedQuote): CleanQuote | null {
  const symbol = typeof q.symbol === 'string' ? q.symbol.trim().toUpperCase() : '';
  if (!SYMBOL_RE.test(symbol)) return null;
  const volume = typeof q.volume === 'number' && Number.isFinite(q.volume) && q.volume >= 0 ? q.volume : null;
  const session = typeof q.session === 'string' && SESSION_RE.test(q.session) ? q.session : null;
  return {
    instrumentId: text(q.instrumentId, 40),
    symbol,
    name: text(q.displayName, 80) ?? symbol,
    ltp: price(q.ltp),
    previousClose: price(q.previousClose),
    open: price(q.open),
    high: price(q.high),
    low: price(q.low),
    volume,
    session,
    updatedAt: isoOrNull(q.updatedAt),
  };
}

function group(v: unknown): CleanQuote[] {
  if (!Array.isArray(v)) return [];
  const out: CleanQuote[] = [];
  for (const row of v.slice(0, MAX_GROUP_ROWS)) {
    if (row && typeof row === 'object') {
      const c = clean(row as FeedQuote);
      if (c) out.push(c);
    }
  }
  return out;
}

// ------------------------------------------------------------------ helpers

export function round(n: number, dp = 2): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

/** Percent move from previous close, or null when either side is missing. */
export function pctChange(ltp: number | null, previousClose: number | null): number | null {
  if (ltp === null || previousClose === null) return null;
  return ((ltp - previousClose) / previousClose) * 100;
}

/** Where `ltp` sits in the day range, 0 = day low, 1 = day high; null when the range is missing or flat. */
export function rangePosition(ltp: number | null, high: number | null, low: number | null): number | null {
  if (ltp === null || high === null || low === null || high <= low) return null;
  return Math.min(1, Math.max(0, (ltp - low) / (high - low)));
}

/**
 * Mid-rank percentile of each value inside the list, 0–100.
 * (values below + half of the values equal) / n. Ties share one percentile, so
 * the order of the input never changes a result.
 */
export function percentiles(values: number[]): number[] {
  const n = values.length;
  if (n === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const firstIdx = (v: number) => {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const lastIdx = (v: number) => {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] <= v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return values.map((v) => {
    const below = firstIdx(v);
    const equal = lastIdx(v) - below;
    return ((below + equal / 2) / n) * 100;
  });
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ------------------------------------------------------------------ output

export type ExclusionReason = 'no_price' | 'no_previous_close' | 'incomplete_day_range' | 'older_session' | 'duplicate' | 'legacy_alias';

export interface EvidenceCheck {
  key: 'prev-close' | 'relative' | 'open' | 'range';
  label: string;
  /** null when the check cannot be made (for example, the benchmark has no quote). */
  met: boolean | null;
  value: string;
}

export type BullState = 'near-high' | 'above-open' | 'below-open';
export type BearState = 'near-low' | 'below-open' | 'above-open';

export interface StrengthRow {
  rank: number;
  symbol: string;
  name: string;
  ltp: number;
  changePct: number;
  /** Change minus the benchmark's change, in percentage points; null without a benchmark. */
  relativePct: number | null;
  /** Percentile of relative strength (bull) or weakness (bear) inside today's universe, 0–100. */
  relativePercentile: number;
  rangePosition: number | null;
  fromOpenPct: number;
  /** Shares traded today, as the feed reports it. Not relative: no baseline exists yet. */
  volume: number | null;
  evidence: EvidenceCheck[];
  evidenceMet: number;
  evidenceTotal: number;
  state: { key: BullState | BearState; label: string };
  /** Mean of this row's component percentiles, 0–100. An ordering aid, not a probability. */
  score: number;
  components: { relative: number; range: number | null; fromOpen: number };
  /** The raw prices this row was computed from. */
  inputs: { previousClose: number; open: number; high: number; low: number; ltp: number; session: string; updatedAt: string | null };
}

export interface Board {
  side: 'bull' | 'bear';
  /** Names on this side of the previous close, before the board is cut to BOARD_SIZE. */
  candidates: number;
  /** Candidates with every evidence check met. */
  fullEvidence: number;
  /** Rows cut to BOARD_SIZE, or null when every candidate is listed (`?rows=all`). */
  limit: number | null;
  rows: StrengthRow[];
}

export interface StrengthIndex {
  symbol: string;
  name: string;
  ltp: number | null;
  changePct: number | null;
  rangePosition: number | null;
  /** Change minus NIFTY 50's change, in percentage points. */
  relativePct: number | null;
  session: string | null;
  updatedAt: string | null;
}

export interface MarketIntelOk {
  status: 'ok';
  rulesVersion: string;
  source: 'dhan-live-bridge';
  snapshotAt: string;
  /** The IST trading day every ranked figure belongs to. */
  session: string;
  /** True when `session` is today and the market is open. */
  sessionLive: boolean;
  marketOpen: boolean;
  /** Market open, but no stock in the universe has ticked for STALE_AFTER_MS. */
  stale: boolean;
  newestTickAt: string | null;
  universe: { name: string; total: number; ranked: number; excluded: Partial<Record<ExclusionReason, number>> };
  benchmark: StrengthIndex | null;
  breadth: {
    advancing: number;
    declining: number;
    unchanged: number;
    /** Advancers per decliner; null with no decliners. */
    adRatio: number | null;
    aboveOpen: number;
    belowOpen: number;
    nearHigh: number;
    nearLow: number;
    medianChangePct: number | null;
    label: 'Broad advance' | 'Broad decline' | 'Mixed';
    /** Counts of names per 0.5 % band of the day's change, −5 % to +5 %; the end bands also hold anything beyond. */
    distribution: { from: number; to: number; count: number }[];
  };
  sectors: StrengthIndex[];
  indices: StrengthIndex[];
  boards: { bull: Board; bear: Board };
  stages: { scanned: number; bullCandidates: number; bearCandidates: number; fullEvidenceBull: number; fullEvidenceBear: number };
  unavailable: { what: string; needs: string }[];
  /** Headline index structure for the market brief, joined by MarketIntelService (never a price). */
  indexStructure?: import('./structure-view').IndexStructure[];
}

export interface MarketIntelUnavailable {
  status: 'unavailable';
  reason: 'feed_unreachable' | 'no_ranked_universe';
  snapshotAt: string;
  rulesVersion: string;
}

export interface MarketIntelDisabled {
  status: 'disabled';
  reason: 'display_not_permitted';
  rulesVersion: string;
}

export type MarketIntel = MarketIntelOk | MarketIntelUnavailable | MarketIntelDisabled;

/** What the screen cannot show yet, and what each needs. Sent with every snapshot so the UI never guesses. */
export const NOT_AVAILABLE: { what: string; needs: string }[] = [
  { what: 'Relative volume (today against a 20-session average)', needs: 'daily volume history for every stock in the universe; candles are ingested today only for the indices and RELIANCE.' },
  { what: 'VWAP side', needs: 'intraday candles for the stock universe (milestone 3 universe ingestion).' },
  { what: "A stock's sector, and sector filters on the boards", needs: 'a stock-to-sector classification source. Company.sector is empty; NSE index constituent files need a data licence (gate G2).' },
  { what: 'Structure states such as "Waiting for retest"', needs: 'the closed-candle structure engine and zone store (milestone 3).' },
];

// ------------------------------------------------------------------ engine

interface Ranked {
  q: CleanQuote & { ltp: number; previousClose: number; open: number; high: number; low: number; session: string };
  changePct: number;
  relativePct: number | null;
  range: number | null;
  fromOpenPct: number;
}

function toIndex(q: CleanQuote, benchmarkChange: number | null): StrengthIndex {
  const change = pctChange(q.ltp, q.previousClose);
  return {
    symbol: q.symbol,
    name: q.name,
    ltp: q.ltp,
    changePct: change === null ? null : round(change),
    rangePosition: (() => {
      const r = rangePosition(q.ltp, q.high, q.low);
      return r === null ? null : round(r);
    })(),
    relativePct: change === null || benchmarkChange === null ? null : round(change - benchmarkChange),
    session: q.session,
    updatedAt: q.updatedAt,
  };
}

function signed(n: number, unit = '%'): string {
  const s = n > 0 ? '+' : n < 0 ? '−' : '';
  return `${s}${Math.abs(n).toFixed(2)}${unit}`;
}

function evidenceFor(side: 'bull' | 'bear', r: Ranked): EvidenceCheck[] {
  const bull = side === 'bull';
  const rangePct = r.range === null ? null : Math.round(r.range * 100);
  return [
    {
      key: 'prev-close',
      label: bull ? 'Above previous close' : 'Below previous close',
      met: bull ? r.changePct > 0 : r.changePct < 0,
      value: signed(r.changePct),
    },
    {
      key: 'relative',
      label: bull ? 'Outperforming NIFTY 50' : 'Underperforming NIFTY 50',
      met: r.relativePct === null ? null : bull ? r.relativePct > 0 : r.relativePct < 0,
      value: r.relativePct === null ? 'NIFTY 50 has no quote for this session' : `${signed(r.relativePct, ' pts')} vs NIFTY 50`,
    },
    {
      key: 'open',
      label: bull ? "Above today's open" : "Below today's open",
      met: bull ? r.q.ltp > r.q.open : r.q.ltp < r.q.open,
      value: `${signed(r.fromOpenPct)} from open`,
    },
    {
      key: 'range',
      label: bull ? 'Upper third of day range' : 'Lower third of day range',
      met: r.range === null ? null : bull ? r.range >= RANGE_THIRD : r.range <= 1 - RANGE_THIRD,
      value: rangePct === null ? 'day range is flat' : `at ${rangePct}% of the day range`,
    },
  ];
}

function stateFor(side: 'bull' | 'bear', r: Ranked): StrengthRow['state'] {
  if (side === 'bull') {
    if (r.range !== null && r.range >= 1 - NEAR_EXTREME) return { key: 'near-high', label: 'Near day high' };
    if (r.q.ltp > r.q.open) return { key: 'above-open', label: 'Holding above open' };
    return { key: 'below-open', label: "Below today's open" };
  }
  if (r.range !== null && r.range <= NEAR_EXTREME) return { key: 'near-low', label: 'Near day low' };
  if (r.q.ltp < r.q.open) return { key: 'below-open', label: 'Holding below open' };
  return { key: 'above-open', label: "Back above today's open" };
}

function board(side: 'bull' | 'bear', ranked: Ranked[], allRows = false): Board {
  const bull = side === 'bull';
  // Percentiles are taken across the WHOLE ranked universe, not one side, so a
  // percentile means the same thing on both boards.
  const relBasis = ranked.map((r) => r.relativePct ?? r.changePct);
  const relP = percentiles(relBasis);
  const rangeIdx: number[] = [];
  const rangeVals: number[] = [];
  ranked.forEach((r, i) => {
    if (r.range !== null) {
      rangeIdx.push(i);
      rangeVals.push(r.range);
    }
  });
  const rangeP = new Map<number, number>();
  percentiles(rangeVals).forEach((p, j) => rangeP.set(rangeIdx[j], p));
  const openP = percentiles(ranked.map((r) => r.fromOpenPct));

  const rows: Omit<StrengthRow, 'rank'>[] = [];
  ranked.forEach((r, i) => {
    if (bull ? !(r.changePct > 0) : !(r.changePct < 0)) return;
    const orient = (p: number) => (bull ? p : 100 - p);
    const relative = orient(relP[i]);
    const rangeC = rangeP.has(i) ? orient(rangeP.get(i)!) : null;
    const fromOpen = orient(openP[i]);
    const parts = [relative, fromOpen, ...(rangeC === null ? [] : [rangeC])];
    const evidence = evidenceFor(side, r);
    rows.push({
      symbol: r.q.symbol,
      name: r.q.name,
      ltp: r.q.ltp,
      changePct: round(r.changePct),
      relativePct: r.relativePct === null ? null : round(r.relativePct),
      relativePercentile: round(relative, 1),
      rangePosition: r.range === null ? null : round(r.range),
      fromOpenPct: round(r.fromOpenPct),
      volume: r.q.volume,
      evidence,
      evidenceMet: evidence.filter((e) => e.met === true).length,
      evidenceTotal: evidence.length,
      state: stateFor(side, r),
      score: round(parts.reduce((a, b) => a + b, 0) / parts.length, 1),
      components: { relative: round(relative, 1), range: rangeC === null ? null : round(rangeC, 1), fromOpen: round(fromOpen, 1) },
      inputs: {
        previousClose: r.q.previousClose,
        open: r.q.open,
        high: r.q.high,
        low: r.q.low,
        ltp: r.q.ltp,
        session: r.q.session,
        updatedAt: r.q.updatedAt,
      },
    });
  });
  // Evidence first, then the composite, then the symbol so equal rows always
  // come out in the same order.
  rows.sort((a, b) => b.evidenceMet - a.evidenceMet || b.score - a.score || a.symbol.localeCompare(b.symbol));
  return {
    side,
    candidates: rows.length,
    fullEvidence: rows.filter((r) => r.evidenceMet === r.evidenceTotal).length,
    limit: allRows ? null : BOARD_SIZE,
    rows: (allRows ? rows : rows.slice(0, BOARD_SIZE)).map((r, i) => ({ rank: i + 1, ...r })),
  };
}

function distribution(changes: number[]): MarketIntelOk['breadth']['distribution'] {
  const bands: MarketIntelOk['breadth']['distribution'] = [];
  for (let i = 0; i < 20; i++) bands.push({ from: round(-5 + i * 0.5, 1), to: round(-5 + (i + 1) * 0.5, 1), count: 0 });
  for (const c of changes) {
    const i = Math.min(19, Math.max(0, Math.floor((c + 5) / 0.5)));
    bands[i].count += 1;
  }
  return bands;
}

/**
 * Turn one bridge snapshot into the market intelligence payload.
 * `now` is injected so the result is a pure function of its inputs.
 */
/**
 * The symbols the structure scan reads (milestone 3): the feed's F&O stocks,
 * one per security, legacy aliases dropped, with a price this session. The
 * same membership rules as the boards' universe, before the per-row checks.
 */
export function structureUniverse(snapshot: FeedSnapshot): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const q of group(snapshot.stocks)) {
    if (LEGACY_ALIAS_SYMBOLS.has(q.symbol) || q.ltp === null) continue;
    const id = q.instrumentId ?? `sym:${q.symbol}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(q.symbol);
  }
  return out.sort();
}

/**
 * Every stock of the feed once, for the sector map, with or without a price: a
 * stock that has not traded yet still belongs to a sector. Of two names of one
 * security the current one counts; an older name counts only where it stands
 * alone (TATAMOTORS is the only name the feed has for TMCV).
 */
export function sectorUniverse(snapshot: FeedSnapshot): string[] {
  const names = new Map<string, string>();
  for (const q of group(snapshot.stocks)) {
    const id = q.instrumentId ?? `sym:${q.symbol}`;
    const had = names.get(id);
    if (had === undefined || (LEGACY_ALIAS_SYMBOLS.has(had) && !LEGACY_ALIAS_SYMBOLS.has(q.symbol))) names.set(id, q.symbol);
  }
  return [...new Set(names.values())].sort();
}

/**
 * The headline indices the structure scan reads as well as the stocks: those
 * of STRENGTH_INDICES the bridge carries, in that order (candles, not the
 * current price, are what the scan needs, so a closed market still counts). Their
 * structure is market context for the brief and the chart only: the scan
 * writes no evidence record for an index, so no agent acts on one.
 */
export function structureIndexUniverse(snapshot: FeedSnapshot): string[] {
  const carried = new Set(group(snapshot.indices).map((q) => q.symbol));
  return STRENGTH_INDICES.filter((s) => carried.has(s));
}

export interface MarketIntelOptions {
  /**
   * List every candidate on each board, not just the top BOARD_SIZE. Ranks
   * are the same either way: a row's rank never depends on the cut.
   */
  allRows?: boolean;
}

export interface UniverseRead {
  /** The latest session any stock reports; every ranked quote belongs to it. */
  session: string | null;
  quotes: Ranked['q'][];
  excluded: { symbol: string; reason: ExclusionReason }[];
}

/** Which stocks can be ranked, and why each other one cannot. The one membership rule for the boards and the stage. */
function readUniverse(stocks: CleanQuote[]): UniverseRead {
  const excluded: UniverseRead['excluded'] = [];
  const seen = new Set<string>();
  const universe: CleanQuote[] = [];
  for (const q of stocks) {
    const id = q.instrumentId ?? `sym:${q.symbol}`;
    if (LEGACY_ALIAS_SYMBOLS.has(q.symbol)) excluded.push({ symbol: q.symbol, reason: 'legacy_alias' });
    else if (seen.has(id)) excluded.push({ symbol: q.symbol, reason: 'duplicate' });
    else {
      seen.add(id);
      universe.push(q);
    }
  }
  let session: string | null = null;
  for (const q of universe) if (q.session && (!session || q.session > session)) session = q.session;

  const quotes: Ranked['q'][] = [];
  for (const q of universe) {
    const reason: ExclusionReason | null =
      q.ltp === null
        ? 'no_price'
        : q.previousClose === null
          ? 'no_previous_close'
          : q.open === null || q.high === null || q.low === null || q.high < q.low
            ? 'incomplete_day_range'
            : !q.session || q.session !== session
              ? 'older_session'
              : null;
    if (reason) excluded.push({ symbol: q.symbol, reason });
    else quotes.push(q as Ranked['q']);
  }
  return { session, quotes, excluded };
}

/** The same read for the market stage, from a raw snapshot. */
export function rankedUniverse(snapshot: FeedSnapshot): UniverseRead {
  return readUniverse(group(snapshot.stocks));
}

export function computeMarketIntel(
  snapshot: FeedSnapshot,
  now: Date,
  todayIst: string,
  opts: MarketIntelOptions = {},
): MarketIntelOk | MarketIntelUnavailable {
  const snapshotAt = now.toISOString();
  const marketOpen = snapshot.marketOpen === true;
  const stocks = group(snapshot.stocks);
  const indices = group(snapshot.indices);
  const sectorRows = group(snapshot.sectors);

  const { session, quotes, excluded: left } = readUniverse(stocks);
  const excluded: Partial<Record<ExclusionReason, number>> = {};
  for (const x of left) excluded[x.reason] = (excluded[x.reason] ?? 0) + 1;
  // Aliases and duplicates are not securities of their own, so they are not in the total.
  const total = quotes.length + left.filter((x) => x.reason !== 'legacy_alias' && x.reason !== 'duplicate').length;

  let newestTick: number | null = null;
  const ranked: Ranked[] = quotes.map((q) => {
    const t = q.updatedAt ? Date.parse(q.updatedAt) : NaN;
    if (Number.isFinite(t) && (newestTick === null || t > newestTick)) newestTick = t;
    return {
      q,
      changePct: pctChange(q.ltp, q.previousClose)!,
      relativePct: null,
      range: rangePosition(q.ltp, q.high, q.low),
      fromOpenPct: ((q.ltp - q.open) / q.open) * 100,
    };
  });

  if (ranked.length === 0 || !session) {
    return { status: 'unavailable', reason: 'no_ranked_universe', snapshotAt, rulesVersion: MARKET_RULES_VERSION };
  }

  // ---- benchmark: NIFTY 50, only when it belongs to the same session
  const benchQ = indices.find((q) => q.symbol === BENCHMARK) ?? null;
  const benchChangeRaw = benchQ && benchQ.session === session ? pctChange(benchQ.ltp, benchQ.previousClose) : null;
  for (const r of ranked) r.relativePct = benchChangeRaw === null ? null : r.changePct - benchChangeRaw;

  // ---- breadth
  let advancing = 0;
  let declining = 0;
  let unchanged = 0;
  let aboveOpen = 0;
  let belowOpen = 0;
  let nearHigh = 0;
  let nearLow = 0;
  for (const r of ranked) {
    if (r.q.ltp > r.q.previousClose) advancing++;
    else if (r.q.ltp < r.q.previousClose) declining++;
    else unchanged++;
    if (r.q.ltp > r.q.open) aboveOpen++;
    else if (r.q.ltp < r.q.open) belowOpen++;
    if (r.range !== null && r.range >= 1 - NEAR_EXTREME) nearHigh++;
    if (r.range !== null && r.range <= NEAR_EXTREME) nearLow++;
  }
  const moved = advancing + declining;
  const advShare = moved === 0 ? 0.5 : advancing / moved;
  const med = median(ranked.map((r) => r.changePct));

  const bull = board('bull', ranked, opts.allRows === true);
  const bear = board('bear', ranked, opts.allRows === true);

  const strength = STRENGTH_INDICES.map((s) => indices.find((q) => q.symbol === s)).filter((q): q is CleanQuote => !!q);
  const sectors = sectorRows
    .map((q) => toIndex(q, benchQ && q.session === benchQ.session ? pctChange(benchQ.ltp, benchQ.previousClose) : null))
    .sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity) || a.symbol.localeCompare(b.symbol));

  return {
    status: 'ok',
    rulesVersion: MARKET_RULES_VERSION,
    source: 'dhan-live-bridge',
    snapshotAt,
    session,
    sessionLive: marketOpen && session === todayIst,
    marketOpen,
    stale: marketOpen && (newestTick === null || now.getTime() - newestTick > STALE_AFTER_MS),
    newestTickAt: newestTick === null ? null : new Date(newestTick).toISOString(),
    universe: { name: 'NSE F&O stocks', total, ranked: ranked.length, excluded },
    benchmark: benchQ ? toIndex(benchQ, benchChangeRaw) : null,
    breadth: {
      advancing,
      declining,
      unchanged,
      adRatio: declining === 0 ? null : round(advancing / declining),
      aboveOpen,
      belowOpen,
      nearHigh,
      nearLow,
      medianChangePct: med === null ? null : round(med),
      label: advShare >= BROAD_SHARE ? 'Broad advance' : advShare <= 1 - BROAD_SHARE ? 'Broad decline' : 'Mixed',
      distribution: distribution(ranked.map((r) => r.changePct)),
    },
    sectors,
    indices: strength.map((q) => toIndex(q, benchQ && q.session === benchQ.session ? pctChange(benchQ.ltp, benchQ.previousClose) : null)),
    boards: { bull, bear },
    stages: {
      scanned: ranked.length,
      bullCandidates: bull.candidates,
      bearCandidates: bear.candidates,
      fullEvidenceBull: bull.fullEvidence,
      fullEvidenceBear: bear.fullEvidence,
    },
    unavailable: NOT_AVAILABLE,
  };
}
