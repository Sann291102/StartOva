/**
 * Who may open StartOva Intelligence (`/workstation/*`): M5 phase 3.
 *
 * Owner decision (2026-12-20), a backward-compatible add-on gate:
 *
 *   1. Existing Sentinel subscribers keep access automatically.
 *   2. They are never charged and never asked to buy the add-on.
 *   3. New subscribers need the Intelligence add-on.
 *   4. Admins can grant or revoke access with a reason, an expiry date and an
 *      audit log.
 *   5. Checkout stays disabled until its own phase.
 *   6. Switching the gate on never revokes an existing customer's access
 *      unexpectedly.
 *
 * Pure: the service gathers the facts, this decides. Order of precedence:
 *
 *   an admin override for the add-on (newest unexpired)  → wins, either way
 *   a plan that grants the add-on                        → allowed
 *   gate off (or misconfigured)                          → today's rule: the `sentinel` capability
 *   Sentinel access now, and Sentinel held before the cutoff → allowed ("existing subscriber")
 *   otherwise                                            → the add-on is required
 *
 * "Existing" is decided by a cutoff instant (`INTELLIGENCE_ADDON_CUTOFF`): a
 * user who held Sentinel through a subscription or an admin grant created
 * before it is an existing subscriber, also after renewing or buying another
 * pass. A gate switched on without a valid cutoff stays off, so a typo can
 * never lock existing customers out (rule 6).
 */

/** The add-on's capability key, granted by a plan or an admin override. */
export const INTELLIGENCE_ADDON = 'intelligence_addon';
/** The capability existing subscribers hold. */
export const SENTINEL = 'sentinel';
/** The agents and their paper trading: granted by Gold, Premium and every plan sold before the three plans. */
export const AGENTS = 'intelligence_agents';

export type AccessGate =
  | { mode: 'off' }
  | { mode: 'on'; cutoff: Date }
  /** Asked to be on, but the cutoff is missing or invalid: behaves exactly like off. */
  | { mode: 'misconfigured'; problem: 'cutoff_missing' | 'cutoff_invalid' | 'cutoff_in_future' };

export function accessGate(env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): AccessGate {
  if ((env.INTELLIGENCE_ADDON_GATE ?? '').trim().toLowerCase() !== 'on') return { mode: 'off' };
  const raw = (env.INTELLIGENCE_ADDON_CUTOFF ?? '').trim();
  if (!raw) return { mode: 'misconfigured', problem: 'cutoff_missing' };
  // An explicit instant only: a bare date would be read in the server's timezone.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(raw)) return { mode: 'misconfigured', problem: 'cutoff_invalid' };
  const cutoff = new Date(raw);
  if (Number.isNaN(cutoff.getTime())) return { mode: 'misconfigured', problem: 'cutoff_invalid' };
  // A cutoff in the future would let new subscribers in as "existing" until it passes;
  // refuse it rather than guess which was meant.
  if (cutoff.getTime() > now.getTime()) return { mode: 'misconfigured', problem: 'cutoff_in_future' };
  return { mode: 'on', cutoff };
}

export type AccessReason =
  | 'admin_grant'
  | 'admin_revoked'
  | 'sentinel'
  | 'addon_plan'
  | 'existing_sentinel'
  | 'addon_required'
  | 'no_sentinel';

export interface AccessFacts {
  /** Newest unexpired admin override for the add-on, if any. */
  override: { granted: boolean; expiresAt: Date | null } | null;
  /** The `sentinel` capability today (subscription, trial, grace or override; quota included). */
  sentinelNow: boolean;
  /** A live plan grants the add-on. */
  addonPlan: boolean;
  /** Sentinel was held through a subscription or grant created before the cutoff. */
  sentinelBeforeCutoff: boolean;
}

export interface AccessDecision {
  allowed: boolean;
  reason: AccessReason;
  /** Whether the add-on gate is in force (misconfigured counts as off). */
  gate: 'on' | 'off';
  /** Set when an admin decision is in force and ends on its own. */
  until: string | null;
  /** Whether the agents are open too. Never true while `allowed` is false. */
  agents: boolean;
}

/**
 * The agents open from Gold up (owner decision 2027-01-01). Nobody who had them
 * before loses them: an admin grant of Intelligence, or an older one of
 * `sentinel`, opened everything and still does.
 */
export function decideAgents(d: { allowed: boolean; reason: AccessReason }, f: { agentsPlan: boolean; sentinelOverride: boolean }): boolean {
  return d.allowed && (f.agentsPlan || f.sentinelOverride || d.reason === 'admin_grant');
}

export function decideAccess(gate: AccessGate, facts: AccessFacts): Omit<AccessDecision, 'agents'> {
  const on = gate.mode === 'on';
  const base = { gate: on ? ('on' as const) : ('off' as const), until: null };
  if (facts.override) {
    const until = facts.override.expiresAt ? facts.override.expiresAt.toISOString() : null;
    return facts.override.granted ? { ...base, allowed: true, reason: 'admin_grant', until } : { ...base, allowed: false, reason: 'admin_revoked', until };
  }
  // A plan that sells the add-on counts in either mode (none exists until checkout does).
  if (facts.addonPlan) return { ...base, allowed: true, reason: 'addon_plan' };
  if (!on) return facts.sentinelNow ? { ...base, allowed: true, reason: 'sentinel' } : { ...base, allowed: false, reason: 'no_sentinel' };
  if (facts.sentinelNow && facts.sentinelBeforeCutoff) return { ...base, allowed: true, reason: 'existing_sentinel' };
  return { ...base, allowed: false, reason: 'addon_required' };
}

/** Plain words for the locked view and the admin page. No price, no checkout link. */
export const ACCESS_TEXT: Record<AccessReason, string> = {
  admin_grant: 'Access granted by StartOva.',
  admin_revoked: 'Access to Intelligence was withdrawn by StartOva. Contact support if you think this is a mistake.',
  sentinel: 'Included with your current plan.',
  addon_plan: 'Included with your Intelligence add-on.',
  existing_sentinel: 'Included for existing subscribers, at no extra cost.',
  addon_required: 'Intelligence is an add-on for new subscribers. It is not on sale yet.',
  no_sentinel: 'Intelligence opens with a StartOva Intelligence pass.',
};

/** Said where the agents would be, to somebody whose plan does not open them. */
export const AGENTS_TEXT = 'The agents are part of the Gold plan.';

/** Limits for an admin grant or revoke. */
export const ADMIN_REASON_MIN = 8;
export const ADMIN_REASON_MAX = 300;
export const ADMIN_MAX_DAYS = 400;

/** Why an admin expiry is refused, or null when it is acceptable. */
export function expiryProblem(expiresAt: Date, now: Date = new Date()): 'in_past' | 'too_far' | null {
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) return 'in_past';
  if (expiresAt.getTime() - now.getTime() > ADMIN_MAX_DAYS * 86_400_000) return 'too_far';
  return null;
}
