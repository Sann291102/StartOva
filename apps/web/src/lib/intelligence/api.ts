'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { fetchQuotes, type LiveQuote } from '@/lib/marketData';
import type { ChartEventsResponse } from './chart';
import { liveInterval, liveState } from './live';

/**
 * Data hooks for the StartOva Intelligence screen.
 *
 * Every number on the screen comes from one of these, and each one comes from
 * a real API route. When a route fails, the hook says so (`isError`) and the
 * panel shows "unavailable"; nothing here substitutes a sample value.
 */

export type AgentRunState = 'idle' | 'running' | 'error';

/** Mirrors `WorkstationAgent` in services/api/src/workstation/workstation.service.ts. */
export interface WorkstationAgent {
  system: 'intelligence' | 'sentinel' | 'autonomous';
  name: string;
  label: string;
  role: string;
  /** From the agent catalog: what the agent reads and produces. */
  inputs: string[];
  outputs: string[];
  state: AgentRunState;
  /** One word, decided on the server and the same in the console. */
  word: 'working' | 'idle' | 'late' | 'failed' | 'off' | 'silent';
  wordLabel: string;
  lastSeen: string | null;
  detail: string | null;
  transitions24h: number;
  runs24h: number;
  errors24h: number;
}

/** Mirrors `WorkstationRun`. */
export interface WorkstationRun {
  runId: string;
  system: string;
  trigger: string;
  symbol: string | null;
  agentsRan: string[];
  status: 'running' | 'ok' | 'error';
  failed: boolean;
  surfaced: boolean;
  durationMs: number | null;
  startedAt: string;
  finishedAt: string | null;
  own: boolean;
}

/** Mirrors `WorkstationCore`. */
export interface WorkstationCore {
  runsToday: number;
  failedToday: number;
  lastRunAt: string | null;
  lastOkAt: string | null;
  since: string;
}

// ---------------------------------------------------------------- milestone 2

/** Mirrors `EvidenceCheck` in services/api/src/workstation/market-intel.ts. */
export interface EvidenceCheck {
  key: 'prev-close' | 'relative' | 'open' | 'range';
  label: string;
  met: boolean | null;
  value: string;
}

/** Mirrors `StrengthRow`. No level, quantity or instruction: evidence only (ADR-002). */
export interface StrengthRow {
  rank: number;
  symbol: string;
  name: string;
  ltp: number;
  changePct: number;
  relativePct: number | null;
  relativePercentile: number;
  rangePosition: number | null;
  fromOpenPct: number;
  volume: number | null;
  evidence: EvidenceCheck[];
  evidenceMet: number;
  evidenceTotal: number;
  state: { key: string; label: string };
  score: number;
  components: { relative: number; range: number | null; fromOpen: number };
  inputs: { previousClose: number; open: number; high: number; low: number; ltp: number; session: string; updatedAt: string | null };
  /** Milestone 3: structure evidence from the latest closed-candle scan, or why there is none. */
  structure?: RowStructure;
}

/** Structure evidence for one row (milestone 3). Describes the chart; never a level to act on. */
export type RowStructure =
  | {
      status: 'ok';
      vwap: boolean | null;
      ob: 'none' | 'fresh' | 'touched';
      bos: boolean;
      fvg: 'none' | 'open' | 'filled';
      sweep: boolean;
      retest: 0 | 1 | 2;
      state: { key: string; label: string };
      working: string[];
      lastClosedAt: string;
      scannedAt: string;
      stale: boolean;
      /** Sector, relative volume and higher-timeframe trend read with the structure. Absent on older API builds. */
      context?: RowContext;
    }
  | { status: 'unavailable'; reason: string };

/** Mirrors `RowContext` in services/api/src/workstation/structure-view.ts. */
export interface RowContext {
  sector: string | null;
  rvol: number | null;
  rvolSessions: number | null;
  tf15: 'up' | 'down' | null;
  tf1h: 'up' | 'down' | null;
}

/** One headline index's structure for the market brief: both sides, read like a board row. */
export interface IndexStructure {
  symbol: string;
  bull: RowStructure;
  bear: RowStructure;
}

export interface StrengthBoard {
  side: 'bull' | 'bear';
  candidates: number;
  fullEvidence: number;
  /** Rows cut to the top 25, or null when every candidate is listed (`rows=all`). Absent on older API builds. */
  limit?: number | null;
  rows: StrengthRow[];
}

export interface StrengthIndex {
  symbol: string;
  name: string;
  ltp: number | null;
  changePct: number | null;
  rangePosition: number | null;
  relativePct: number | null;
  session: string | null;
  updatedAt: string | null;
}

export interface MarketIntelOk {
  status: 'ok';
  rulesVersion: string;
  source: string;
  snapshotAt: string;
  session: string;
  sessionLive: boolean;
  marketOpen: boolean;
  stale: boolean;
  newestTickAt: string | null;
  universe: { name: string; total: number; ranked: number; excluded: Record<string, number> };
  benchmark: StrengthIndex | null;
  breadth: {
    advancing: number;
    declining: number;
    unchanged: number;
    adRatio: number | null;
    aboveOpen: number;
    belowOpen: number;
    nearHigh: number;
    nearLow: number;
    medianChangePct: number | null;
    label: string;
    distribution: { from: number; to: number; count: number }[];
  };
  sectors: StrengthIndex[];
  indices: StrengthIndex[];
  boards: { bull: StrengthBoard; bear: StrengthBoard };
  stages: { scanned: number; bullCandidates: number; bearCandidates: number; fullEvidenceBull: number; fullEvidenceBear: number };
  unavailable: { what: string; needs: string }[];
  /** Milestone 3 scan summary; absent from older APIs. */
  structure?: { enabled: boolean; rulesVersion: string; lastScanAt: string | null; withEvidence: number };
  /** Structure of the headline indices (both sides), from the same closed-candle scan. Never carries a price. */
  indexStructure?: IndexStructure[];
}

/** Mirrors `MarketIntel`: an honest snapshot, or the reason there is none. */
export type MarketIntel =
  | MarketIntelOk
  | { status: 'unavailable'; reason: 'feed_unreachable' | 'no_ranked_universe'; snapshotAt: string; rulesVersion: string }
  | { status: 'disabled'; reason: 'display_not_permitted'; rulesVersion: string };

export const intelligenceKeys = {
  market: (rows: 'top' | 'all' = 'top') => ['intelligence', 'market', rows] as const,
  stage: ['intelligence', 'stage'] as const,
  stageCandles: (symbols: string) => ['intelligence', 'stage-candles', symbols] as const,
  motion: ['intelligence', 'motion'] as const,
  calm: ['intelligence', 'motion-calm'] as const,
  pipeline: ['intelligence', 'pipeline'] as const,
  agents: ['intelligence', 'agents'] as const,
  core: ['intelligence', 'core'] as const,
  activity: (f: ActivityFilter) => ['intelligence', 'activity', f.system, f.agent ?? '', f.symbol ?? '', f.limit ?? 25] as const,
  quotes: (symbols: string) => ['intelligence', 'quotes', symbols] as const,
  evidence: (symbol: string) => ['intelligence', 'evidence', symbol] as const,
  pins: ['intelligence', 'pins'] as const,
  chart: (symbol: string) => ['intelligence', 'chart', symbol] as const,
  decisions: ['intelligence', 'decisions'] as const,
  agentDetail: (system: string, name: string) => ['intelligence', 'agent', system, name] as const,
};

/** Agent states change within seconds while a pass runs; 10 s matches the Sentinel workspace's own cadence. */
const AGENT_POLL_MS = 10_000;
const QUOTE_POLL_MS = 5_000;

/** `enabled`: false for a plan without the agents; the server would refuse. */
export function useWorkstationAgents(enabled = true) {
  return useQuery({
    enabled,
    queryKey: intelligenceKeys.agents,
    queryFn: () => api('/workstation/agents') as Promise<WorkstationAgent[]>,
    refetchInterval: liveInterval(AGENT_POLL_MS),
    retry: 1,
  });
}

export function useWorkstationCore() {
  return useQuery({
    queryKey: intelligenceKeys.core,
    queryFn: () => api('/workstation/core') as Promise<WorkstationCore>,
    refetchInterval: liveInterval(30_000),
    retry: 1,
  });
}

/**
 * Filters for `GET /workstation/activity`. `agent` and `symbol` are checked
 * again on the server; with either set the server reads the last 24 h only.
 */
export interface ActivityFilter {
  system: 'all' | 'intelligence' | 'sentinel' | 'autonomous';
  agent?: string;
  symbol?: string;
  limit?: number;
}

export function useWorkstationActivity(filter: ActivityFilter) {
  return useInfiniteQuery({
    queryKey: intelligenceKeys.activity(filter),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(filter.limit ?? 25) });
      if (filter.system !== 'all') params.set('system', filter.system);
      if (filter.agent) params.set('agent', filter.agent);
      if (filter.symbol) params.set('symbol', filter.symbol);
      if (pageParam) params.set('cursor', pageParam);
      return api(`/workstation/activity?${params}`) as Promise<{ items: WorkstationRun[]; nextCursor: string | null }>;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: liveInterval(15_000),
    retry: 1,
  });
}

export function useRailQuotes(symbols: string[]) {
  const key = symbols.join(',');
  return useQuery({
    queryKey: intelligenceKeys.quotes(key),
    queryFn: () => fetchQuotes(symbols) as Promise<LiveQuote[]>,
    refetchInterval: QUOTE_POLL_MS,
    retry: 1,
    enabled: symbols.length > 0,
  });
}

/** Breadth, sectors and both strength boards come from ONE server snapshot, so they always agree. */
export const MARKET_POLL_MS = 10_000;

/**
 * `rows: 'all'` lists every candidate on both boards (same ranks as the top
 * 25); the screen asks for it only while someone is searching or has chosen
 * "Show all", so the usual poll stays small.
 */
export function useWorkstationMarket(rows: 'top' | 'all' = 'top') {
  return useQuery({
    queryKey: intelligenceKeys.market(rows),
    queryFn: () => api(rows === 'all' ? '/workstation/market?rows=all' : '/workstation/market') as Promise<MarketIntel>,
    refetchInterval: liveInterval(MARKET_POLL_MS),
    retry: 1,
    placeholderData: (prev) => prev,
  });
}

// ------------------------------------------------------------ pipeline

/** Mirrors `PipelineView` in services/api/src/workstation/workstation.service.ts. */
export type StageKey = 'market_scan' | 'market_structure' | 'zone_detect' | 'liquidity' | 'timeframes' | 'setup' | 'risk' | 'decision';

export interface PipelineStageState {
  n: string;
  key: StageKey;
  count: number;
  of: number | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface PipelineRun {
  runId: string;
  trigger: string;
  status: 'running' | 'ok' | 'error' | 'credential' | 'abandoned';
  marketOpen: boolean;
  candleAt: string | null;
  stage: StageKey | null;
  stages: PipelineStageState[];
  outcome: { setups: number; waiting: number; retesting: number; ready: number; invalidatedToday: number } | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface PipelineView {
  status: 'ok' | 'unavailable';
  stages: Array<{ n: string; key: StageKey; label: string; counts: string; agents: string[] }>;
  latest: PipelineRun | null;
  lastOk: PipelineRun | null;
  history: Array<{ runId: string; status: PipelineRun['status']; startedAt: string; finishedAt: string | null; read: number; setups: number | null }>;
}

/** While a pass runs its counts move every few seconds; between passes nothing changes for minutes. */
export const PIPELINE_POLL_RUNNING_MS = 3_000;
export const PIPELINE_POLL_IDLE_MS = 15_000;

export function usePipeline() {
  return useQuery({
    queryKey: intelligenceKeys.pipeline,
    queryFn: () => api('/workstation/pipeline') as Promise<PipelineView>,
    // While live, each stage change arrives as a notice; polling is only the safety net.
    refetchInterval: (q) =>
      liveState().status === 'live'
        ? 60_000
        : q.state.data?.latest?.status === 'running'
          ? PIPELINE_POLL_RUNNING_MS
          : PIPELINE_POLL_IDLE_MS,
    retry: 1,
  });
}

// ------------------------------------------------------------ milestone 4

export type RecordState = 'watching' | 'waiting_retest' | 'retest_in_progress' | 'invalidated';
export type CheckResult = 'pass' | 'fail' | 'not_assessed';

export interface RecordCheck {
  key: string;
  label: string;
  result: CheckResult;
  detail: string;
}

/** Mirrors `Consensus` in services/api/src/workstation/pipeline-run.ts. */
export interface AgentVote {
  agent: string;
  check: string;
  label: string;
  vote: 'agree' | 'disagree' | 'abstain';
  detail: string;
}

export interface Consensus {
  votes: AgentVote[];
  agree: number;
  disagree: number;
  abstain: number;
  /** Share of the agents that voted which agree, 0–100. Not a probability. */
  agreementPct: number | null;
}

/** Mirrors `GateView` in services/api/src/workstation/decisions.ts. */
export interface GateView {
  held: number;
  of: number;
  allHeld: boolean;
  blocking: Array<{ key: string; label: string; agent: string; result: CheckResult; detail: string }>;
}

export type DecisionStage = 'setup' | 'risk' | 'decision';

/** Mirrors `DecisionRow` in services/api/src/workstation/decisions.ts. */
export interface DecisionRow {
  symbol: string;
  side: 'bull' | 'bear';
  sector: string | null;
  state: 'waiting_retest' | 'retest_in_progress';
  stateLabel: string;
  stage: DecisionStage;
  stageLabel: string;
  gate: { held: number; of: number; blocking: Array<{ key: string; label: string; agent: string; result: CheckResult }> };
  votes: { agree: number; disagree: number; abstain: number };
}

/** Mirrors `WorkstationDecisions` in services/api/src/workstation/workstation.service.ts. */
export interface WorkstationDecisions {
  status: 'ok' | 'no_pass' | 'not_recorded' | 'unavailable';
  pass: { runId: string; candleAt: string | null; finishedAt: string | null } | null;
  counts: { setups: number; risk: number; ready: number; heldBackBy: Array<{ key: string; label: string; count: number }> } | null;
  rows: DecisionRow[];
}

/** A finished pass changes the list at most once per closed candle. */
export const DECISIONS_POLL_MS = 30_000;

export function useDecisions() {
  return useQuery({
    queryKey: intelligenceKeys.decisions,
    queryFn: () => api('/workstation/decisions') as Promise<WorkstationDecisions>,
    refetchInterval: liveInterval(DECISIONS_POLL_MS),
    retry: 1,
  });
}

/** Mirrors `WorkstationAgentDetail` in services/api/src/workstation/workstation.service.ts. */
export interface WorkstationAgentDetail {
  system: WorkstationAgent['system'];
  name: string;
  label: string;
  role: string;
  inputs: string[];
  outputs: string[];
  kind: string;
  schedule: { cadenceMs: number | null; trigger: string | null; sessionBound: boolean };
  produces: string | null;
  inSession: boolean;
  health: {
    status: 'reporting' | 'failing' | 'overdue' | 'quiet';
    statusLabel: string;
    runs24h: number;
    ok24h: number;
    failed24h: number;
    running: number;
    lastRunAt: string | null;
    lastOkAt: string | null;
    lastFailedAt: string | null;
    medianMs: number | null;
  };
  findings: Array<{ at: string; state: 'working' | 'done'; detail: string }>;
  /** This agent's report lines exist only for the owner and admins. */
  findingsWithheld: boolean;
  /** Admins only, Trader CEO only: what each verdict led to. */
  afterVerdict: Array<{ at: string; symbol: string; verdict: string; stage: string; label: string; contract: string | null; reason: string | null }> | null;
  votes: {
    setups: number;
    agree: number;
    disagree: number;
    abstain: number;
    byCheck: Array<{ check: string; label: string; gating: boolean; agree: number; disagree: number; abstain: number }>;
    pass: { runId: string; candleAt: string | null; finishedAt: string | null };
  } | null;
}

export function useAgentDetail(system: WorkstationAgent['system'] | null, name: string | null) {
  return useQuery({
    queryKey: intelligenceKeys.agentDetail(system ?? '', name ?? ''),
    queryFn: () => api(`/workstation/agents/${encodeURIComponent(system ?? '')}/${encodeURIComponent(name ?? '')}`) as Promise<WorkstationAgentDetail>,
    enabled: !!system && !!name,
    refetchInterval: liveInterval(AGENT_POLL_MS * 3),
    retry: 1,
  });
}

export interface EvidenceHistoryItem {
  seq: number;
  state: RecordState;
  stateLabel: string;
  prevState: RecordState | null;
  reasonCode: string;
  reasonLabel: string;
  at: string;
  candleAt: string;
}

/** Mirrors `EvidenceSide` in services/api/src/workstation/evidence-record.service.ts. */
export type EvidenceSide =
  | {
      status: 'record' | 'live';
      open: boolean;
      state: RecordState;
      stateLabel: string;
      step: number;
      summary: string;
      tally: { pass: number; assessed: number; total: number };
      checks: RecordCheck[];
      /** The checks as agent votes. Absent on older API builds. */
      consensus?: Consensus;
      /** The gating checks: how many hold, which hold the record back. Absent on older API builds. */
      gate?: GateView;
      /** When the checks were assessed, and on which closed candle. Absent on older API builds. */
      assessedAt?: string | null;
      candleAt?: string | null;
      moveOn: string[];
      invalidate: string[];
      since: string | null;
      history: EvidenceHistoryItem[];
    }
  | { status: 'none'; reason: 'opposing_bos' | 'no_structure' | 'too_few_candles' | 'not_scanned' | 'old_rules'; note: string };

export type EvidenceResponse =
  | {
      status: 'ok';
      symbol: string;
      ruleVersion: string;
      freshness: { lastCandleAt: string | null; scannedAt: string | null; stale: boolean; staleSince: string | null; unreadable: boolean };
      sides: { bull: EvidenceSide; bear: EvidenceSide };
      context: {
        available: boolean;
        sessionLive: boolean;
        breadth: { label: string; advancing: number; declining: number } | null;
        board: { bull: number | null; bear: number | null; size: number } | null;
      };
    }
  | { status: 'disabled'; reason: 'display_not_permitted' };

export interface PinList {
  pins: { symbol: string; pinnedAt: string }[];
  max: number;
}

/** Records change at most once per closed 5-minute candle; 30 s keeps the panel within a candle. */
export const EVIDENCE_POLL_MS = 30_000;

export function useEvidence(symbol: string | null) {
  return useQuery({
    queryKey: intelligenceKeys.evidence(symbol ?? ''),
    queryFn: () => api(`/workstation/evidence/${encodeURIComponent(symbol ?? '')}`) as Promise<EvidenceResponse>,
    enabled: !!symbol,
    refetchInterval: liveInterval(EVIDENCE_POLL_MS),
    retry: 1,
  });
}

export function usePins() {
  return useQuery({
    queryKey: intelligenceKeys.pins,
    queryFn: () => api('/workstation/pins') as Promise<PinList>,
    retry: 1,
  });
}

/** Pin or unpin a symbol on the caller's own watch. */
export function useTogglePin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ symbol, pinned }: { symbol: string; pinned: boolean }) =>
      api(`/workstation/pins/${encodeURIComponent(symbol)}`, { method: pinned ? 'DELETE' : 'PUT' }) as Promise<PinList>,
    onSuccess: (list) => client.setQueryData(intelligenceKeys.pins, list),
  });
}

// ---------------------------------------------------------------- milestone 5

/** Markers change at most once per closed 5-minute candle (the scan's cadence). */
export const CHART_EVENTS_POLL_MS = 60_000;

/** Chart markers for one symbol: times, kinds and words only, never a price. */
export function useChartEvents(symbol: string | null) {
  return useQuery({
    queryKey: intelligenceKeys.chart(symbol ?? ''),
    queryFn: () => api(`/workstation/chart/${encodeURIComponent(symbol ?? '')}`) as Promise<ChartEventsResponse>,
    enabled: !!symbol,
    refetchInterval: liveInterval(CHART_EVENTS_POLL_MS),
    retry: 1,
  });
}

// ---------------------------------------------------------------- milestone 5, phase 3

/** Mirrors `IntelligenceAccessService.mine` in services/api/src/workstation. */
export interface IntelligenceAccess {
  allowed: boolean;
  reason: 'admin_grant' | 'admin_revoked' | 'sentinel' | 'addon_plan' | 'existing_sentinel' | 'addon_required' | 'no_sentinel';
  gate: 'on' | 'off';
  until: string | null;
  text: string;
  /** The agents are open too: from Gold up. */
  agents: boolean;
  /** All of it is theirs without a pass (an earlier plan, or given by StartOva): there is nothing to buy. */
  included: boolean;
  /** The add-on is not on sale yet. */
  checkout: 'not_available';
}

/** The caller's own access decision; the API enforces the same rule on every /workstation route. */
export function useIntelligenceAccess(enabled: boolean) {
  return useQuery({
    queryKey: ['intelligence', 'access'] as const,
    queryFn: () => api('/workstation/access') as Promise<IntelligenceAccess>,
    enabled,
    staleTime: 60_000,
    retry: 1,
  });
}

// ------------------------------------------------- milestone 5, phase 4

/** Mirrors `PaperAutopilotService.status` (services/api/src/paper-autopilot). Fixed words and counts only. */
export interface AutopilotMandate {
  capitalAllocationPct: number;
  riskPerTradePct: number;
  maxOpenPositions: number;
  maxOrdersPerDay: number;
  maxLossPerDay: number;
}

export interface AutopilotStatus {
  available: true;
  paperOnly: true;
  terms: { version: string; text: string[] };
  access: { allowed: boolean; reason: string; text: string };
  consent: { given: boolean; at: string | null; current: boolean };
  mandate: AutopilotMandate | null;
  defaults: AutopilotMandate;
  bounds: Record<keyof AutopilotMandate, { min: number; max: number; step: number }>;
  running: boolean;
  platformOpen: boolean;
  pass: { word: string; text: string; at: string | null };
  today: { paperTradesOpened: number; openPaperTrades: number };
}

const AUTOPILOT_KEY = ['intelligence', 'paper-autopilot'] as const;

/**
 * The caller's paper autopilot. Null while the feature is switched off for
 * the platform (the API answers 404): the panel then does not render at all.
 */
export function usePaperAutopilot() {
  return useQuery({
    queryKey: AUTOPILOT_KEY,
    queryFn: async () => {
      try {
        return (await api('/paper-autopilot')) as AutopilotStatus;
      } catch (err) {
        if ((err as { status?: number }).status === 404) return null;
        throw err;
      }
    },
    refetchInterval: 60_000,
    retry: 1,
  });
}

type AutopilotAction =
  | { kind: 'consent'; termsVersion: string }
  | { kind: 'limits'; mandate: AutopilotMandate }
  | { kind: 'start' }
  | { kind: 'pause' }
  | { kind: 'withdraw' };

/** Every change to the caller's own autopilot. The status is re-read afterwards. */
export function usePaperAutopilotAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (a: AutopilotAction) => {
      switch (a.kind) {
        case 'consent':
          return api('/paper-autopilot/consent', { method: 'POST', body: JSON.stringify({ termsVersion: a.termsVersion }) });
        case 'limits':
          return api('/paper-autopilot/limits', { method: 'PUT', body: JSON.stringify(a.mandate) });
        default:
          return api(`/paper-autopilot/${a.kind}`, { method: 'POST' });
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey: AUTOPILOT_KEY }),
  });
}
