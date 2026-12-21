/**
 * Pure helpers for the StartOva Intelligence screen. No React, no fetching,
 * so each rule here has a unit test (`model.test.ts`).
 */

// ------------------------------------------------------------------ markets

export interface RailMarket {
  symbol: string;
  label: string;
  kind: 'IDX' | 'MCX';
  /** Set when StartOva cannot analyse the market yet; the tile is disabled and says why. */
  disabledReason?: string;
}

/**
 * The rail, in the design's order. The design's audit (Audit board §3) had
 * BANKEX and NIFTY MIDCAP SELECT outside the instrument map, so milestone 1
 * drew them disabled. Both are carried now: the live-feed bridge streams them
 * as headline indices, the API ranks them in index strength and paper
 * execution allows them. A tile with no quote says so; it never gets a
 * made-up price. `disabledReason` stays for any future market that is not.
 */
export const RAIL_MARKETS: RailMarket[] = [
  { symbol: 'NIFTY', label: 'NIFTY 50', kind: 'IDX' },
  { symbol: 'BANKNIFTY', label: 'BANKNIFTY', kind: 'IDX' },
  { symbol: 'FINNIFTY', label: 'FINNIFTY', kind: 'IDX' },
  { symbol: 'SENSEX', label: 'SENSEX', kind: 'IDX' },
  { symbol: 'BANKEX', label: 'BANKEX', kind: 'IDX' },
  { symbol: 'MIDCPNIFTY', label: 'MIDCAP SELECT', kind: 'IDX' },
  { symbol: 'GOLD', label: 'GOLD', kind: 'MCX' },
  { symbol: 'SILVER', label: 'SILVER', kind: 'MCX' },
  { symbol: 'CRUDEOIL', label: 'CRUDEOIL', kind: 'MCX' },
  { symbol: 'NATURALGAS', label: 'NATURALGAS', kind: 'MCX' },
  { symbol: 'COPPER', label: 'COPPER', kind: 'MCX' },
];

export const QUOTED_SYMBOLS = RAIL_MARKETS.filter((m) => !m.disabledReason).map((m) => m.symbol);

/** The bridge quote fields the rail reads (`DhanLiveQuote` in lib/dhanLiveFeed.ts). */
export interface BridgeQuote {
  instrumentId: string;
  symbol: string;
  displayName: string;
  ltp: number | null;
  previousClose: number | null;
  change: number | null;
  changePct: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  bid: number | null;
  ask: number | null;
  volume: number | null;
  marketStatus: 'open' | 'closed';
  updatedAt: string | null;
}

/** The rail's quote shape (`LiveQuote` in lib/marketData.ts), kept structural so this file stays free of imports. */
export interface RailQuote {
  instrumentId: string;
  symbol: string;
  displayName: string;
  ltp: number;
  change: number;
  changePct: number;
  open: number;
  high: number;
  low: number;
  close: number;
  bid: number;
  ask: number;
  volume: number;
  marketStatus: 'pre-open' | 'open' | 'closed';
  updatedAt: string;
  source: string;
}

/**
 * A live-feed bridge quote as a rail quote, or null when the bridge has never
 * seen a valid price or a tick time for it. Missing day fields stay NaN, which
 * the formatters print as "—"; nothing is coalesced to zero.
 */
export function bridgeRailQuote(q: BridgeQuote): RailQuote | null {
  if (q.ltp === null || !Number.isFinite(q.ltp) || q.ltp <= 0 || !q.updatedAt) return null;
  const prev = q.previousClose ?? NaN;
  return {
    instrumentId: q.instrumentId,
    symbol: q.symbol,
    displayName: q.displayName,
    ltp: q.ltp,
    change: q.change ?? NaN,
    changePct: q.changePct ?? NaN,
    open: q.open ?? NaN,
    high: q.high ?? NaN,
    low: q.low ?? NaN,
    // The rail's `close` is the previous session's close (see QuoteDto).
    close: prev,
    bid: q.bid ?? NaN,
    ask: q.ask ?? NaN,
    volume: q.volume ?? NaN,
    marketStatus: q.marketStatus,
    updatedAt: q.updatedAt,
    source: 'dhan',
  };
}

/**
 * The rail's quotes, by symbol. The live-feed bridge (the same one connection
 * the ticker, dashboard and charts read) wins wherever it has a price; the
 * API's stored quote fills a symbol the bridge has not priced, and keeps its
 * own `source` label, so a seeded or simulated row still reads "Simulated".
 */
export function mergeRailQuotes<Q extends { symbol: string }>(
  symbols: readonly string[],
  stored: readonly Q[] | undefined,
  bridge: readonly BridgeQuote[] | null | undefined,
): Map<string, Q | RailQuote> {
  const want = new Set(symbols);
  const out = new Map<string, Q | RailQuote>();
  for (const q of stored ?? []) if (want.has(q.symbol)) out.set(q.symbol, q);
  for (const b of bridge ?? []) {
    if (!want.has(b.symbol)) continue;
    const q = bridgeRailQuote(b);
    if (q) out.set(q.symbol, q);
  }
  return out;
}

/** Symbols with backfilled history (mirrors BACKFILLED_SYMBOLS in lib/sentinel/markets.ts). */
export const HISTORY_BACKFILLED = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY']);

// ------------------------------------------------------------------ freshness

export type Freshness = 'live' | 'stale' | 'simulated' | 'closed' | 'missing';

/** A quote older than this while its market is open is stale. */
export const STALE_AFTER_MS = 30_000;

export function quoteFreshness(
  q: { source: string; updatedAt: string; marketStatus: string } | undefined,
  now: number,
): Freshness {
  if (!q) return 'missing';
  if (q.source !== 'dhan') return 'simulated';
  if (q.marketStatus === 'closed') return 'closed';
  const age = now - new Date(q.updatedAt).getTime();
  if (!Number.isFinite(age) || age > STALE_AFTER_MS) return 'stale';
  return 'live';
}

// ------------------------------------------------------------------ session

export interface SessionPhase {
  id: 'weekend' | 'closed' | 'pre-open' | 'opening' | 'morning' | 'midday' | 'afternoon' | 'closing';
  label: string;
  window: string | null;
}

/**
 * The NSE cash/F&O session phase from the IST wall clock. Exchange holidays
 * are not known here, so when the feed says the market is closed the screen
 * trusts the feed (`marketStatus`) over this clock.
 */
export function sessionPhase(now: Date): SessionPhase {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return { id: 'weekend', label: 'Weekend', window: null };
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const at = (h: number, m: number) => h * 60 + m;
  if (mins >= at(9, 0) && mins < at(9, 15)) return { id: 'pre-open', label: 'Pre-open', window: '09:00–09:15' };
  if (mins >= at(9, 15) && mins < at(10, 0)) return { id: 'opening', label: 'Opening', window: '09:15–10:00' };
  if (mins >= at(10, 0) && mins < at(11, 30)) return { id: 'morning', label: 'Morning', window: '10:00–11:30' };
  if (mins >= at(11, 30) && mins < at(13, 30)) return { id: 'midday', label: 'Midday', window: '11:30–13:30' };
  if (mins >= at(13, 30) && mins < at(15, 0)) return { id: 'afternoon', label: 'Afternoon', window: '13:30–15:00' };
  if (mins >= at(15, 0) && mins < at(15, 30)) return { id: 'closing', label: 'Closing', window: '15:00–15:30' };
  return { id: 'closed', label: 'Market closed', window: null };
}

// ------------------------------------------------------------------ agents

/** Three-letter node codes, as drawn on the design's pipeline and agent cards. */
export const AGENT_CODE: Record<string, string> = {
  'autonomous-setup-scanner': 'SCN',
  'autonomous-brain': 'BRN',
  'trader-ceo': 'CEO',
  'autonomous-position-manager': 'POS',
  orchestrator: 'ORC',
  'market-technical': 'TEC',
  emotion: 'EMB',
  'trap-safety': 'TRS',
  news: 'NEW',
  'compliance-audit': 'AUD',
  'market-intelligence': 'MKT',
  'strategy-intelligence': 'STR',
  'news-intelligence': 'NWS',
  'options-chain-intelligence': 'OPT',
  'risk-intelligence': 'RSK',
  'emotion-intelligence': 'EMO',
  'trap-intelligence': 'TRP',
  'historical-pattern-intelligence': 'HIS',
  'compliance-intelligence': 'CMP',
  'learning-intelligence': 'LRN',
};

export function agentCode(name: string): string {
  return AGENT_CODE[name] ?? name.replace(/[^a-z]/gi, '').slice(0, 3).toUpperCase();
}

/**
 * Roles the design asks for that have no agent in the repository yet (Audit
 * board §2). Drawn dashed, labelled PROPOSED, and never given a state.
 */
export interface ProposedAgent {
  code: string;
  label: string;
  id: string;
  stage: string;
  inputs: string;
  needs: string;
}

export const PROPOSED_AGENTS: ProposedAgent[] = [
  { code: 'SEC', label: 'Sector Strength Analyzer', id: 'sector-strength', stage: 'Stage 1: market scan', inputs: 'Sector map on the instrument master · constituent moves', needs: 'A sector field on instruments and a SectorSnapshot table.' },
  { code: 'VOL', label: 'Volume Intelligence', id: 'volume-intelligence', stage: 'Stage 2: market structure', inputs: 'Volume vs 20-session average · OI change', needs: 'Volume baselines per symbol from backfilled history.' },
  { code: 'OB', label: 'Order Block Detector', id: 'order-block-detector', stage: 'Stage 3: OB / FVG detect', inputs: 'Closed 5m candles · swing points', needs: 'Completed candles only, never repaint zones; store formation time and rule version.' },
  { code: 'FVG', label: 'FVG Detector', id: 'fvg-detector', stage: 'Stage 3: OB / FVG detect', inputs: 'Closed candles', needs: 'Three-candle imbalance on closed candles; tracks fill status over time.' },
  { code: 'MTF', label: 'Multi-Timeframe Analyst', id: 'multi-timeframe', stage: 'Stage 5: MTF confirm', inputs: '15m · 1h · daily closed candles', needs: '15m/1h/daily candles from the same snapshot.' },
];

/**
 * The eight pipeline stages and the agents drawn beside each. Real agents
 * are named by roster id; proposed ones by their proposed code. Stage counts
 * need the ranking engine (milestone 2) and show as "—" until then.
 */
export const PIPELINE: Array<{ n: string; label: string; agents: string[]; proposed: string[] }> = [
  { n: '01', label: 'Market scan', agents: ['autonomous-setup-scanner'], proposed: ['SEC'] },
  { n: '02', label: 'Market structure', agents: ['market-intelligence', 'market-technical'], proposed: ['VOL'] },
  { n: '03', label: 'OB / FVG detect', agents: [], proposed: ['OB', 'FVG'] },
  { n: '04', label: 'Liquidity check', agents: ['trap-intelligence', 'options-chain-intelligence'], proposed: [] },
  { n: '05', label: 'MTF confirm', agents: ['historical-pattern-intelligence'], proposed: ['MTF'] },
  { n: '06', label: 'Strategy valid.', agents: ['strategy-intelligence', 'news-intelligence'], proposed: [] },
  { n: '07', label: 'Risk approval', agents: ['risk-intelligence', 'emotion-intelligence', 'compliance-intelligence'], proposed: [] },
  { n: '08', label: 'Sentinel decision', agents: ['orchestrator', 'trader-ceo', 'learning-intelligence'], proposed: [] },
];

export interface CoreCounts {
  built: number;
  running: number;
  errors: number;
  seen24h: number;
}

export function coreCounts(agents: Array<{ state: string; lastSeen: string | null }>): CoreCounts {
  return {
    built: agents.length,
    running: agents.filter((a) => a.state === 'running').length,
    errors: agents.filter((a) => a.state === 'error').length,
    seen24h: agents.filter((a) => a.lastSeen !== null).length,
  };
}

/** Plain words for a run's trigger. Unknown triggers are shown as they are. */
export function triggerLabel(trigger: string): string {
  switch (trigger) {
    case 'observe':
      return 'Observation pass';
    case 'watch':
      return 'Market-watch sweep';
    case 'reason':
      return 'Layer A reasoning run';
    case 'market-close':
      return 'Market-close review';
    case 'backtest':
      return 'Backtest replay';
    case 'chat':
      return 'Assistant request';
    default:
      return trigger;
  }
}

// ------------------------------------------------------------------ strength boards (milestone 2)

export type BoardSide = 'bull' | 'bear';
export type BoardSort = 'rank' | 'change' | 'volume' | 'state';

/** Board states, in the order the State sort uses. Evidence descriptions, never instructions (ADR-002). */
export const BOARD_STATES: Record<BoardSide, Array<{ key: string; label: string }>> = {
  bull: [
    { key: 'near-high', label: 'Near day high' },
    { key: 'above-open', label: 'Holding above open' },
    { key: 'below-open', label: "Below today's open" },
  ],
  bear: [
    { key: 'near-low', label: 'Near day low' },
    { key: 'below-open', label: 'Holding below open' },
    { key: 'above-open', label: "Back above today's open" },
  ],
};

/** Short chip captions for the four evidence checks; the full label and value go in the tooltip. */
export const EVIDENCE_CHIP: Record<BoardSide, Record<string, string>> = {
  bull: { 'prev-close': 'PC▲', relative: 'RS+', open: 'OPEN▲', range: 'RANGE▲' },
  bear: { 'prev-close': 'PC▼', relative: 'RS−', open: 'OPEN▼', range: 'RANGE▼' },
};

export interface BoardRowLike {
  rank: number;
  symbol: string;
  name: string;
  changePct: number;
  volume: number | null;
  state: { key: string };
}

/**
 * Filter and re-sort one board for display. The server's rank never changes:
 * sorting by %Chg or volume only reorders the rows on screen.
 */
export function viewBoard<T extends BoardRowLike>(
  rows: T[],
  side: BoardSide,
  opts: { query: string; sort: BoardSort; state: string },
): T[] {
  const q = opts.query.trim().toUpperCase();
  const out = rows.filter(
    (r) => (opts.state === 'all' || r.state.key === opts.state) && (!q || r.symbol.includes(q) || r.name.toUpperCase().includes(q)),
  );
  const order = new Map(BOARD_STATES[side].map((s, i) => [s.key, i]));
  const bull = side === 'bull';
  out.sort((a, b) => {
    switch (opts.sort) {
      case 'change':
        return (bull ? b.changePct - a.changePct : a.changePct - b.changePct) || a.rank - b.rank;
      case 'volume':
        return (b.volume ?? -1) - (a.volume ?? -1) || a.rank - b.rank;
      case 'state':
        return (order.get(a.state.key) ?? 99) - (order.get(b.state.key) ?? 99) || a.rank - b.rank;
      default:
        return a.rank - b.rank;
    }
  });
  return out;
}

/**
 * Rank change of each row since the previous snapshot this browser saw.
 * Positive = moved up the board. `'new'` = not on the board last time.
 * No previous snapshot (first load) gives an empty map: nothing is shown
 * rather than a change that was never observed.
 */
export function rankChanges(
  previous: ReadonlyMap<string, number> | null,
  rows: ReadonlyArray<{ symbol: string; rank: number }>,
): Map<string, number | 'new'> {
  const out = new Map<string, number | 'new'>();
  if (!previous) return out;
  for (const r of rows) {
    const before = previous.get(r.symbol);
    out.set(r.symbol, before === undefined ? 'new' : before - r.rank);
  }
  return out;
}

/** "▲2", "▼1", "new", or '' when the rank did not move. */
export function rankChangeLabel(change: number | 'new' | undefined): string {
  if (change === undefined || change === 0) return '';
  if (change === 'new') return 'new';
  return change > 0 ? `▲${change}` : `▼${-change}`;
}

/** How many top picks a breadth-distribution board holds per band. */
export const PICKS_PER_BOARD = 5;

/**
 * Which distribution band each of today's picks falls in: the first
 * PICKS_PER_BOARD rows of each board, by the server's rank. Uses the same band
 * rule as the server (0.5 % bands, the end bands also hold anything beyond), so
 * a pick is marked on the very bar that counted it. Returns a count per band.
 */
export function picksPerBand(
  bands: ReadonlyArray<{ from: number; to: number }>,
  boards: ReadonlyArray<ReadonlyArray<{ rank: number; changePct: number }>>,
): number[] {
  const out = bands.map(() => 0);
  if (bands.length === 0) return out;
  const start = bands[0].from;
  const width = bands[0].to - bands[0].from;
  for (const rows of boards) {
    for (const r of rows) {
      if (r.rank > PICKS_PER_BOARD) continue;
      const i = Math.min(bands.length - 1, Math.max(0, Math.floor((r.changePct - start) / width)));
      out[i] += 1;
    }
  }
  return out;
}

/** One structure chip on a board row (milestone 3). */
export interface StructureChip {
  key: 'vwap' | 'ob' | 'bos' | 'fvg' | 'sweep' | 'retest';
  label: string;
  /** true = evidence present, false = absent, null = cannot be checked. */
  met: boolean | null;
  title: string;
}

/** Why a row carries no structure evidence, in words. */
export const STRUCTURE_REASON: Record<string, string> = {
  not_scanned: 'Not scanned yet',
  scan_off: 'Structure scan is off on this server',
  old_rules: 'Scanned under older rules; waiting for a new scan',
  candles_unreachable: 'Candles could not be read for this symbol',
  too_few_candles: 'Too few closed candles to read structure',
  no_closed_candles: 'No closed candles yet',
};

/**
 * The six chips of a row, in the design's order: VWAP, OB, BOS, FVG, SWP, RT.
 * Unavailable structure gives six dashed chips (met = null), never guesses.
 */
export function structureChips(s: { status: 'ok'; vwap: boolean | null; ob: string; bos: boolean; fvg: string; sweep: boolean; retest: 0 | 1 | 2 } | { status: 'unavailable'; reason: string } | undefined): StructureChip[] {
  if (!s || s.status !== 'ok') {
    const why = s ? STRUCTURE_REASON[s.reason] ?? 'Not available' : 'Not available';
    return (['vwap', 'ob', 'bos', 'fvg', 'sweep', 'retest'] as const).map((key) => ({
      key,
      label: key === 'retest' ? 'RT' : key === 'sweep' ? 'SWP' : key.toUpperCase(),
      met: null,
      title: why,
    }));
  }
  return [
    { key: 'vwap', label: 'VWAP', met: s.vwap, title: s.vwap === null ? 'No volume this session, so no VWAP' : s.vwap ? 'On the side of session VWAP' : 'Not on the side of session VWAP' },
    { key: 'ob', label: 'OB', met: s.ob !== 'none', title: s.ob === 'none' ? 'No unbroken zone' : s.ob === 'fresh' ? 'Unbroken zone, untested' : 'Unbroken zone, returned to since' },
    { key: 'bos', label: 'BOS', met: s.bos, title: s.bos ? 'Break of structure on a close this session' : 'No break of structure this session' },
    { key: 'fvg', label: 'FVG', met: s.fvg === 'open', title: s.fvg === 'open' ? 'Gap left this session, still open' : s.fvg === 'filled' ? 'Gap left this session, since filled' : 'No gap this session' },
    { key: 'sweep', label: 'SWP', met: s.sweep, title: s.sweep ? 'Liquidity sweep this session' : 'No sweep this session' },
    { key: 'retest', label: `RT${s.retest === 2 ? '2+' : s.retest}`, met: s.ob !== 'none' ? s.retest > 0 : null, title: `Returns into the zone since it formed: ${s.retest === 2 ? 'two or more' : s.retest}` },
  ];
}

/** The structure half of the funnel: counts over the board rows' latest closed-candle scan (milestones 3–4). */
export interface StructureFunnel {
  /** Rows on both boards. */
  rows: number;
  /** Rows the scan could read. */
  read: number;
  /** Rows whose side has an unbroken zone (fresh, retest in progress, or retested). */
  activeZone: number;
  /** Rows where price is retesting that zone now. */
  retesting: number;
  /** Rows whose zone broke this session. */
  broken: number;
}

/**
 * Counts each board row once, on its own side. Null when there is no snapshot
 * or no row has a structure read, so the screen shows nothing rather than zeros
 * that look like a finding.
 */
export function structureFunnel(
  boards: { bull: { rows: Array<{ structure?: { status: string; state?: { key: string } } }> }; bear: { rows: Array<{ structure?: { status: string; state?: { key: string } } }> } } | null | undefined,
): StructureFunnel | null {
  if (!boards) return null;
  const rows = [...boards.bull.rows, ...boards.bear.rows];
  const out: StructureFunnel = { rows: rows.length, read: 0, activeZone: 0, retesting: 0, broken: 0 };
  for (const r of rows) {
    const s = r.structure;
    if (!s || s.status !== 'ok' || !s.state) continue;
    out.read += 1;
    const k = s.state.key;
    if (k === 'fresh-untested' || k === 'retest-in-progress' || k === 'retested') out.activeZone += 1;
    if (k === 'retest-in-progress') out.retesting += 1;
    if (k === 'zone-broken') out.broken += 1;
  }
  return out.read > 0 ? out : null;
}

/** Shares traded, in Indian units. */
export function fmtVolume(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n) || n < 0) return '—';
  if (n >= 1e7) return `${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `${(n / 1e5).toFixed(1)} L`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return `${Math.round(n)}`;
}

/** "Live session", or which session the figures are from when the market is shut. */
export function sessionLabel(session: string, sessionLive: boolean, todayIst: string): string {
  if (sessionLive) return 'Live session';
  if (session === todayIst) return "Today's session · market closed";
  const d = new Date(`${session}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return `Session ${session}`;
  const day = d.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
  return `Last session · ${day}`;
}

/** Plain words for why a stock was left out of the ranking. */
export const EXCLUSION_LABEL: Record<string, string> = {
  no_price: 'without a price',
  no_previous_close: 'without a previous close',
  incomplete_day_range: 'without a full day range',
  older_session: 'not traded this session',
  duplicate: 'duplicate listings',
  legacy_alias: 'older alias names',
};

export function exclusionText(excluded: Record<string, number>): string | null {
  const parts = Object.entries(excluded)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${EXCLUSION_LABEL[k] ?? k}`);
  return parts.length ? parts.join(' · ') : null;
}

/** "Nifty IT" → "IT", "NIFTY PSU Bank" → "PSU Bank". The feed sends the real name; tiles want the short one. */
export function sectorCaption(name: string): string {
  const short = name.replace(/^nifty\s+/i, '').trim();
  return short.length ? short : name;
}

// ------------------------------------------------------------------ milestone 4: evidence record

export type EvidenceState = 'watching' | 'waiting_retest' | 'retest_in_progress' | 'invalidated';

/** The four steps of a record, in order, with the design's colours. */
export const RECORD_STEPS: { state: EvidenceState; label: string; color: string }[] = [
  { state: 'watching', label: 'Watching', color: '#C8D1E6' },
  { state: 'waiting_retest', label: 'Waiting for retest', color: '#8CEBF3' },
  { state: 'retest_in_progress', label: 'Retest in progress', color: '#C9BFFF' },
  { state: 'invalidated', label: 'Invalidated', color: '#FFB27A' },
];

export function stateColor(state: EvidenceState): string {
  return RECORD_STEPS.find((s) => s.state === state)?.color ?? '#C8D1E6';
}

export type EvidenceCheckResult = 'pass' | 'fail' | 'not_assessed';

/** Glyph, colour and spoken label per check result: never colour alone. */
export const CHECK_MARK: Record<EvidenceCheckResult, { glyph: string; color: string; label: string }> = {
  pass: { glyph: '✓', color: '#7CF0B8', label: 'Holds' },
  fail: { glyph: '✕', color: '#FFB27A', label: 'Does not hold' },
  not_assessed: { glyph: '–', color: '#93A0BF', label: 'Not assessed' },
};

/** "5 of 7 assessed checks hold · 2 not assessed". */
export function tallyText(t: { pass: number; assessed: number; total: number }): string {
  const na = t.total - t.assessed;
  return `${t.pass} of ${t.assessed} assessed check${t.assessed === 1 ? '' : 's'} hold${na > 0 ? ` · ${na} not assessed` : ''}`;
}

type SideLike = { status: 'record' | 'live'; open: boolean } | { status: 'none' };

/**
 * Which side the panel opens on: the caller's choice when given, else the
 * side with an open record, else a side with anything to show, else bullish.
 */
export function preferredSide(sides: { bull: SideLike; bear: SideLike }, wanted: BoardSide | null): BoardSide {
  if (wanted) return wanted;
  const open = (s: SideLike) => s.status !== 'none' && s.open;
  if (open(sides.bull)) return 'bull';
  if (open(sides.bear)) return 'bear';
  if (sides.bull.status !== 'none') return 'bull';
  if (sides.bear.status !== 'none') return 'bear';
  return 'bull';
}

/**
 * The panel's closing note, as the M4 spec words it. It names what the panel
 * never does, so it is the one text on the panel exempt from the wording rules.
 */
export const EVIDENCE_DISCLAIMER =
  "This record describes price structure. It never tells you what to buy or sell. Sentinel's agents test their own analysis with simulated paper trades to learn; those trades never reach a broker and are not shown here. No confidence score is shown: it is not calibrated. Research only, not investment advice.";
