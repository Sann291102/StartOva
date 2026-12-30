/**
 * Customer paper autopilot (M5 phase 4, owner decision O-C), pure rules.
 *
 * A customer may let the zone agent open and close PAPER trades in their own
 * paper account, by the agent's rules, inside limits the customer sets within
 * the bounds below. Paper only: the profile's environment is PAPER, set by the
 * server, and no code path here or in the executor reaches a live broker.
 *
 * Off unless PAPER_AUTOPILOT=on, and it stays off until the owner's compliance
 * check. While off, the customer routes answer 404 and no autopilot profile
 * gets an entry; exits and recovery for anything already open still run, so a
 * position is never stranded.
 *
 * An autopilot profile is identified structurally, without a schema change:
 * name `autopilot-<userId>`, agent `zone-structure`, scope USER_PAPER, and the
 * account is that same user. The operator console may not create a profile
 * with this prefix (ExecutionProfileService.upsert refuses it).
 */
import { ZONE_AGENT, ZONE_STRATEGY_ID } from './zone-execution';

export const AUTOPILOT_PREFIX = 'autopilot-';
/** The zone agent's market list name, as on the operator's zone profile. */
export const AUTOPILOT_SYMBOL = 'NSE_FNO_STOCKS';
/**
 * Bumped whenever what the customer agrees to changes; consent is recorded against it.
 * v2 (2026-12-30): the same points, and the box also names the Privacy Policy.
 */
export const AUTOPILOT_TERMS_VERSION = 'autopilot-terms-v2';
/** Written to `User.agentPaperTradingGrantedBy` by the customer's own act. Anything else is not the current agreement. */
export const AUTOPILOT_SELF_GRANT = `customer:self (${AUTOPILOT_TERMS_VERSION})`;

/** What the customer agrees to. Plain words; no instruction to trade anything. */
export const AUTOPILOT_TERMS: readonly string[] = [
  'This is paper trading with virtual money. No real money is used and no order ever reaches a broker or an exchange.',
  'When the autopilot is running, the StartOva zone agent opens and closes paper trades in your own paper account by its own rules, without asking you first.',
  'It works only inside the limits you set here, and it closes its paper trades before the session ends.',
  'Nothing here is advice. StartOva does not tell you what to trade, and past paper results say nothing about future ones.',
  'You can pause the autopilot or withdraw your consent at any time. Pausing stops new paper trades; anything already open is still managed and closed by the agent.',
];

export function autopilotEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.PAPER_AUTOPILOT ?? 'off').trim().toLowerCase() === 'on';
}

export function autopilotProfileName(userId: string): string {
  return `${AUTOPILOT_PREFIX}${userId}`;
}

/** True only for a customer's own autopilot profile, by every structural mark at once. */
export function isAutopilotProfile(p: { name: string; agent: string; accountScope: string; accountUserId: string }): boolean {
  return (
    p.name.startsWith(AUTOPILOT_PREFIX) &&
    p.agent === ZONE_AGENT &&
    p.accountScope === 'USER_PAPER' &&
    p.name === autopilotProfileName(p.accountUserId)
  );
}

/** The limits a customer may set, and the bounds the server enforces. */
export interface AutopilotMandate {
  /** % of paper equity one position may use. */
  capitalAllocationPct: number;
  /** % of paper equity one trade may lose at its stop. */
  riskPerTradePct: number;
  maxOpenPositions: number;
  maxOrdersPerDay: number;
  /** Rupees of virtual money; new paper trades stop for the day below -this. */
  maxLossPerDay: number;
}

export const MANDATE_BOUNDS: Record<keyof AutopilotMandate, { min: number; max: number; step: number }> = {
  capitalAllocationPct: { min: 5, max: 20, step: 1 },
  riskPerTradePct: { min: 0.25, max: 1, step: 0.25 },
  maxOpenPositions: { min: 1, max: 3, step: 1 },
  maxOrdersPerDay: { min: 1, max: 6, step: 1 },
  maxLossPerDay: { min: 500, max: 25_000, step: 500 },
};

export const DEFAULT_MANDATE: AutopilotMandate = {
  capitalAllocationPct: 10,
  riskPerTradePct: 0.5,
  maxOpenPositions: 1,
  maxOrdersPerDay: 3,
  maxLossPerDay: 5_000,
};

/** Names of out-of-bounds or off-step fields; empty when the mandate is valid. */
export function mandateProblems(m: AutopilotMandate): string[] {
  const out: string[] = [];
  for (const key of Object.keys(MANDATE_BOUNDS) as Array<keyof AutopilotMandate>) {
    const { min, max, step } = MANDATE_BOUNDS[key];
    const v = m[key];
    const steps = (v - min) / step;
    if (!Number.isFinite(v) || v < min || v > max || Math.abs(steps - Math.round(steps)) > 1e-9) out.push(key);
  }
  if (out.length === 0 && m.capitalAllocationPct < m.riskPerTradePct) out.push('capitalAllocationPct');
  return out;
}

/**
 * The full profile for a mandate. Everything not in the mandate is fixed by
 * the server: the agent, its one strategy, NSE cash intraday (MIS), market
 * orders, a 3R target, a 2% give-back stop, the 15:10 IST square-off, and
 * PAPER. Combined exposure is bounded by the mandate itself.
 */
export function autopilotProfileData(userId: string, m: AutopilotMandate) {
  return {
    agent: ZONE_AGENT,
    strategyId: ZONE_STRATEGY_ID,
    strategyName: 'First retest of a fresh zone',
    symbol: AUTOPILOT_SYMBOL,
    accountUserId: userId,
    accountScope: 'USER_PAPER' as const,
    environment: 'PAPER' as const,
    lots: 1,
    productType: 'MIS' as const,
    orderType: 'MARKET' as const,
    capitalAllocationPct: m.capitalAllocationPct,
    riskPerTradePct: m.riskPerTradePct,
    rewardPerTradePct: m.riskPerTradePct * 3,
    maxOpenPositions: m.maxOpenPositions,
    maxOrdersPerDay: m.maxOrdersPerDay,
    maxLossPerDay: m.maxLossPerDay,
    maxDrawdownPct: 2,
    maxPortfolioExposurePct: Math.min(60, m.capitalAllocationPct * m.maxOpenPositions),
    squareOffMinute: 910,
    trailStepPoints: 0,
  };
}

/**
 * Why entries are closed for an autopilot profile this pass, or null when open.
 * The autopilot only ever acts on Intelligence evidence records (it is the
 * zone agent), so it needs Intelligence access, which includes it (owner
 * decision 2026-12-30: no add-on), and the customer's agreement to the terms as
 * they are now: after a change it opens nothing new until they agree again.
 */
export function autopilotEntryBlock(input: { enabled: boolean; access: { allowed: boolean; reason: string }; consentCurrent: boolean }): string | null {
  if (!input.enabled) return 'PAPER_AUTOPILOT is not "on": customer autopilot entries are off platform-wide (exits and recovery still run).';
  if (!input.access.allowed) return `The customer has no Intelligence access (${input.access.reason}): no new paper entries (exits and recovery still run).`;
  if (!input.consentCurrent) return 'The customer has not agreed to the current autopilot terms: no new paper entries (exits and recovery still run).';
  return null;
}

/** A pass outcome in fixed customer words: no symbol, price, level or internal reason. */
export type AutopilotPassWord = 'unavailable' | 'running' | 'paused' | 'stopped_today' | 'off_hours' | 'halted' | 'not_running';

export const PASS_TEXT: Record<AutopilotPassWord, string> = {
  unavailable: 'The agent is not taking new paper trades right now. Anything already open is still managed.',
  running: 'Running: the agent checked for setups on its last pass.',
  paused: 'Paused: no new paper trades. Anything already open is still managed.',
  stopped_today: 'No new paper trades today: a limit you set was reached, or the agent\'s own checks said no.',
  off_hours: 'Outside market hours.',
  halted: 'Paused by StartOva for all accounts. Anything already open is still managed.',
  not_running: 'The agent has not checked your account yet.',
};

export function passWord(outcome: string | null, running: boolean): AutopilotPassWord {
  if (!running) return 'paused';
  switch (outcome) {
    case null:
      return 'not_running';
    case 'ran':
      return 'running';
    case 'market-closed':
      return 'off_hours';
    case 'halted':
      return 'halted';
    case 'disabled':
      return 'unavailable';
    default:
      return 'stopped_today';
  }
}
