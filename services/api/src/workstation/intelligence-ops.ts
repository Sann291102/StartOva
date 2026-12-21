import type { SkipReason, UserCarryOver } from './sentinel-carry-over';

/**
 * PR E: the pure parts of the admin "Intelligence operations" view, pinned by
 * intelligence-ops.spec.ts. Everything here summarises rows the service has
 * already read; nothing reads or writes the database.
 */

/** Newest passes listed on the page. */
export const OPS_RECENT_RUNS = 20;
/** Upper bound on the watch rows read for the carry-over preview. */
export const OPS_CARRY_OVER_READ_LIMIT = 20_000;

export type RunStatus = 'running' | 'ok' | 'error' | 'credential';

export interface RunRow {
  runId: string;
  trigger: string;
  status: string;
  marketOpen: boolean;
  candleAt: Date | null;
  stage: string | null;
  outcome: unknown;
  decisions: unknown;
  startedAt: Date;
  finishedAt: Date | null;
}

export interface RunView {
  runId: string;
  trigger: string;
  status: string;
  marketOpen: boolean;
  candleAt: string | null;
  stage: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  /** Open setups the pass recorded; null for passes from before decisions were stored. */
  decisions: number | null;
  outcome: { setups: number; waiting: number; retesting: number; ready: number; invalidated: number } | null;
}

export interface RunSummary {
  /** Passes started in the last 24 hours, by status. */
  last24h: Record<RunStatus, number> & { other: number; total: number };
  /** Median duration of the passes that finished ok in the last 24 hours (a pass stopped by a Dhan login finishes in moments and would hide the real time). */
  medianDurationMs: number | null;
  lastOkAt: string | null;
  recent: RunView[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function outcomeOf(raw: unknown): RunView['outcome'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  return { setups: num(o.setups), waiting: num(o.waiting), retesting: num(o.retesting), ready: num(o.ready), invalidated: num(o.invalidated) };
}

export function runView(r: RunRow): RunView {
  return {
    runId: r.runId,
    trigger: r.trigger,
    status: r.status,
    marketOpen: r.marketOpen,
    candleAt: r.candleAt ? r.candleAt.toISOString() : null,
    stage: r.stage,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
    durationMs: r.finishedAt ? Math.max(0, r.finishedAt.getTime() - r.startedAt.getTime()) : null,
    decisions: Array.isArray(r.decisions) ? r.decisions.length : null,
    outcome: outcomeOf(r.outcome),
  };
}

/**
 * `day` is every pass started in the 24 hours before `now`; `recent` the
 * newest few. `lastOk` is the newest pass that finished ok, whenever it was.
 */
export function summariseRuns(day: readonly RunRow[], recent: readonly RunRow[], lastOk: RunRow | null, now: Date): RunSummary {
  const last24h = { running: 0, ok: 0, error: 0, credential: 0, other: 0, total: 0 };
  const durations: number[] = [];
  const since = now.getTime() - DAY_MS;
  for (const r of day) {
    if (r.startedAt.getTime() < since) continue;
    last24h.total += 1;
    if (r.status === 'running' || r.status === 'ok' || r.status === 'error' || r.status === 'credential') last24h[r.status] += 1;
    else last24h.other += 1;
    if (r.status === 'ok' && r.finishedAt) durations.push(Math.max(0, r.finishedAt.getTime() - r.startedAt.getTime()));
  }
  durations.sort((a, b) => a - b);
  const mid = durations.length >> 1;
  const medianDurationMs = durations.length === 0 ? null : durations.length % 2 ? durations[mid] : Math.round((durations[mid - 1] + durations[mid]) / 2);
  return {
    last24h,
    medianDurationMs,
    lastOkAt: lastOk?.finishedAt ? lastOk.finishedAt.toISOString() : null,
    recent: recent.slice(0, OPS_RECENT_RUNS).map(runView),
  };
}

export interface CarryOverPreview {
  watchesRead: number;
  /** True when more watch rows exist than were read; the numbers then cover the newest only. */
  truncated: boolean;
  customers: number;
  /** Customers with at least one symbol still to pin. */
  customersToPin: number;
  toPin: number;
  skipped: Record<SkipReason, number>;
}

/** What `scripts/sentinel-carry-over.ts --apply` would add now, as counts only (no user ids, no symbols). */
export function summariseCarryOver(plan: readonly UserCarryOver[], watchesRead: number, truncated: boolean): CarryOverPreview {
  const skipped: Record<SkipReason, number> = { not_scanned: 0, invalid_symbol: 0, already_pinned: 0, pin_limit: 0 };
  let toPin = 0;
  let customersToPin = 0;
  for (const p of plan) {
    toPin += p.pin.length;
    if (p.pin.length) customersToPin += 1;
    for (const s of p.skipped) skipped[s.reason] += 1;
  }
  return { watchesRead, truncated, customers: plan.length, customersToPin, toPin, skipped };
}
