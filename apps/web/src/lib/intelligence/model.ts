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
 * The rail, in the design's order. BANKEX and NIFTY MIDCAP SELECT are not in
 * the instrument map (Audit board §3), so they are shown disabled with the
 * reason rather than left out or given a made-up price.
 */
export const RAIL_MARKETS: RailMarket[] = [
  { symbol: 'NIFTY', label: 'NIFTY 50', kind: 'IDX' },
  { symbol: 'BANKNIFTY', label: 'BANKNIFTY', kind: 'IDX' },
  { symbol: 'FINNIFTY', label: 'FINNIFTY', kind: 'IDX' },
  { symbol: 'SENSEX', label: 'SENSEX', kind: 'IDX' },
  { symbol: 'BANKEX', label: 'BANKEX', kind: 'IDX', disabledReason: "Not in StartOva's instrument map yet. Add it before Sentinel can analyse it." },
  { symbol: 'MIDCPNIFTY', label: 'MIDCAP SELECT', kind: 'IDX', disabledReason: "Not in StartOva's instrument map yet. Add it before Sentinel can analyse it." },
  { symbol: 'GOLD', label: 'GOLD', kind: 'MCX' },
  { symbol: 'SILVER', label: 'SILVER', kind: 'MCX' },
  { symbol: 'CRUDEOIL', label: 'CRUDEOIL', kind: 'MCX' },
  { symbol: 'NATURALGAS', label: 'NATURALGAS', kind: 'MCX' },
  { symbol: 'COPPER', label: 'COPPER', kind: 'MCX' },
];

export const QUOTED_SYMBOLS = RAIL_MARKETS.filter((m) => !m.disabledReason).map((m) => m.symbol);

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
