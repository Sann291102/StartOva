/**
 * Decision intelligence: why a setup sits where it does after a pass.
 *
 * Pure functions over the same check results the evidence records carry. A
 * setup is an evidence record that is open on a closed candle (waiting for a
 * retest, or retesting). The three gating checks (`GATING_CHECK_KEYS`, the
 * ones the zone paper agent gates on) decide how far it got:
 *
 *   stage 06 · setup      open, but at least one gating check does not hold
 *   stage 07 · risk       every gating check holds, waiting for a retest
 *   stage 08 · decision   every gating check holds and the retest is happening
 *
 * Nothing here is advice. The text says what the checks found and what has to
 * change; it never names a price, an action or a likelihood (the wording rules
 * in evidence-record.ts apply, and the specs enforce them).
 */
import { CHECK_KEYS, CHECK_LABEL, GATING_CHECK_KEYS, type CheckKey, type CheckResult, type RecordCheck } from './evidence-record';
import { CHECK_AGENT } from './pipeline-run';
import type { Side } from './structure-engine';

export type SetupState = 'waiting_retest' | 'retest_in_progress';
export type DecisionStage = 'setup' | 'risk' | 'decision';

/** Most setups one pass can hold: two sides of every symbol, with room. */
export const MAX_PASS_DECISIONS = 1000;

export const DECISION_STAGE_LABEL: Record<DecisionStage, string> = {
  setup: 'Held back by a gating check',
  risk: 'Every gating check holds · waiting for a retest',
  decision: 'Retesting with every gating check holding',
};

const STATE_LABEL: Record<SetupState, string> = {
  waiting_retest: 'Waiting for retest',
  retest_in_progress: 'Retest in progress',
};

export interface GateCheck {
  key: CheckKey;
  label: string;
  /** Pipeline agent that casts this check. */
  agent: string;
  result: CheckResult;
  detail: string;
}

/** The gating checks on one record: how many hold, and which do not (and why). */
export interface GateView {
  held: number;
  of: number;
  allHeld: boolean;
  /** Gating checks that failed or could not be assessed, in gating order. */
  blocking: GateCheck[];
}

export function gateOf(checks: ReadonlyArray<RecordCheck>): GateView {
  const byKey = new Map(checks.map((c) => [c.key, c]));
  const blocking: GateCheck[] = [];
  let held = 0;
  for (const key of GATING_CHECK_KEYS) {
    const c = byKey.get(key);
    if (c && c.result === 'pass') {
      held += 1;
      continue;
    }
    blocking.push({
      key,
      label: c?.label ?? CHECK_LABEL[key],
      agent: CHECK_AGENT[key] ?? 'unknown',
      result: c?.result ?? 'not_assessed',
      detail: c?.detail ?? 'Not assessed on this record',
    });
  }
  return { held, of: GATING_CHECK_KEYS.length, allHeld: blocking.length === 0, blocking };
}

export function stageOf(state: SetupState, allHeld: boolean): DecisionStage {
  if (!allHeld) return 'setup';
  return state === 'retest_in_progress' ? 'decision' : 'risk';
}

// ------------------------------------------------------------------ per pass

/** One open setup as a pass stores it: no prices, no zone ids, only check results. */
export interface PassDecision {
  symbol: string;
  side: Side;
  state: SetupState;
  results: Partial<Record<CheckKey, CheckResult>>;
}

export function passDecision(symbol: string, side: Side, state: SetupState, checks: ReadonlyArray<RecordCheck>): PassDecision {
  const results: Partial<Record<CheckKey, CheckResult>> = {};
  for (const c of checks) if ((CHECK_KEYS as readonly string[]).includes(c.key)) results[c.key] = c.result;
  return { symbol, side, state, results };
}

const RESULTS = new Set<CheckResult>(['pass', 'fail', 'not_assessed']);
const SYMBOL_RE = /^[A-Z0-9&_-]{1,30}$/;

/** Stored JSON back to decisions; anything malformed is dropped, never guessed. */
export function readPassDecisions(v: unknown): PassDecision[] | null {
  if (!Array.isArray(v)) return null;
  const out: PassDecision[] = [];
  for (const raw of v.slice(0, MAX_PASS_DECISIONS)) {
    if (!raw || typeof raw !== 'object') continue;
    const d = raw as Record<string, unknown>;
    if (typeof d.symbol !== 'string' || !SYMBOL_RE.test(d.symbol)) continue;
    if (d.side !== 'bull' && d.side !== 'bear') continue;
    if (d.state !== 'waiting_retest' && d.state !== 'retest_in_progress') continue;
    const results: Partial<Record<CheckKey, CheckResult>> = {};
    const r = d.results && typeof d.results === 'object' ? (d.results as Record<string, unknown>) : {};
    for (const key of CHECK_KEYS) {
      const val = r[key];
      if (typeof val === 'string' && RESULTS.has(val as CheckResult)) results[key] = val as CheckResult;
    }
    out.push({ symbol: d.symbol, side: d.side, state: d.state, results });
  }
  return out;
}

function checksOf(d: PassDecision): RecordCheck[] {
  return CHECK_KEYS.filter((k) => d.results[k] !== undefined).map((k) => ({ key: k, label: CHECK_LABEL[k], result: d.results[k] as CheckResult, detail: '' }));
}

/** One row of the decision list. */
export interface DecisionRow {
  symbol: string;
  side: Side;
  sector: string | null;
  state: SetupState;
  stateLabel: string;
  stage: DecisionStage;
  stageLabel: string;
  gate: { held: number; of: number; blocking: Array<{ key: CheckKey; label: string; agent: string; result: CheckResult }> };
  votes: { agree: number; disagree: number; abstain: number };
}

export function toDecisionRow(d: PassDecision, sector: string | null = null): DecisionRow {
  const checks = checksOf(d);
  const gate = gateOf(checks);
  const stage = stageOf(d.state, gate.allHeld);
  let agree = 0;
  let disagree = 0;
  let abstain = 0;
  for (const c of checks) {
    if (!CHECK_AGENT[c.key]) continue;
    if (c.result === 'pass') agree += 1;
    else if (c.result === 'fail') disagree += 1;
    else abstain += 1;
  }
  return {
    symbol: d.symbol,
    side: d.side,
    sector,
    state: d.state,
    stateLabel: STATE_LABEL[d.state],
    stage,
    stageLabel: DECISION_STAGE_LABEL[stage],
    gate: { held: gate.held, of: gate.of, blocking: gate.blocking.map(({ key, label, agent, result }) => ({ key, label, agent, result })) },
    votes: { agree, disagree, abstain },
  };
}

/** Stage order for the list: furthest along first, then the most gating checks held, then symbol. */
export function sortDecisionRows(rows: DecisionRow[]): DecisionRow[] {
  const rank: Record<DecisionStage, number> = { decision: 0, risk: 1, setup: 2 };
  return [...rows].sort(
    (a, b) => rank[a.stage] - rank[b.stage] || b.gate.held - a.gate.held || b.votes.agree - a.votes.agree || a.symbol.localeCompare(b.symbol) || a.side.localeCompare(b.side),
  );
}

export interface DecisionCounts {
  setups: number;
  /** Every gating check holds (stage 07). */
  risk: number;
  /** Retesting with every gating check holding (stage 08). */
  ready: number;
  /** Setups each gating check holds back (a setup can be held back by more than one). */
  heldBackBy: Array<{ key: CheckKey; label: string; count: number }>;
}

export function decisionCounts(rows: ReadonlyArray<DecisionRow>): DecisionCounts {
  const by = new Map<CheckKey, number>();
  for (const r of rows) for (const b of r.gate.blocking) by.set(b.key, (by.get(b.key) ?? 0) + 1);
  return {
    setups: rows.length,
    risk: rows.filter((r) => r.stage !== 'setup').length,
    ready: rows.filter((r) => r.stage === 'decision').length,
    heldBackBy: GATING_CHECK_KEYS.filter((k) => by.has(k)).map((k) => ({ key: k, label: CHECK_LABEL[k], count: by.get(k) as number })),
  };
}

// ------------------------------------------------------------------ per agent

export interface AgentVoteTally {
  /** Open setups in the pass. */
  setups: number;
  agree: number;
  disagree: number;
  abstain: number;
  byCheck: Array<{ check: CheckKey; label: string; gating: boolean; agree: number; disagree: number; abstain: number }>;
}

/** How one pipeline agent voted across a pass's open setups; null when it casts no check. */
export function agentVoteTally(agent: string, decisions: ReadonlyArray<PassDecision>): AgentVoteTally | null {
  const owned = CHECK_KEYS.filter((k) => CHECK_AGENT[k] === agent);
  if (!owned.length) return null;
  const byCheck = owned.map((check) => {
    let agree = 0;
    let disagree = 0;
    let abstain = 0;
    for (const d of decisions) {
      const r = d.results[check];
      if (r === 'pass') agree += 1;
      else if (r === 'fail') disagree += 1;
      else abstain += 1;
    }
    return { check, label: CHECK_LABEL[check], gating: GATING_CHECK_KEYS.includes(check), agree, disagree, abstain };
  });
  return {
    setups: decisions.length,
    agree: byCheck.reduce((n, c) => n + c.agree, 0),
    disagree: byCheck.reduce((n, c) => n + c.disagree, 0),
    abstain: byCheck.reduce((n, c) => n + c.abstain, 0),
    byCheck,
  };
}
