'use client';

/**
 * Client-side admin API.
 *
 * All calls go to /api/proxy/* — the Next.js Route Handlers that attach the
 * operator token server-side and forward to services/api/admin/*. The raw
 * ADMIN_API_TOKEN is never in the browser; the session cookie is the auth
 * signal the proxy checks before forwarding.
 *
 * This module mirrors the interface of apps/web/src/lib/admin/api.ts so page
 * components transplanted from apps/web need only a single import-path change.
 */

import type { BroadcastRecipients } from './broadcast';

/** Said to the whole page when the server no longer knows this session. */
export const SIGNED_OUT = 'startova-admin-signed-out';

export class AdminApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
  }
}

export async function adminApi<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });

  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event(SIGNED_OUT));
    const body = await res.json().catch(() => ({}));
    throw new AdminApiError(
      (body as { message?: string }).message || `Request failed (${res.status})`,
      res.status,
    );
  }
  // An answer of nothing is an answer: the server sends no text for null.
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

/**
 * Subscribe to the live agent SSE stream.
 *
 * EventSource sends cookies automatically for same-origin requests, so the
 * session cookie flows to /api/stream without any extra credentials. The Route
 * Handler there checks the cookie and proxies to services/api with the operator
 * token — the token never touches the browser.
 */
export interface SessionFrame {
  sessionDate: string;
  state: string;
  preOpenSubPhase?: string | null;
  reason: string;
  at: number;
}

export function subscribeToAgentStream(handlers: {
  onActivity?: (event: AgentActivityFrame) => void;
  onRun?: (event: AgentRunFrame) => void;
  onAi?: (event: AiCallFrame) => void;
  onSession?: (event: SessionFrame) => void;
  onOpen?: () => void;
  onError?: () => void;
}): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const source = new EventSource('/api/stream');
  source.onopen = () => handlers.onOpen?.();
  source.onerror = () => handlers.onError?.();

  const on = <T,>(name: string, fn?: (e: T) => void) => {
    if (!fn) return;
    source.addEventListener(name, (e) => {
      try { fn(JSON.parse((e as MessageEvent).data) as T); } catch { /* ignore */ }
    });
  };

  on<AgentActivityFrame>('activity', handlers.onActivity);
  on<AgentRunFrame>('run', handlers.onRun);
  on<AiCallFrame>('ai', handlers.onAi);
  on<SessionFrame>('session', handlers.onSession);

  return () => source.close();
}

export function subscribeToChanges(
  onChange: (ev: ActivityEvent) => void,
  handlers: { onOpen?: () => void; onError?: () => void } = {},
): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const source = new EventSource('/api/stream/knowledge');
  source.onopen = () => handlers.onOpen?.();
  source.addEventListener('change', (e) => {
    try { onChange(JSON.parse((e as MessageEvent).data) as ActivityEvent); } catch { /* ignore */ }
  });
  source.onerror = () => handlers.onError?.();
  return () => source.close();
}

// ---------------------------------------------------------------------------
// Wire shapes — mirror services/api admin contracts
// ---------------------------------------------------------------------------

export type AgentState = 'queued' | 'thinking' | 'sending' | 'receiving' | 'done' | 'error' | 'idle';

export interface AgentActivityFrame { id?: string; runId: string; system: string; agent: string; state: AgentState; peer?: string; detail?: string; durationMs?: number; at: number; }
export interface AgentRunFrame { phase: 'start' | 'end'; runId: string; system: string; trigger?: string; symbol?: string; status?: 'ok' | 'error'; surfaced?: boolean; confidence?: number; durationMs?: number; at: number; }
export interface AiCallFrame { system: string; agent: string; provider: string; model: string; latencyMs: number; costUsd: number; status: string; }
export interface AgentNode { name: string; label: string; role: string; state: AgentState; peer: string | null; detail: string | null; lastSeen: string | null; transitions24h: number; }
export interface Overview { windowHours: number; api: { total: number; errors: number; errorRate: number; avgLatencyMs: number }; ai: { calls: number; errors: number; costUsd: number; promptTokens: number; completionTokens: number }; agents: { runs: number; surfaced: number; silentRate: number }; orders: { total: number; rejected: number; trades: number }; users: { total: number; new: number }; }
export interface ApiCallRow { id: string; requestId: string; method: string; path: string; statusCode: number; durationMs: number; userId: string | null; ip: string | null; error: string | null; createdAt: string; user: { email: string } | null; }
export interface AiCallRow { id: string; requestId: string | null; system: string; agent: string; provider: string; model: string; tier: string | null; promptTokens: number; completionTokens: number; costUsd: number; latencyMs: number; status: string; error: string | null; createdAt: string; }
export interface AgentSummaryRow { system: string; agent: string; calls: number; costUsd: number; promptTokens: number; completionTokens: number; avgLatencyMs: number; maxLatencyMs: number; failures: number; }
/** One AgentActivity row, as `GET /admin/agents/runs/:runId` returns it. */
export interface AgentActivityRow { id: string; runId: string; system: string; agent: string; state: AgentState; peer: string | null; detail: string | null; durationMs: number | null; createdAt: string; }
export interface RunActivity { run: RunRow | null; activity: AgentActivityRow[]; aiCalls: unknown[]; }
/** One end-of-session review written by the daily learning cycle. */
export interface LearningCycleRow { id: string; sessionDate: string; profileId: string; agent: string; tradesAnalysed: number; wins: number; losses: number; rejectedSetups: number; createdAt: string; }
export interface LearningImprovementRow { id: string; status: string; profileId: string; createdAt: string; [key: string]: unknown; }
export interface RunRow { runId: string; system: string; trigger: string; symbol: string | null; status: string; surfaced: boolean; confidence: number | null; agentsRan: string[]; durationMs: number | null; startedAt: string; error: string | null; }
// ---- Agent Trading Laboratory (Phase 0) ------------------------------------
// Every shape here is a READ. There is no command type because Phase 0 has no
// command surface — the Lab observes and records; Phase 1 adds typed commands.
export type LabState = 'RUNNING' | 'WAITING' | 'STOPPED';
export type LabEventKind =
  | 'LAB_STARTED' | 'LAB_STOPPED' | 'HEALTH_DEGRADED' | 'HEALTH_RECOVERED'
  | 'SESSION_OPENED' | 'SESSION_CLOSED' | 'OBSERVING' | 'OBSERVATION_SKIPPED'
  | 'SETUP_CANDIDATE' | 'SETUP_REJECTED' | 'STRATEGY_SELECTED' | 'TRADE_PROPOSAL'
  | 'RISK_ASSESSMENT' | 'EXECUTION_RESULT' | 'SETUP_WEAKENING' | 'SETUP_INVALIDATED'
  | 'TRADE_OUTCOME' | 'POST_TRADE_ANALYSIS' | 'LEARNING_CANDIDATE'
  | 'KILL_SWITCH' | 'COMMAND_ACCEPTED' | 'COMMAND_REJECTED';

export interface LabDependency { name: string; status: 'ok' | 'degraded' | 'unavailable'; detail: string; latencyMs?: number }
export interface LabHealth {
  state: LabState;
  canObserve: boolean;
  /** False for the whole of Phase 0 — there is no execution path yet. */
  canExecute: boolean;
  dependencies: LabDependency[];
  session: { open: boolean; reason: string };
  blockedBy: string[];
  checkedAt: string;
}
export interface LabProfileRow {
  id: string; name: string; symbol: string; agent: string;
  strategyId: string | null; strategyName: string | null;
  minConfidence: number; labTimeframe: string | null;
  /** The ORDER-PLACING switch, distinct from lab observation. */
  enabled: boolean; environment: string; accountScope: string;
}
export interface LabEventRow {
  id: string; kind: LabEventKind; severity: 'INFO' | 'WARN' | 'ERROR';
  at: string; recordedAt: string;
  symbol: string | null; timeframe: string | null;
  actor: string; summary: string;
  detail: Record<string, unknown> | null;
  dataAvailability: {
    sources?: { name: string; status: string; detail: string }[];
    barAgeSeconds?: number | null; absent?: string[];
    sufficient?: boolean; insufficientReason?: string | null;
  } | null;
  profileId: string | null;
  profile: { id: string; name: string; symbol: string } | null;
}
export interface LabEventSummaryRow { kind: LabEventKind; count: number; lastAt: string | null }

export interface OrderRow { id: string; status: string; side: string; type: string; quantity: number; filledQuantity: number; price: string | null; avgFillPrice: string | null; rejectReason: string | null; placedAt: string; user: { id: string; email: string } | null; instrument: { symbol: string; displayName: string; type: string } | null; executionIntentId: string | null; executionIntent: OrderExecutionIntent | null; exitOfIntentId: string | null; exitOfIntent: OrderExitOfIntent | null; placedByAgent?: string | null; agentName?: string | null; correlationId?: string | null; autonomousTradeId?: string | null; autonomousSetupName?: string | null; }

// ---- Sentinel paper execution ---------------------------------------------
// `executionIntent` is non-null on exactly the orders the execution loop
// produced. Its presence — not the account's email, not a naming convention —
// is what makes an order agent-generated.
export interface OrderExecutionIntent { id: string; agent: string; symbol: string; optionType: string; bias: string; strike: string; confidence: number; status: string; environment: string; strategyName: string | null; profile: { name: string }; outcome: { result: string; realizedPnl: string } | null; }
/**
 * Set on an order that CLOSED an agent position — the square-off's link back to
 * the decision it ended. An order carries one or the other, never both: the
 * entry link is @unique upstream and holds the submission, so the exit needs
 * its own column. Without reading this the console filed every agent exit as a
 * human's order.
 */
export interface OrderExitOfIntent { id: string; agent: string; symbol: string; optionType: string; strike: string; status: string; environment: string; profile: { name: string }; }
export type ExecutionAccountScope = 'SYSTEM_PAPER' | 'USER_PAPER';
export interface ExecutionProfileAccount { id: string; email: string; agentPaperTradingEnabled: boolean; agentPaperTradingEnabledAt: string | null; agentPaperTradingGrantedBy: string | null; }
export interface ExecutionProfileRow { id: string; name: string; agent: string; symbol: string; strategyId: string | null; strategyName: string | null; environment: string; accountScope: ExecutionAccountScope; enabled: boolean; account: ExecutionProfileAccount; wallet: { startingBalance: number; cashBalance: number; marginUsed: number; realizedPnl: number } | null; policy: { lots: number; productType: string; orderType: string; minConfidence: number; maxOpenPositions: number; maxOrdersPerDay: number; maxLossPerDay: number; squareOffMinute: number }; openPositions: number; intentsToday: number; intentsTotal: number; }
/** A StartOva account a USER_PAPER profile may target. Carries no credential. */
export interface ExecutionAccountRow { id: string; email: string; country: string; createdAt: string; agentPaperTradingEnabled: boolean; agentPaperTradingEnabledAt: string | null; agentPaperTradingGrantedBy: string | null; wallet: { startingBalance: number; cashBalance: number; marginUsed: number; realizedPnl: number } | null; orders: number; positions: number; boundProfiles: number; }
export interface AccountCheck { id: string; label: string; passed: boolean; detail: string; }
export interface ExecutionAuthorization { profileId: string; profileName: string; authorized: boolean; checks: AccountCheck[]; reason: string | null; }
export interface ExecutionCandidateRow { role: 'ITM' | 'ATM' | 'OTM'; strike: number; tradable: boolean; selected: boolean; }
export interface ExecutionIntentRow { id: string; decidedAt: string; status: string; environment: string; profileName: string; agent: string; symbol: string; contractSymbol: string; optionType: string; bias: string; strike: number; side: string; quantity: number; confidence: number; strategyName: string | null; sentinelRunId: string | null; rejectReason: string | null; order: { id: string; status: string; filledQuantity: number; avgFillPrice: number | null; rejectReason: string | null } | null; outcome: { result: string; realizedPnl: number; exitReason: string; holdingSeconds: number | null } | null; candidates: ExecutionCandidateRow[]; }
/**
 * Whether the loop is TICKING, as opposed to whether a profile is ARMED.
 *
 * `ExecutionStats.enabledProfiles` is a database count and cannot answer this:
 * the switch that decides whether anything runs is an env var inside the API
 * process, so an armed profile reads identically whether the loop evaluates it
 * every minute or has never started. This is the process's own live state.
 */
export interface ExecutionLoopStatus { enabled: boolean; intervalMs: number | null; reconcileMs: number | null; manageMs: number | null; isEvaluateLeader: boolean; isReconcileLeader: boolean; isManageLeader: boolean; evaluating: boolean; reconciling: boolean; managing: boolean; startedAt: string | null; lastEvaluateAt: string | null; lastReconcileAt: string | null; lastManageAt: string | null; lastManage: { evaluated: number; held: number; trailed: number; exited: number; errors: number } | null; }

// ---- Watching the agents work (2026-08-30) --------------------------------

/**
 * One position under active management, as the two-second loop last saw it.
 *
 * `effectiveStop` is the level an exit will actually trigger on — the wider of
 * the initial stop and the trail — computed server-side so the console cannot
 * display a different number from the one the manager acts on.
 *
 * `profileEnabled` is here because a DISARMED profile still manages an open
 * position. Disarming stops entries; it does not abandon what is already open,
 * and an operator needs to be able to see that state rather than infer it.
 */
export type AgentStatusWord = 'Active' | 'Monitoring' | 'Executing' | 'Completed' | 'Failed';
export type TradeStage = 'NOT_ACCEPTED' | 'PLANNED' | 'REFUSED' | 'APPROVED' | 'SUBMITTED' | 'OPEN' | 'CLOSED' | 'FAILED';
export interface AgentRef { id: string; name: string }

/** Mirrors `AgentTradesService.activity`. Every count is its own fact; a plan is never counted as a trade. */
export interface AgentActivity {
  at: string; hours: number;
  switches: { engineEnabled: boolean; paperExecutionEnabled: boolean; zonePaperExecution: boolean; ceoMode: string; entriesHalted: boolean; haltReason: string | null };
  funnel: { detected: number; planned: number; ceoTradeVerdicts: number; approved: number; submitted: number; filled: number; closed: number; refused: number; failed: number; openNow: number };
  agents: Array<{ id: string; name: string; status: AgentStatusWord | 'Off'; statusDetail: string; openPositions: number; armedProfiles: number; lastTradeAt: string | null }>;
  opportunities: Array<{
    id: string; path: 'brain' | 'intent'; at: string; symbol: string; contract: string | null; setup: string | null;
    stage: TradeStage; stageLabel: string; status: AgentStatusWord | null; ceoVerdict: string | null; reason: string | null; exitReason: string | null;
    orderId: string | null; tradeId: string | null;
    identifiedBy: AgentRef; authorizedBy: string; executedBy: AgentRef; managedBy: AgentRef;
  }>;
  skipped: Array<{ agent: string; agentName: string; checkId: string | null; label: string | null; count: number; lastAt: string | null; lastReason: string | null }>;
}

export interface LivePositionRow {
  /** Which executor holds it: the autonomous brain, or an execution intent (Sentinel, zone). */
  source: 'brain' | 'intent';
  positionId: string; intentId: string | null; profileName: string; agent: string; profileEnabled: boolean;
  agentName: string; status: AgentStatusWord; account: string | null; side: 'long' | 'short';
  identifiedBy: AgentRef; authorizedBy: string; executedBy: AgentRef; managedBy: AgentRef;
  /** Why it was traded, as recorded at the decision. */
  reason: string | null;
  symbol: string; contractSymbol: string; optionType: string | null; strike: number | null;
  /** PENDING is an order in flight, not a position. */
  state: 'OPEN' | 'EXITING' | 'CLOSED' | 'PENDING';
  strategyId: string | null; strategyName: string | null; strategyVersion: string | null;
  regime: string | null; indexDirection: string | null; confidence: number | null;
  quantity: number; entryPrice: number; entryAt: string;
  lastPrice: number | null; lastPriceAt: string | null; lastEvaluatedAt: string | null;
  stopPrice: number; targetPrice: number; trailPrice: number | null; trailSteps: number;
  effectiveStop: number; highWaterPrice: number; unrealizedPnl: number | null;
  exitReason: string | null; exitDetail: string | null;
  squareOffMinute: number | null; trailStepPoints: number | null;
  trailHistory: Array<{ from: number | null; to: number; at: string; reason: string }>;
}

/** What an agent decided on its last pass — including the passes that correctly did nothing. */
export interface AgentDecision { at: string; outcome: string; verdict: string | null; reason: string; checks: Array<{ id: string; label: string; passed: boolean; detail: string }>; }
export type AgentRow = ExecutionProfileRow & { lastDecision: AgentDecision | null };

/** One completed automated paper trade, in full. */
export interface JournalRow {
  id: string; intentId: string; agent: string; symbol: string;
  strategyId: string | null; strategyName: string | null; strategyVersion: string | null; regime: string | null;
  contractSymbol: string; optionType: string; strike: number; quantity: number;
  indexDirection: string | null; confidence: number;
  entryAt: string; exitAt: string | null; entryPrice: number; exitPrice: number | null;
  initialStop: number | null; initialTarget: number | null; finalTrail: number | null;
  trailHistory: unknown; exitReason: string; exitDetail: string | null; holdingSeconds: number | null;
  realizedPnl: number; charges: number; rMultiple: number | null; result: string;
  riskBudget: number | null; allocatedCapital: number | null;
  calibrationKey: string | null; calibrationVersion: number | null;
  evidence: unknown; confirmations: unknown; dataQuality: unknown; fillModel: unknown; riskPlan: unknown;
  rationale: string[];
}

/**
 * What one (agent, symbol, strategy, version, regime) bucket has learned.
 *
 * `confidenceAdjustment` is added to that bucket's ENTRY FLOOR, never to a
 * confidence score, and the server clamps the result at the platform's 70. So
 * a positive number makes this bucket harder to trade and a negative one can
 * only ever relax a profile that asked for MORE than 70 back toward it.
 */
// ---- Agent paper book (M4-B) ---------------------------------------------
// The zone agent's paper book. Every number is read from the execution tables;
// null means unknown and is shown as such, never as 0.
export interface ZoneTally {
  trades: number; wins: number; losses: number; scratches: number;
  netPnl: number; charges: number; winRate: number | null; avgR: number | null; smallSample: boolean;
}
export interface ZonePassEntry { symbol: string; side: 'bull' | 'bear'; outcome: string; intentId: string | null; reason: string }
export interface ZoneBookProfile {
  id: string; name: string; enabled: boolean; environment: string; productType: string;
  maxOpenPositions: number; riskPerTradePct: number | null; capitalAllocationPct: number | null;
  lastPass: { at: string; result: { outcome: string; reason: string; exits: number; candidates: number; entries: ZonePassEntry[] } } | null;
}
export interface ZoneOpenRow {
  positionId: string; intentId: string; profile: string; symbol: string; side: 'long' | 'short'; state: string;
  quantity: number; entryPrice: number | null; entryAt: string; stopPrice: number | null; targetPrice: number | null;
  lastPrice: number | null; lastPriceAt: string | null; unrealizedPnl: number | null; exitReason: string | null;
  /** Recovery acts on this trade (ledger check ids), e.g. orphan-adopted, carried-over. Empty when none. */
  recovery: string[];
  record: { seqAtEntry: number | null; newestSeq: number | null; newestState: string | null; newestSummary: string | null; newestAt: string | null };
}
export interface ZoneClosedRow {
  intentId: string; symbol: string; side: 'long' | 'short'; quantity: number;
  entryPrice: number | null; exitPrice: number | null; plannedStop: number | null; plannedTarget: number | null;
  realizedPnl: number; charges: number; rMultiple: number | null; result: string; exitReason: string;
  entryAt: string; exitAt: string; holdingSeconds: number | null; recordSeq: number | null;
  exitDetail: string | null;
  recovery: string[];
}
export interface ZoneRecoveryEvent { at: string; symbol: string; checkId: string; label: string; reason: string; intentId: string | null }
export interface ZoneCheckRow { key: string; label: string; gating: boolean; pass: ZoneTally; fail: ZoneTally; notAssessed: ZoneTally; missing: number }
export interface ZoneBook {
  at: string; days: number;
  switches: { zonePaperExecution: boolean; paperExecutionEnabled: boolean; timerRunning: boolean; squareOffSweep: boolean; entriesHalted: boolean; anyProfileEnabled: boolean };
  profiles: ZoneBookProfile[];
  open: ZoneOpenRow[];
  closed: ZoneClosedRow[];
  closedTotal: number;
  truncated: boolean;
  summary: { all: ZoneTally; long: ZoneTally; short: ZoneTally; enoughToJudge: boolean; minTrades: number };
  perStock: (ZoneTally & { symbol: string })[];
  perCheck: ZoneCheckRow[];
  refusals: { outcome: string; checkId: string | null; label: string | null; count: number; lastAt: string | null }[];
  recovery: { counts: { checkId: string; label: string; count: number }[]; events: ZoneRecoveryEvent[] };
}

export interface CalibrationRow {
  key: string; agent: string; symbol: string; strategyId: string; strategyVersion: string; regime: string;
  trades: number; wins: number; losses: number; scratches: number;
  grossPnl: number; avgRMultiple: number | null; winRate: number | null;
  confidenceAdjustment: number; version: number;
  active: boolean; sampleFloor: number; lastUpdatedAt: string;
}
/** One reason today's decisions did not become orders, and how many times. */
export interface RejectionBucket { checkId: string | null; label: string; count: number; lastAt: string | null; lastReason: string | null; lastProfileName: string | null; }
export interface ExecutionRejections { hours: number; total: number; buckets: RejectionBucket[]; }

/** One gate the brain's execution path ran, in the order it ran. */
export interface GateCheck { id: string; passed: boolean; detail: string; }
/** One reason the brain's accepted candidates did not become orders. */
/**
 * Which of the three look-alike feed faults is in force.
 *
 * `unreachable` is the bridge process itself; `disconnected` is the bridge
 * answering that its Dhan socket is down; `silent` is a connected socket with
 * nothing coming down it. They need three different actions.
 */
export interface RuntimeRunRead {
  bootId: string;
  startedAt: string;
  /**
   * `no-stop-recorded` is NOT a crash. The launcher stops the API with
   * `taskkill /F`, which delivers no signal, so this is what an ordinary
   * restart looks like on the owner's machine.
   */
  ending: { kind: 'running' | 'stopped-cleanly' | 'no-stop-recorded'; at?: string; lastSeenAt?: string | null };
  offForMsBefore: number | null;
  loops: Record<string, boolean>;
  version: string | null;
  pid: number | null;
}

export interface RuntimeStatus {
  bootId: string;
  startedAt: string | null;
  previousRunLastSeenAt: string | null;
  runs: RuntimeRunRead[];
  now: string;
}

export type FeedHealth = 'ticking' | 'silent' | 'disconnected' | 'unreachable';

export interface FeedHealthStatus {
  read: {
    health: FeedHealth; detail: string; ageMs: number | null; quotedAt: string | null;
    feedStatus: string | null; credentialSuspect: boolean; at: string;
  } | null;
  alerting: FeedHealth | null;
  alertingSince: string | null;
  watchMs: number;
  staleAlertMs: number;
  sessionOpen: boolean;
}

export interface BrainRefusalBucket { refusal: string | null; label: string; count: number; lastAt: string | null; lastDetail: string | null; symbols: string[]; }
/**
 * Why the BRAIN is not trading. Separate from `ExecutionRejections` because
 * there are two executors: that one reads Path A's tables, this one reads the
 * execution columns on `AutonomousCandidate`.
 */
export interface BrainExecutionSummary {
  hours: number; accepted: number; checked: number; executed: number; refused: number;
  buckets: BrainRefusalBucket[];
  lastTrace: { symbol: string; setupName: string; at: string; refusal: string | null; detail: string | null; checks: GateCheck[] } | null;
}
export interface ExecutionStats { enabledProfiles: number; byStatus: Array<{ status: string; count: number }>; bySymbol: Array<{ symbol: string; count: number }>; closed: number; wins: number; losses: number; scratches: number; winRate: number | null; realizedPnl: number; avgHoldingSeconds: number | null; }
export interface TraceStage { id: string; label: string; present: boolean; at: string | null; summary: string; detail?: Record<string, unknown>; }
export interface ExecutionTrace { intentId: string; orderId: string | null; status: string; environment: string; symbol: string; contractSymbol: string; agent: string; profileName: string; decidedAt: string; stages: TraceStage[]; }
export interface ExecutionRunResult { outcome: string; profileId: string; profileName: string; reason: string; intentId: string | null; orderId: string | null; verdict: string | null; checks: Array<{ id: string; label: string; passed: boolean; detail: string }>; }
export interface UserRow { id: string; email: string; country: string; experienceLevel: string | null; isAdmin: boolean; createdAt: string; _count: { orders: number; trades: number; notifications: number }; subscriptions: Array<{ status: string; planId: string; plan?: { code: string; name: string } }>; }
/** `userAgent` and `metadata` were always on the wire — `AdminService.auditEvents`
 *  selects the whole row — but were undeclared here, so the Audit page could not
 *  render what an action was done TO without appearing to invent it. */
export interface AuditRow { id: string; eventType: string; userId: string | null; ip: string | null; userAgent: string | null; metadata: Record<string, unknown> | null; createdAt: string; user: { email: string } | null; }
export interface HealthReport { services: Array<{ name: string; status: 'up' | 'down'; latencyMs: number; error?: string; brain?: string }>; llm?: { available: boolean }; serverErrorsLast5m: number; oldestPendingOrder: { id: string; placedAt: string } | null; uptimeSeconds: number; memoryMb: number; nodeVersion: string; checkedAt: string; }
export type TaraEvalLast = { present: false } | { present: true; result: { at: string; mode: 'live' | 'offline'; total: number; passed: number; failed: number; criticalFailures: number; scenarios: number } };
export interface RouteStatRow { method: string; path: string; count: number; avgMs: number; maxMs: number; errors: number; }
export interface AiModelRow { provider: string; model: string; calls: number; costUsd: number; promptTokens: number; completionTokens: number; avgLatencyMs: number; failures: number; }
export interface PulseRow { bucket: string; total: number; errors: number; avgMs: number; }
export interface DomainRow { domain: string; percepts: number; meanSalience: number; lastAt: string | null; perHour: number; }
export interface TimeseriesRow { bucket: string; ok?: number; client?: number; server?: number; avgMs?: number; calls?: number; cost?: number; tokens?: number; }
export type PerceptDomain = 'market' | 'application' | 'assistant' | 'learning' | 'platform';
export type NeuralLayerId = 'L1_PERCEPTION' | 'L2_ENCODING' | 'L3_ASSOCIATION' | 'L4_CONSOLIDATION';
export type PerceptorStatus = 'healthy' | 'stale' | 'failing' | 'quarantined' | 'disabled';
export interface PerceptorHealthRow { perceptorId: string; status: PerceptorStatus; lastSensedAt: string | null; lastPerceptAt: string | null; consecutiveFailures: number; lastError: string | null; perceptsLastPass: number; meanSalience: number; totalPercepts: number; }
export interface PerceptorRow { id: string; domain: PerceptDomain; label: string; description: string; cadence: 'event' | 'interval' | 'manual'; expectedIntervalMs?: number; emits: string[]; enabled: boolean; health: PerceptorHealthRow | null; }
export interface LayerRow { id: NeuralLayerId; index: number; label: string; description: string; passes: number; inputs: number; outputs: number; ratio: number; }
export interface CognitionOverview { enabled: boolean; isLeader: boolean; passIntervalMs: number; at: string; layers: LayerRow[]; perceptors: PerceptorHealthRow[]; synapses: { total: number; proven: number; unproven: number; meanWeight: number; totalActivations: number; totalReinforcements: number; pendingTraces: number; }; }
export interface EpisodeRow { id: string; episodeId: string; domain: string | null; trigger: string; status: 'running' | 'ok' | 'degraded' | 'error'; perceptCount: number; gatedCount: number; collapsedCount: number; hypothesisCount: number; promotedCount: number; proposalCount: number; layerTimings: Record<string, number> | null; error: string | null; reward: number | null; rewardReason: string | null; scoredAt: string | null; startedAt: string; finishedAt: string | null; }
export interface PerceptRow { id: string; perceptorId: string; domain: PerceptDomain; kind: string; subjectType: string; subjectId: string; observedAt: string; salience: number; confidence: number; features: Record<string, number>; summary: string; tags: string[]; occurrences: number; episodeId: string; createdAt: string; }
export interface SynapseRow { id: string; layer: NeuralLayerId; source: string; target: string; weight: number; activations: number; reinforcements: number; meanReward: number; lastActivatedAt: string | null; lastReinforcedAt: string | null; }
export interface ProposalRow { id: string; episodeId: string; domain: PerceptDomain; kind: 'investigate' | 'tune' | 'learn' | 'notify'; title: string; rationale: string; confidence: number; perceptIds: string[]; status: 'pending' | 'accepted' | 'dismissed' | 'done'; resolvedBy: string | null; resolution: string | null; resolvedAt: string | null; createdAt: string; }
export type ActivityEvent = import('./knowledge').ActivityEvent;

function qs(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '' && !Number.isNaN(value)) search.set(key, String(value));
  }
  return search.toString();
}

export interface EmailTemplateRow {
  key: string;
  version: number;
  name: string;
  description: string;
  placeholders: string[];
  last7Days: Record<string, number>;
}
export interface EmailPreview {
  key: string;
  version: number;
  subject: string;
  html: string;
  text: string;
}
export interface EmailDeliveryRow {
  id: string;
  templateKey: string;
  templateVersion: number;
  status: string;
  provider: string;
  attempts: number;
  lastError: string | null;
  isTest: boolean;
  createdAt: string;
  toAddress: string;
}

export interface AdminBillingOrderRow {
  id: string;
  userId: string;
  itemId: string;
  kind: string;
  status: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  refundedMinor: number;
  stripePaymentIntentId: string | null;
  stripeInvoiceId: string | null;
  hostedInvoiceUrl: string | null;
  failureReason: string | null;
  paidAt: string | null;
  createdAt: string;
  user: { id: string; email: string };
}
export interface AdminWebhookRow {
  id: string;
  eventId: string;
  type: string;
  livemode: boolean;
  status: string;
  attempts: number;
  lastError: string | null;
  receivedAt: string;
  processedAt: string | null;
}

export interface StageProof { ok: boolean; at: string | null; detail: string; }
export interface ObservabilityAgentRow {
  id: string;
  name: string;
  kind: string;
  layer: string;
  process: string;
  source: string;
  operationalPhase:
    | 'PAPER_TRADING'
    | 'DECIDING'
    | 'ANALYSING'
    | 'RECEIVING_DATA'
    | 'DORMANT'
    | 'BLOCKED'
    | 'ERROR'
    | 'HEARTBEAT_ONLY'
    | 'STOPPED';
  blocker: string | null;
  currentStrategy: string | null;
  market: string | null;
  instrument: string | null;
  timeframe: string | null;
  assignedExchange?: string;
  assignedInstruments?: string[];
  currentSession?: string;
  nextScheduledExecutionAt?: string | null;
  marketDataLastAt?: string | null;
  dataFreshnessMs?: number | null;
  latestObservation?: string | null;
  latestEvaluation?: string | null;
  whyActiveOrDormant?: string;
  lastActivityAt: string | null;
  lastHeartbeatAt: string | null;
  lastSuccessfulAnalysisAt: string | null;
  currentOperation: string;
  stages: {
    processRunning: StageProof;
    agentInitialized: StageProof;
    heartbeatReceived: StageProof;
    marketDataReceived: StageProof;
    analysisPerformed: StageProof;
    strategyEvaluated: StageProof;
    setupDetected: StageProof;
    decisionGenerated: StageProof;
    executionRequested: StageProof;
    paperOrderFilled: StageProof;
  };
}
export interface IndianSessionSnapshotView {
  timezone: 'Asia/Kolkata';
  dateKey: string;
  istTime: string;
  state: string;
  preOpenSubPhase: string | null;
  isTradingDay: boolean;
  isHoliday: boolean;
  isWeekend: boolean;
  isDormant: boolean;
  isContinuousScanAllowed: boolean;
  reason: string;
  nextPhase: string;
  nextTransitionIst: string;
}
export interface DhanReadinessView {
  checkedAt: string;
  authenticated: boolean;
  dataEntitled: boolean;
  dataPlan: string | null;
  dataValidity: string | null;
  activeSegments: string[];
  tokenExpiresAtIso: string | null;
  remainingMinutes: number | null;
  renewed: boolean;
  needsConsentLogin: boolean;
  source: string | null;
  reason: string;
}
export interface ObservabilityEcosystemResponse {
  generatedAt: string;
  windowHours: number;
  indianSession?: IndianSessionSnapshotView;
  dhanReadiness?: DhanReadinessView | null;
  preOpenSnapshot?: {
    subPhase: string;
    observedAt: string;
    indicativeOrderBook: { available: boolean; fieldsUnavailable: string[]; reason: string };
    indices: Array<{
      symbol: string;
      previousClose: { value: number | null; reliability: string; source: string };
      indicativePrice: { value: number | null; reliability: string; source: string; reason?: string };
    }>;
  } | null;
  marketScope: {
    indianOpen: boolean;
    intendedVenues: string[];
    activeAutonomousInstruments?: string[];
    contextOnlyInstruments?: string[];
    btcGoldAutonomousDisabled?: boolean;
    internationalObservationSymbols: string[];
  };
  summary: {
    totalRegisteredAgents: number;
    totalComponents: number;
    runningAgents: number;
    stoppedAgents: number;
    dormantAgents?: number;
    analysingMarkets: number;
    waitingForOpportunities: number;
    processingSetups: number;
    executingPaperTrades: number;
    experiencingErrors: number;
    backgroundWorkers: number;
    activeWorkers: number;
    infraHealth: { api: string; database: string; marketFeed: string; orchestrator: string };
  };
  degradedAlerts: Array<{ componentId: string; status: string; detail: string; at: string | null }>;
  agents: ObservabilityAgentRow[];
}
export interface ObservabilityEventRow {
  id: string;
  timestamp: string;
  agentId: string;
  serviceId: string;
  eventType: string;
  market: string | null;
  instrument: string | null;
  timeframe: string | null;
  correlationId: string | null;
  status: 'ok' | 'degraded' | 'error' | 'blocked';
  detail: string;
  error?: string | null;
  payload?: Record<string, unknown>;
}
export interface CorrelationTraceResponse {
  queriedId: string;
  correlationIds: {
    runId: string | null;
    scanId: string | null;
    candidateId: string | null;
    decisionId: string | null;
    intentId: string | null;
    orderId: string | null;
    exitOrderId: string | null;
    tradeId: string | null;
  };
  stages: Array<{ stage: string; present: boolean; at: string | null; summary: string; data: unknown }>;
}

export interface RegistryProcessRow {
  id: string;
  name?: string;
  label?: string;
  status?: 'up' | 'down' | 'unknown';
  reason?: string;
  probeStatus?: 'ok' | 'degraded' | 'error' | 'unknown';
  probeDetail?: string;
  probeLatencyMs?: number | null;
  lastProbeAt?: string | null;
  lastProbedAt?: string | null;
}
export interface RegistryComponentRow {
  id: string;
  name: string;
  kind: string;
  layer: 'infrastructure' | 'intelligence' | 'decision';
  process: string;
  status: string;
  /** The word the customer screen shows for it (services/api/src/registry/agent-word.ts). */
  word: 'working' | 'idle' | 'late' | 'failed' | 'offline' | 'off' | 'silent';
  reason: string;
  telemetry: { system?: string; agent?: string };
  responsibilities: string[];
  source: string;
  trigger: string;
  cadenceMs: number | null;
  inputs: string[];
  outputs: string[];
  gateOn: boolean;
  /** When it last showed that it works, or null. */
  lastWorkAt: string | null;
  evidence: {
    heartbeats?: Array<{ lastBeatAt: string; errorCount: number }>;
    aiCalls24h: { count: number; errors: number; costUsd: number };
    activity: { count24h?: number; transitions24h?: number; errors24h: number; lastState: string | null; lastAt: string | null } | null;
    runs: { count24h?: number; total24h?: number; failed24h?: number; errors24h?: number; lastRunAt?: string | null; lastStartedAt?: string | null; lastStatus: string | null } | null;
  };
}
export interface RegistrySnapshot {
  generatedAt: string;
  counts: Record<string, number>;
  processes: RegistryProcessRow[];
  components: RegistryComponentRow[];
}
export interface ConnectionViewRow {
  id: string;
  from: string;
  to: string;
  fromProcess: string;
  toProcess: string;
  transport: string;
  carries: string;
  status: string;
  reason: string;
  latencyMeanMs15m: number | null;
  latencyMaxMs24h: number | null;
  messages24h: number;
  successes24h: number;
  failures24h: number;
  messages15m: number;
  failures15m: number;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
}
export interface MarketDistributionSnapshot {
  generatedAt: string;
  bridge: {
    status: string;
    detail: string;
    lastProbedAt: string;
    reportAgeMs: number | null;
    reportStale: boolean;
    probeLatencyMs: number | null;
    reported: {
      marketOpen?: boolean;
      feedStatus?: string;
      feedReason?: string | null;
      lastTickAt?: string | null;
      lastTickAgeMs?: number | null;
      ticksLastMinute?: number;
      credential?: { healthy: boolean; lastFault: string | null; minutesLeft?: number | null };
      /** Task 5: the feed's own reliability signals, as the bridge reports them. */
      liveness?: { lastActivityAt: string | null; silenceTimeoutMs: number | null; armed: boolean; silenceReconnects: number };
      scripMaster?: { source: 'download' | 'cache' | null; cacheAgeHours: number | null; downloadError: string | null };
      optionLegs?: { streaming: number };
      coordinator?: {
        rateLimitEvents: number;
        queueShed: number;
        families: Record<string, { breakerOpen: boolean; queueDepth: number; rateLimitEvents: number }>;
      };
    } | null;
  } | null;
  bridgeNote: string | null;
  consumers: ConnectionViewRow[];
  storedQuotes: {
    note: string;
    venues: Array<{
      venue: string;
      sessionOpen: boolean | null;
      liveInstruments: number;
      freshInstruments: number;
      simulatedInstruments: number;
      newestLiveAt: string | null;
      verdict: string;
      reason: string;
    }>;
  };
}
export interface TraderCeoStatus {
  mode: 'off' | 'shadow' | 'active';
  engineEnabled: boolean;
  effect: string;
  last24h: Record<string, number>;
  byPath: Record<string, number>;
  lastDecision: { id: string; decidedAt: string; verdict: string; symbol: string; summary: string } | null;
}
export interface TraderCeoDecisionRow {
  id: string;
  path: string;
  symbol: string;
  setupName: string | null;
  direction: string | null;
  verdict: string;
  mode: string;
  engineEnabled: boolean;
  summary: string;
  supporting: number;
  opposing: number;
  decidedAt: string;
  candidateId: string | null;
  intentId: string | null;
  /** What the verdict led to, read from the execution rows. */
  execution: { stage: TradeStage; label: string; contract: string | null; reason: string | null } | null;
}
/** One line saying what a verdict led to. A verdict is not a trade. */
export function verdictOutcome(d: TraderCeoDecisionRow): string {
  if (!d.execution) return 'No execution record';
  return d.execution.contract ? `${d.execution.label} · ${d.execution.contract}` : d.execution.label;
}
export interface NotebookEntryRow {
  id: string;
  subjectKey: string;
  sessionDate: string;
  marketSession: string;
  venue: string | null;
  symbol: string | null;
  agentId: string;
  entryKind: string;
  title: string;
  summary: string;
  confidence: number | null;
  recommendation: string | null;
  reasoning: string;
  findings: unknown;
  conflicts: unknown;
  status: string;
  linkedDecisionId: string | null;
  linkedTradeId: string | null;
  outcomeStatus: string | null;
  realizedR: number | null;
  realizedPnl: number | null;
  mfeR: number | null;
  maeR: number | null;
  postHocSummary: string | null;
  evaluatedAt: string | null;
  createdAt: string;
}
export interface DailyBriefRow {
  id: string;
  sessionDate: string;
  phaseReached: string;
  marketNarrative: string;
  marketSnapshot: Record<string, unknown>;
  agentHighlights: {
    sentinelObservations: Array<{ agent: string; category: string; count: number }>;
    pathAEvaluations: Array<{ outcome: string; verdict: string | null; count: number }>;
    refusalBreakdown: Record<string, number>;
  };
  opportunitiesIdentified: number;
  opportunitiesTaken: number;
  opportunitiesRejected: number;
  waitCount: number;
  majorConflicts: Array<{ decisionId: string; symbol: string; conflicts: unknown; summary: string }>;
  ceoConclusions: {
    verdicts: Record<string, number>;
    recentDecisions: Array<{ id: string; symbol: string; setupName: string | null; verdict: string; summary: string; decidedAt: string }>;
  };
  postTradeOutcomes: {
    totalTrades: number;
    openTrades: number;
    closedTrades: number;
    netPnl: number;
    totalR: number;
    missedOpportunities: number;
    avoidedLosses: number;
  } | null;
  learningSummary: {
    cyclesCount: number;
    cycles: Array<{ agent: string; tradesAnalysed: number; wins: number; losses: number }>;
  } | null;
  updatedAt: string;
}
export interface QualityReport {
  generatedAt: string;
  windowDays: number;
  findings: {
    scans: number;
    candidatesGenerated: number;
    candidatesAccepted: number;
    candidatesRejected: number;
    ceoVerdicts: Record<string, number>;
  };
  outcomes: {
    closedTrades: number;
    wins: number;
    losses: number;
    falsePositives: number;
    falsePositiveRate: number | null;
    winRate: number | null;
    totalR: number;
    avgR: number | null;
    totalPnl: number;
    missedOpportunities: number;
    avoidedLosses: number;
  };
  strategyAttribution: Array<{
    setupId: string;
    setupName: string;
    regime: string;
    trades: number;
    wins: number;
    losses: number;
    winRate: number | null;
    avgR: number | null;
    avgMfeR: number | null;
    avgMaeR: number | null;
    totalPnl: number;
  }>;
  confidenceCalibration: {
    sample: number;
    brierScore: number | null;
    bins: Array<{ label: string; sample: number; avgPredicted: number | null; empiricalWinRate: number | null }>;
  };
  llmCostAndLatency: Array<{ system: string; agent: string; calls: number; failures: number; costUsd: number; avgLatencyMs: number }>;
}
export interface SessionLifecycleStatus {
  sessionDate: string;
  enabled: boolean;
  isLeader: boolean;
  indianSession?: IndianSessionSnapshotView;
  dhanReadiness?: DhanReadinessView | null;
  preOpenSnapshot?: ObservabilityEcosystemResponse['preOpenSnapshot'];
  contextOnlyInstruments?: string[];
  expected: Record<string, string>;
  runs: Array<{ id: string; sessionDate: string; venue: string; phase: string; lastError: string | null; updatedAt: string; readinessReport?: { summary?: string; ok?: boolean } | null }>;
}

/** Mirrors `AdminAccessView` in services/api/src/workstation/intelligence-access.service.ts. */
export interface IntelligenceAccessView {
  user: { id: string; email: string };
  decision: {
    allowed: boolean;
    reason: 'admin_grant' | 'admin_revoked' | 'sentinel' | 'addon_plan' | 'existing_sentinel' | 'addon_required' | 'no_sentinel';
    gate: 'on' | 'off';
    until: string | null;
    text: string;
  };
  history: Array<{ granted: boolean; reason: string; grantedBy: string; expiresAt: string | null; createdAt: string; inForce: boolean }>;
}

/** Mirrors `IntelligenceOps` in services/api/src/workstation/intelligence-ops.service.ts (PR E). Counts and timings only. */
export interface IntelligenceOpsRun {
  runId: string;
  trigger: string;
  status: string;
  marketOpen: boolean;
  candleAt: string | null;
  stage: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  decisions: number | null;
  outcome: { setups: number; waiting: number; retesting: number; ready: number; invalidated: number } | null;
}

export interface IntelligenceOps {
  generatedAt: string;
  switches: { structureScan: boolean; marketDisplay: boolean; customerSentinel: 'retired' | 'on' };
  scan: { symbols: number; newestScanAt: string | null; oldestScanAt: string | null };
  runs: {
    last24h: { running: number; ok: number; error: number; credential: number; other: number; total: number };
    medianDurationMs: number | null;
    lastOkAt: string | null;
    recent: IntelligenceOpsRun[];
  };
  livePush: { subscribersThisReplica: number; note: string };
  pins: { total: number; customers: number };
  sentinelRetirement: {
    note: string;
    legacyRows: { watchSessions: number; journalEntries: number; userStrategies: number; watchObservationsApprox: number };
    lastWatchObservationAt: string | null;
    carryOver: {
      watchesRead: number;
      truncated: boolean;
      customers: number;
      customersToPin: number;
      toPin: number;
      skipped: { not_scanned: number; invalid_symbol: number; already_pinned: number; pin_limit: number };
    };
  };
}

/** Mirrors `AdminChartService.chart` in services/api/src/intelligence-admin/admin-chart.service.ts. Times are epoch ms unless named ISO. */
export interface IntelligenceChartTrade {
  intentId: string;
  profile: string;
  side: 'long' | 'short';
  status: string;
  decidedAt: string;
  entryAt: string | null;
  entryPrice: number | null;
  stopPrice: number | null;
  targetPrice: number | null;
  exitAt: string | null;
  exitPrice: number | null;
  result: string | null;
  realizedPnl: number | null;
  exitReason: string | null;
  open: boolean;
}

interface IntelligenceChartBase {
  symbol: string;
  at: string;
  paperOnly: true;
  trades: IntelligenceChartTrade[];
}

export interface IntelligenceChartOk extends IntelligenceChartBase {
  status: 'ok';
  candleMs: number;
  rulesVersion: string;
  lastClosedAt: number;
  atr: number | null;
  candles: Array<{ t: number; o: number; h: number; l: number; c: number; v: number }>;
  vwap: Array<{ t: number; v: number }>;
  zones: Array<{ kind: 'demand' | 'supply'; top: number; bottom: number; formedAt: number; status: 'fresh' | 'touched' | 'broken'; brokenAt: number | null; touchedAt: number[]; departureAtr: number }>;
  gaps: Array<{ bullish: boolean; top: number; bottom: number; at: number; filledAt: number | null }>;
  breaks: Array<{ side: 'bull' | 'bear'; at: number; from: number; level: number }>;
  sweeps: Array<{ bullish: boolean; pool: number; at: number }>;
}

export interface IntelligenceChartUnavailable extends IntelligenceChartBase {
  status: 'unavailable';
  reason: 'candles_unreachable' | 'credential' | 'no_closed_candles' | 'too_few_candles';
  detail: string;
}

export type IntelligenceChart = IntelligenceChartOk | IntelligenceChartUnavailable;

/** Learning v2 question quality (services/api LearningQualityController). Aggregates only; no learner is named. */
export type LearningQualityFlag = 'unused' | 'low-data' | 'too-easy' | 'too-hard' | 'gate-rejections' | 'ok';
export interface LearningQualityTemplate {
  templateId: string;
  lessonId: string;
  lessonTitle: string;
  objectiveId: string;
  objective: string;
  concept: string;
  format: string;
  difficulties: number[];
  answers: number;
  correct: number;
  accuracy: number | null;
  byDifficulty: Array<{ difficulty: number; answers: number; correct: number; accuracy: number | null }>;
  gate: { requested: number; rejectedTries: number; failed: number; problems: string[] };
  flags: LearningQualityFlag[];
  sample: {
    difficulty: number;
    format: string;
    prompt: string;
    scenario?: string;
    options?: Array<{ text: string; correct: boolean; explanation: string }>;
    numeric?: { answer: number; tolerance: number; unit?: string };
    ordering?: string[];
    explanation: string;
  } | null;
}
export interface LearningQuality {
  windowDays: number;
  since: string;
  gateCheckedAt: string;
  gateSamplePerDifficulty: number;
  thresholds: { minAnswers: number; tooEasy: number; tooHard: number; gateRejection: number };
  totals: { answers: number; accuracy: number | null; learners: number; attemptsStarted: number; attemptsFinished: number; templates: number; flagged: number; orphanAnswers: number };
  templates: LearningQualityTemplate[];
}

const post = <T = unknown,>(path: string, body: Record<string, unknown>) => adminApi<T>(path, { method: 'POST', body: JSON.stringify(body) });

/** What the footprint recorder collects. Mirrors `FootprintCollectionService.overview` and `FootprintHealth`. */
export interface FootprintSettings { futures: boolean; options: boolean; shares: boolean; shareList: string[]; indexStrikes: number; indexExpiries: number; stockStrikes: number }
export interface FootprintKindCount { wanted: number; active: number; recording: number; silent: number; noRoom: number; missing: number }
export interface FootprintOverview {
  settings: FootprintSettings;
  limits: { indexStrikes: [number, number]; indexExpiries: [number, number]; stockStrikes: [number, number]; shareList: number };
  changedAt: string | null;
  /** Null when the recorder is off or does not answer; `why` says which. */
  health: {
    testData: boolean; now: number; marketOpen: boolean;
    feed: { state: string; since: number | null; reason: string | null };
    storage: { ok: boolean; reason: string | null; waiting: number; savedAt: number | null };
    delayMs: number | null;
    kinds: Record<'FUTURE' | 'OPTION' | 'SHARE', FootprintKindCount>;
    connection: { limit: number; prices: number; footprints: number; keptFree: number; keptForRequests: number };
    requested: number; viewed: number;
    volume: { exchange: number; recorded: number; missed: number };
    lastPacketAt: number | null; lastTradeAt: number | null;
    /** The stocks of the Intelligence stage, collected beside the list. A recorder before this version does not send them. */
    stage?: string[];
    shares: Array<{ name: string; listed: boolean; fno: boolean; recording: boolean }>;
    fault: { at: number; what: string; count: number } | null;
  } | null;
  why: 'off' | 'unreachable' | null;
  storage: { bytes: number; minutes: number; today: number; oldest: string | null; keptDays: number } | null;
}
export interface FootprintContractRow { key: string; name: string; instrumentType: string; coverageState: string; coverageReason: string; lastTradeAt: number | null }

export interface Me { id: string; email: string | null; role: string; rights: string[] }
export interface AttentionItem { kind: 'service_down' | 'entries_halted' | 'webhook_failed' | 'payment_disputed' | 'question_flagged' | 'not_known'; tone: 'down' | 'amber'; text: string; count: number; since: string | null; right: string }
export interface CustomerRow { id: string; email: string; country: string | null; experienceLevel: string | null; isAdmin: boolean; createdAt: string; suspendedAt: string | null; emailVerifiedAt: string | null; orders: number; trades: number; plans: Array<{ code: string; name: string; until: string | null }> }
export interface OperatorRow { id: string; email: string; name: string | null; role: string; disabledAt: string | null; lastSeenAt: string | null; createdAt: string }
export interface AuditLog { rows: AuditRow[]; more: boolean }
export interface AuditTotals { totals: { events: number; operators: number; refused: number; people: number }; kinds: Array<{ eventType: string; count: number }> }
export interface CustomerView {
  account: { id: string; email: string; country: string | null; experienceLevel: string | null; isAdmin: boolean; createdAt: string; emailVerified: boolean; suspendedAt: string | null; suspendedReason: string | null; signIn: { password: boolean; google: boolean; phone: boolean }; sessions: number; lastSignInAt: string | null };
  plans: Array<{ code: string; name: string; state: string; source: string; until: string | null; renewal: string }>;
  payments: Array<{ id: string; label: string; status: string; currency: string; totalMinor: number; taxMinor: number; refundedMinor: number; failureReason: string | null; paidAt: string | null; createdAt: string }>;
  paper: { orders: number; trades: number; agentProfiles: number; lastResetAt: string | null };
  learning: { lessonsRead: number; lessons: number; answered: number; accuracy: number | null };
  events: Array<{ id: string; eventType: string; createdAt: string }>;
  actions: Array<{ id: string; createdAt: string; metadata: Record<string, unknown> | null }>;
}
export interface Audience { policy: { mode: 'live' | 'delayed'; delayMinutes: number; via: string }; days: Array<{ day: string; live: number; delayed: number }> }

export const admin = {
  emailTemplates: () => adminApi<{ templates: EmailTemplateRow[] }>('/email-templates'),
  emailPreview: (key: string, vars?: Record<string, string>) =>
    adminApi<EmailPreview>(`/email-templates/${encodeURIComponent(key)}/preview`, { method: 'POST', body: JSON.stringify({ vars }) }),
  emailTestSend: (key: string) =>
    adminApi<{ to: string; status: string; attempts: number; error: string | null }>(
      `/email-templates/${encodeURIComponent(key)}/test-send`,
      { method: 'POST', body: '{}' },
    ),
  emailDeliveries: () => adminApi<{ deliveries: EmailDeliveryRow[] }>('/email-templates/deliveries/recent'),
  overview: (hours = 24) => adminApi<Overview>(`/overview?hours=${hours}`),
  health: () => adminApi<HealthReport>('/health'),
  taraEval: () => adminApi<TaraEvalLast>('/ai/eval'),
  apiCalls: (q: Record<string, string | number | undefined> = {}) => adminApi<ApiCallRow[]>(`/api-calls?${qs(q)}`),
  apiTimeseries: (hours = 24) => adminApi<TimeseriesRow[]>(`/api-calls/timeseries?hours=${hours}`),
  routeStats: (hours = 24) => adminApi<RouteStatRow[]>(`/api-calls/routes?hours=${hours}`),
  aiCalls: (q: Record<string, string | number | undefined> = {}) => adminApi<AiCallRow[]>(`/ai/calls?${qs(q)}`),
  aiByAgent: (hours = 24) => adminApi<AgentSummaryRow[]>(`/ai/by-agent?hours=${hours}`),
  aiByModel: (hours = 24) => adminApi<AiModelRow[]>(`/ai/by-model?hours=${hours}`),
  aiTimeseries: (hours = 24) => adminApi<TimeseriesRow[]>(`/ai/timeseries?hours=${hours}`),
  apiPulse: (minutes = 30) => adminApi<PulseRow[]>(`/api-calls/pulse?minutes=${minutes}`),
  agentStates: (system = 'sentinel') => adminApi<AgentNode[]>(`/agents/states?system=${system}`),
  runs: (q: Record<string, string | number | undefined> = {}) => adminApi<RunRow[]>(`/agents/runs?${qs(q)}`),
  run: (runId: string) => adminApi<RunActivity>(`/agents/runs/${encodeURIComponent(runId)}`),
  orders: (q: Record<string, string | number | undefined> = {}) => adminApi<OrderRow[]>(`/orders?${qs(q)}`),
  orderStats: (hours = 24) => adminApi<{ byStatus: Array<{ status: string; count: number }>; bySide: Array<{ side: string; count: number }>; trades: number }>(`/orders/stats?hours=${hours}`),
  trades: (limit = 100, hours = 24) => adminApi(`/trades?limit=${limit}&hours=${hours}`),
  users: (q: Record<string, string | number | undefined> = {}) => adminApi<UserRow[]>(`/users?${qs(q)}`),
  audit: (q: Record<string, string | number | undefined> = {}) => adminApi<AuditRow[]>(`/audit?${qs(q)}`),
  me: () => adminApi<Me>('/me'),
  attention: () => adminApi<{ at: string; items: AttentionItem[] }>('/attention'),
  customers: (q: { q?: string; group?: string; page?: number }) => adminApi<{ total: number; page: number; pageSize: number; customers: CustomerRow[] }>(`/customers?${qs(q)}`),
  customer: (id: string) => adminApi<CustomerView>(`/customers/${encodeURIComponent(id)}`),
  sendVerification: (id: string, reason: string) => post(`/customers/${encodeURIComponent(id)}/verification`, { reason }),
  sendPasswordReset: (id: string, reason: string) => post(`/customers/${encodeURIComponent(id)}/password-reset`, { reason }),
  signOutEverywhere: (id: string, reason: string) => post<{ revoked: number }>(`/customers/${encodeURIComponent(id)}/sign-out`, { reason }),
  suspend: (email: string, reason: string) => post('/users/suspend', { email, reason }),
  restore: (email: string, reason: string) => post('/users/restore', { email, reason }),
  operators: () => adminApi<{ operators: OperatorRow[]; roles: Array<{ role: string; rights: string[] }> }>('/operators'),
  setRole: (id: string, role: string, reason: string) => post(`/operators/${encodeURIComponent(id)}/role`, { role, reason }),
  setOperatorEnabled: (id: string, enabled: boolean, reason: string) => post(`/operators/${encodeURIComponent(id)}/enabled`, { enabled, reason }),
  auditLog: (q: { group?: string; eventType?: string; q?: string; hours?: number; before?: string }) => adminApi<AuditLog>(`/audit-log?${qs(q)}`),
  auditTotals: (hours: number) => adminApi<AuditTotals>(`/audit-log/totals?hours=${hours}`),
  announcements: () => adminApi<{ announcements: Array<{ id: string; createdAt: string; metadata: Record<string, unknown> | null }> }>('/announcements'),
  audience: (days: number) => adminApi<Audience>(`/market-data/audience?days=${days}`),
  footprint: {
    overview: () => adminApi<FootprintOverview>('/footprint'),
    contracts: (q: { state?: string; q?: string; limit?: number }) => adminApi<{ matched: number; items: FootprintContractRow[] }>(`/footprint/instruments?${qs(q)}`),
    change: (next: Partial<FootprintSettings>, reason: string) => post('/footprint/settings', { ...next, reason }),
    addShare: (symbol: string, reason: string) => post('/footprint/shares', { symbol, reason }),
    removeShare: (symbol: string, reason: string) => post('/footprint/shares/remove', { symbol, reason }),
  },
  questionSeen: (templateId: string) => post(`/learning-quality/${encodeURIComponent(templateId)}/seen`, {}),
  setAdmin: (email: string, isAdmin: boolean, reason: string) => post('/users/set-admin', { email, isAdmin, reason }),
  // StartOva Intelligence access (M5 phase 3). Every change needs a reason and an expiry, and is audited.
  intelligenceAccess: {
    view: (email: string) => adminApi<IntelligenceAccessView>(`/intelligence-access?${qs({ email })}`),
    grant: (email: string, reason: string, expiresAt: string) =>
      adminApi<IntelligenceAccessView>('/intelligence-access/grant', { method: 'POST', body: JSON.stringify({ email, reason, expiresAt }) }),
    revoke: (email: string, reason: string, expiresAt: string) =>
      adminApi<IntelligenceAccessView>('/intelligence-access/revoke', { method: 'POST', body: JSON.stringify({ email, reason, expiresAt }) }),
  },
  // PR E: how Intelligence is running and what is left of the retired customer Sentinel workspace. Read-only.
  intelligenceOps: () => adminApi<IntelligenceOps>('/intelligence-ops'),
  // StartOva Intelligence admin chart (M5 phase 2): overlays with prices and the zone agent's paper trades. Read-only.
  intelligenceChart: (symbol: string) => adminApi<IntelligenceChart>(`/intelligence-chart/${encodeURIComponent(symbol)}`),
  learningQuality: (days: number) => adminApi<LearningQuality>(`/learning-quality?days=${Math.max(1, Math.min(365, Math.round(days)))}`),
  lab: {
    health: () => adminApi<LabHealth>('/lab/health'),
    profiles: () => adminApi<LabProfileRow[]>('/lab/profiles'),
    events: (q: Record<string, string | number | undefined> = {}) =>
      adminApi<{ total: number; limit: number; rows: LabEventRow[] }>(`/lab/events?${qs(q)}`),
    summary: (hours = 24) => adminApi<LabEventSummaryRow[]>(`/lab/events/summary?hours=${hours}`),
    // Runs the SAME pass the timer runs, subject to the same health gate.
    tick: () => adminApi<LabHealth>('/lab/tick'),
  },
  execution: {
    profiles: () => adminApi<ExecutionProfileRow[]>('/execution/profiles'),
    intents: (q: Record<string, string | number | undefined> = {}) => adminApi<ExecutionIntentRow[]>(`/execution/intents?${qs(q)}`),
    stats: (hours = 24) => adminApi<ExecutionStats>(`/execution/stats?hours=${hours}`),
    status: () => adminApi<ExecutionLoopStatus>('/execution/status'),
    rejections: (hours = 24) => adminApi<ExecutionRejections>(`/execution/rejections?hours=${hours}`),
    // Path B. `rejections` above is Path A only — see the route's own comment.
    brainRefusals: (hours = 24) => adminApi<BrainExecutionSummary>(`/execution/brain-refusals?hours=${hours}`),
    feedHealth: () => adminApi<FeedHealthStatus>('/execution/feed-health'),
    runtime: () => adminApi<RuntimeStatus>('/execution/runtime'),
    trace: (intentId: string) => adminApi<ExecutionTrace>(`/execution/trace/${encodeURIComponent(intentId)}`),
    traceByOrder: (orderId: string) => adminApi<ExecutionTrace>(`/execution/trace-by-order/${encodeURIComponent(orderId)}`),
    setEnabled: (id: string, enabled: boolean, reason: string) => post(`/execution/profiles/${encodeURIComponent(id)}/enabled`, { enabled, reason }),
    run: (id: string) => adminApi<ExecutionRunResult>(`/execution/profiles/${encodeURIComponent(id)}/run`, { method: 'POST', body: '{}' }),
    // ---- Account binding. No endpoint here sends or receives a credential.
    accounts: (q?: string) => adminApi<ExecutionAccountRow[]>(`/execution/accounts?${qs({ q, limit: 100 })}`),
    setAgentTrading: (userId: string, enabled: boolean, reason: string) => post<ExecutionAccountRow>(`/execution/accounts/${encodeURIComponent(userId)}/agent-trading`, { enabled, reason }),
    upsertProfile: (body: Record<string, unknown>) => adminApi(`/execution/profiles`, { method: 'POST', body: JSON.stringify(body) }),
    authorization: (id: string) => adminApi<ExecutionAuthorization>(`/execution/profiles/${encodeURIComponent(id)}/authorization`),
    // ---- Watching the agents work. All read-only; none of these can change
    // what they are watching.
    positions: () => adminApi<LivePositionRow[]>('/execution/positions'),
    agentActivity: (hours = 24) => adminApi<AgentActivity>(`/execution/agent-activity?hours=${hours}`),
    agents: () => adminApi<AgentRow[]>('/execution/agents'),
    journal: (q: Record<string, string | number | undefined> = {}) => adminApi<JournalRow[]>(`/execution/journal?${qs(q)}`),
    calibration: () => adminApi<CalibrationRow[]>('/execution/calibration'),
    zoneBook: (days = 30) => adminApi<ZoneBook>(`/execution/zone-book?days=${days}`),
    // The end-of-session learning pipeline, read-only. Promotion stays on the
    // Execution page as the operator act it is; nothing here can change it.
    learningCycles: (limit = 30) => adminApi<LearningCycleRow[]>(`/execution/learning/cycles?limit=${limit}`),
    learningImprovements: (limit = 50) => adminApi<LearningImprovementRow[]>(`/execution/learning/improvements?limit=${limit}`),
    control: () => adminApi<{ entriesHalted: boolean; reason: string | null; haltedBy: string | null; haltedAt: string | null; updatedAt: string | null }>('/execution/control'),
    setHalt: (halted: boolean, reason?: string) =>
      adminApi('/execution/halt', { method: 'POST', body: JSON.stringify({ halted, reason }) }),
    flatten: (reason?: string) =>
      adminApi<{ requested: number; flattened: number; autonomous?: { requested: number; flattened: number; held: number; errors: number } }>(
        '/execution/flatten',
        { method: 'POST', body: JSON.stringify({ reason }) },
      ),
    learningRun: () => adminApi('/execution/learning/run', { method: 'POST', body: '{}' }),
    learningValidate: () => adminApi('/execution/learning/validate', { method: 'POST', body: '{}' }),
    promoteImprovement: (id: string, reason: string) => post(`/execution/learning/improvements/${encodeURIComponent(id)}/promote`, { reason }),
    rejectImprovement: (id: string, reason?: string) =>
      adminApi(`/execution/learning/improvements/${encodeURIComponent(id)}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
  },
  registry: {
    snapshot: () => adminApi<RegistrySnapshot>('/registry'),
    component: (id: string) =>
      adminApi<RegistryComponentRow & { recentActivity?: unknown[]; recentRuns?: unknown[]; recentAiCalls?: unknown[] }>(
        `/registry/components/${encodeURIComponent(id)}`,
      ),
  },
  connections: {
    list: () => adminApi<{ generatedAt: string; counts: Record<string, number>; items: ConnectionViewRow[] }>('/connections'),
    detail: (id: string) => adminApi<Record<string, unknown>>(`/connections/${encodeURIComponent(id)}`),
    distribution: () => adminApi<MarketDistributionSnapshot>('/market-data/distribution'),
  },
  traderCeo: {
    status: () => adminApi<TraderCeoStatus>('/trader-ceo/status'),
    decisions: (q: Record<string, string | number | undefined> = {}) =>
      adminApi<{ items: TraderCeoDecisionRow[] }>(`/trader-ceo/decisions?${qs(q)}`),
    trace: (id: string) => adminApi<Record<string, unknown>>(`/trader-ceo/decisions/${encodeURIComponent(id)}`),
  },
  notebook: {
    today: () => adminApi<{ brief: DailyBriefRow; entries: NotebookEntryRow[] }>('/notebook/today'),
    briefs: (limit = 30) => adminApi<{ items: DailyBriefRow[] }>(`/notebook/briefs?limit=${limit}`),
    brief: (date: string) => adminApi<{ brief: DailyBriefRow; entries: NotebookEntryRow[] }>(`/notebook/briefs/${encodeURIComponent(date)}`),
    entries: (q: Record<string, string | number | undefined> = {}) =>
      adminApi<{ items: NotebookEntryRow[] }>(`/notebook/entries?${qs(q)}`),
    refresh: () => adminApi<DailyBriefRow>('/notebook/refresh', { method: 'POST', body: '{}' }),
    reconcile: () => adminApi<{ reconciled: number }>('/notebook/reconcile', { method: 'POST', body: '{}' }),
    quality: (days = 30) => adminApi<QualityReport>(`/intelligence/quality?days=${days}`),
  },
  session: {
    status: () => adminApi<SessionLifecycleStatus>('/session/status'),
    run: () => adminApi<{ sessionDate: string; nsePhase: string }>('/session/run', { method: 'POST', body: '{}' }),
  },
  observability: {
    agents: (hours = 24) => adminApi<ObservabilityEcosystemResponse>(`/observability/agents?hours=${hours}`),
    events: (q: Record<string, string | number | undefined> = {}) =>
      adminApi<{ generatedAt: string; totalMatched: number; items: ObservabilityEventRow[] }>(`/observability/events?${qs(q)}`),
    timeline: (id: string, hours = 24) =>
      adminApi<{ component: Record<string, unknown> | null; state: ObservabilityAgentRow | null; timeline: ObservabilityEventRow[] }>(
        `/observability/agents/${encodeURIComponent(id)}/timeline?hours=${hours}`,
      ),
    trace: (id: string) => adminApi<CorrelationTraceResponse>(`/observability/trace/${encodeURIComponent(id)}`),
  },
  cognition: {
    overview: () => adminApi<CognitionOverview>('/cognition/overview'),
    perceptors: () => adminApi<PerceptorRow[]>('/cognition/perceptors'),
    domains: (hours = 24) => adminApi<DomainRow[]>(`/cognition/domains?hours=${hours}`),
    episodes: (q: Record<string, string | number | undefined> = {}) => adminApi<EpisodeRow[]>(`/cognition/episodes?${qs(q)}`),
    episode: (episodeId: string) => adminApi<{ episode: EpisodeRow | null; percepts: PerceptRow[]; proposals: ProposalRow[] }>(`/cognition/episodes/${encodeURIComponent(episodeId)}`),
    percepts: (q: Record<string, string | number | undefined> = {}) => adminApi<PerceptRow[]>(`/cognition/percepts?${qs(q)}`),
    synapses: (q: Record<string, string | number | undefined> = {}) => adminApi<SynapseRow[]>(`/cognition/synapses?${qs(q)}`),
    proposals: (q: Record<string, string | number | undefined> = {}) => adminApi<ProposalRow[]>(`/cognition/proposals?${qs(q)}`),
    setPerceptorEnabled: (id: string, enabled: boolean, reason: string) => post(`/cognition/perceptors/${encodeURIComponent(id)}/enabled`, { enabled, reason }),
    resolveProposal: (id: string, status: 'accepted' | 'dismissed' | 'done', reason: string) => post(`/cognition/proposals/${encodeURIComponent(id)}/resolve`, { status, resolution: reason, reason }),
    run: (domain?: PerceptDomain) => adminApi<EpisodeRow>('/cognition/run', { method: 'POST', body: JSON.stringify(domain ? { domain } : {}) }),
  },
  billing: {
    orders: (q: Record<string, string | number | undefined> = {}) =>
      adminApi<{ enabled: boolean; orders: AdminBillingOrderRow[] }>(`/billing/orders?${qs(q)}`),
    refund: (orderId: string, body: { amountMinor?: number; reason: string; attemptId: string }) =>
      adminApi<{ refundId: string; status: string; amount: number; currency: string }>(
        `/billing/orders/${encodeURIComponent(orderId)}/refund`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    webhooks: (q: Record<string, string | number | undefined> = {}) =>
      adminApi<{ events: AdminWebhookRow[] }>(`/billing/webhooks?${qs(q)}`),
    retryWebhook: (eventId: string) =>
      adminApi<{ eventId: string; status: string }>(
        `/billing/webhooks/${encodeURIComponent(eventId)}/retry`,
        { method: 'POST', body: '{}' },
      ),
  },
  notifications: {
    broadcastRecipients: () => adminApi<BroadcastRecipients & { everyone: number }>('/notifications/broadcast/recipients'),
    broadcast: (body: { title: string; body: string; sendEmail?: boolean; reason: string; sendId: string }) =>
      adminApi<{ notified: number; emailed: number }>('/notifications/broadcast', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    cleanup: () => adminApi<{ notifications: number; emailLogs: number; webhookEvents: number }>('/notifications/cleanup', { method: 'POST', body: '{}' }),
  },
};
