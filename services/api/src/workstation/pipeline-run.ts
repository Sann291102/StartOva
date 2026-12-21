/**
 * The Intelligence pipeline: the eight stages one structure-scan pass goes
 * through, the agents that do each stage's work, and the counts a pass really
 * produced. Pure model; `StructureScanService` drives it and persists it as an
 * `IntelligenceRun` row plus agent telemetry (system `intelligence`).
 *
 * Nothing here is sample data. A stage's count is the number of symbols (or
 * setups) that came through that stage in that pass, and a stage with nothing
 * to count says 0, not a made-up figure.
 */

import type { PassDecision } from './decisions';

export const PIPELINE_SYSTEM = 'intelligence';
export const PIPELINE_TRIGGER = 'structure-scan';

export type StageKey = 'market_scan' | 'market_structure' | 'zone_detect' | 'liquidity' | 'timeframes' | 'setup' | 'risk' | 'decision';

export interface StageDef {
  n: string;
  key: StageKey;
  label: string;
  /** What the count means, for the tooltip. */
  counts: string;
  /** Pipeline agents (system `intelligence`) that do this stage's work. */
  agents: string[];
}

export const PIPELINE_STAGES: readonly StageDef[] = [
  { n: '01', key: 'market_scan', label: 'Market scan', counts: 'symbols in this pass (F&O stocks and headline indices)', agents: ['universe-scan', 'sector-strength'] },
  { n: '02', key: 'market_structure', label: 'Market structure', counts: 'symbols whose closed 5-minute candles were read and analysed', agents: ['structure-engine', 'relative-volume'] },
  { n: '03', key: 'zone_detect', label: 'OB / FVG detect', counts: 'stocks with an unbroken zone or an open gap', agents: ['zone-detector', 'gap-detector'] },
  { n: '04', key: 'liquidity', label: 'Liquidity check', counts: 'stocks with a liquidity sweep in the last hour', agents: ['liquidity-sweep'] },
  { n: '05', key: 'timeframes', label: 'MTF confirm', counts: 'stocks with a zone whose 15-minute and 1-hour trend agree with it', agents: ['timeframe-confirm'] },
  { n: '06', key: 'setup', label: 'Setup validation', counts: 'evidence records open: waiting for a retest or retesting', agents: ['setup-validator'] },
  { n: '07', key: 'risk', label: 'Risk checks', counts: 'open setups that pass every gating check', agents: ['risk-checks'] },
  { n: '08', key: 'decision', label: 'Decision', counts: 'setups retesting now with every gating check passed', agents: ['decision-synthesis'] },
];

/** Every pipeline agent, in stage order. */
export const PIPELINE_AGENTS: readonly string[] = PIPELINE_STAGES.flatMap((s) => s.agents);

/** Which agent casts each evidence-record check (its vote). */
export const CHECK_AGENT: Record<string, string> = {
  board_rank: 'universe-scan',
  vwap_side: 'structure-engine',
  latest_bos: 'structure-engine',
  zone_unbroken: 'zone-detector',
  zone_fresh: 'zone-detector',
  impulse_gap: 'gap-detector',
  recent_sweep: 'liquidity-sweep',
  sector_agrees: 'sector-strength',
  timeframes_agree: 'timeframe-confirm',
  volume_participation: 'relative-volume',
};

export interface StageState {
  n: string;
  key: StageKey;
  count: number;
  /** What the count is out of, when that is meaningful. */
  of: number | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface RunOutcome {
  /** Open setups after this pass (stage 06). */
  setups: number;
  waiting: number;
  retesting: number;
  /** Retesting with every gating check passed (stage 08). */
  ready: number;
  /** Records invalidated so far this IST day. */
  invalidatedToday: number;
}

/** One symbol's read, returned by the scan for each symbol it could read (stages 02–05). */
export interface SymbolOutcome {
  read: boolean;
  /** Counted from stage 03 on; headline indices are context only. */
  stock: boolean;
  zoneOrGap: boolean;
  sweep: boolean;
  timeframesAgree: boolean;
}

/** Live counts of one pass. Mutated by the scan as symbols finish; snapshot with `stages()`. */
export class PipelineTally {
  readonly startedAt: number;
  private readonly stageTimes = new Map<StageKey, { startedAt: number | null; finishedAt: number | null }>();
  symbols = 0;
  read = 0;
  zoneOrGap = 0;
  sweep = 0;
  timeframes = 0;
  setups = 0;
  waiting = 0;
  retesting = 0;
  risk = 0;
  ready = 0;
  /** Every open setup of the pass with its check results (stage 06), for the decision list. */
  readonly decisions: PassDecision[] = [];

  constructor(now: number) {
    this.startedAt = now;
    for (const s of PIPELINE_STAGES) this.stageTimes.set(s.key, { startedAt: null, finishedAt: null });
  }

  start(key: StageKey, at: number): void {
    const t = this.stageTimes.get(key)!;
    if (t.startedAt === null) t.startedAt = at;
  }

  finish(key: StageKey, at: number): void {
    const t = this.stageTimes.get(key)!;
    if (t.startedAt === null) t.startedAt = at;
    t.finishedAt = at;
  }

  add(o: SymbolOutcome): void {
    if (!o.read) return;
    this.read += 1;
    if (!o.stock) return;
    if (o.zoneOrGap) this.zoneOrGap += 1;
    if (o.sweep) this.sweep += 1;
    if (o.timeframesAgree) this.timeframes += 1;
  }

  /** One open setup from phase B (stages 06–08). */
  addSetup(state: 'waiting_retest' | 'retest_in_progress', gatingPass: boolean, decision?: PassDecision): void {
    this.setups += 1;
    if (decision) this.decisions.push(decision);
    if (state === 'waiting_retest') this.waiting += 1;
    else this.retesting += 1;
    if (gatingPass) this.risk += 1;
    if (gatingPass && state === 'retest_in_progress') this.ready += 1;
  }

  /** The stage the pass is in: the first started and not finished, else null. */
  current(): StageKey | null {
    for (const s of PIPELINE_STAGES) {
      const t = this.stageTimes.get(s.key)!;
      if (t.startedAt !== null && t.finishedAt === null) return s.key;
    }
    return null;
  }

  stages(): StageState[] {
    const count: Record<StageKey, [number, number | null]> = {
      market_scan: [this.symbols, null],
      market_structure: [this.read, this.symbols],
      zone_detect: [this.zoneOrGap, null],
      liquidity: [this.sweep, null],
      timeframes: [this.timeframes, null],
      setup: [this.setups, null],
      risk: [this.risk, null],
      decision: [this.ready, null],
    };
    const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
    return PIPELINE_STAGES.map((s) => {
      const t = this.stageTimes.get(s.key)!;
      return { n: s.n, key: s.key, count: count[s.key][0], of: count[s.key][1], startedAt: iso(t.startedAt), finishedAt: iso(t.finishedAt) };
    });
  }

  outcome(invalidatedToday: number): RunOutcome {
    return { setups: this.setups, waiting: this.waiting, retesting: this.retesting, ready: this.ready, invalidatedToday };
  }
}

// ------------------------------------------------------------------ votes

export type Vote = 'agree' | 'disagree' | 'abstain';

export interface AgentVote {
  agent: string;
  check: string;
  label: string;
  vote: Vote;
  detail: string;
}

export interface Consensus {
  votes: AgentVote[];
  agree: number;
  disagree: number;
  abstain: number;
  /** Share of the agents that voted which agree, 0–100. An agreement measure, not a probability. */
  agreementPct: number | null;
}

/** Each record check as the vote of the agent that made it: pass agrees, fail disagrees, not assessed abstains. */
export function votesFromChecks(checks: ReadonlyArray<{ key: string; label: string; result: string; detail: string }>): Consensus {
  const votes: AgentVote[] = [];
  for (const c of checks) {
    const agent = CHECK_AGENT[c.key];
    if (!agent) continue;
    const vote: Vote = c.result === 'pass' ? 'agree' : c.result === 'fail' ? 'disagree' : 'abstain';
    votes.push({ agent, check: c.key, label: c.label, vote, detail: c.detail });
  }
  const agree = votes.filter((v) => v.vote === 'agree').length;
  const disagree = votes.filter((v) => v.vote === 'disagree').length;
  const abstain = votes.length - agree - disagree;
  return { votes, agree, disagree, abstain, agreementPct: agree + disagree === 0 ? null : Math.round((agree / (agree + disagree)) * 100) };
}
