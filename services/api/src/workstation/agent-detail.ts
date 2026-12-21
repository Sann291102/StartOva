/**
 * One agent, in detail, for the Intelligence screen's agent drawer: what it
 * is, when it is supposed to run, whether it actually ran (from its own runs,
 * never assumed), what it reported, and how it voted.
 *
 * Pure functions. `WorkstationService.agentDetail` reads the rows.
 */
import { COMPONENTS } from '@startova/ai-core';
import { bannedWording } from './evidence-record';

export type AgentHealthStatus = 'reporting' | 'failing' | 'overdue' | 'quiet';

export const AGENT_HEALTH_LABEL: Record<AgentHealthStatus, string> = {
  reporting: 'Reporting: its last run finished',
  failing: 'Its last run failed',
  overdue: 'Overdue: no run for three of its intervals while the market is open',
  quiet: 'No run in the last 24 hours',
};

export interface AgentHealth {
  status: AgentHealthStatus;
  statusLabel: string;
  /** Runs the agent took part in over the last 24 h (every caller's, counts only). */
  runs24h: number;
  ok24h: number;
  failed24h: number;
  running: number;
  lastRunAt: string | null;
  lastOkAt: string | null;
  lastFailedAt: string | null;
  /** Median duration of the finished runs, ms; null when none finished. */
  medianMs: number | null;
}

export interface AgentRunRow {
  status: string;
  error: boolean;
  startedAt: Date;
  finishedAt: Date | null;
  durationMs: number | null;
}

/** Overdue after this many missed intervals, so one slow pass is not an alarm. */
export const OVERDUE_INTERVALS = 3;

/**
 * Health from the agent's own runs (newest first). `inSession` says whether
 * the schedule applies right now (a session-bound agent is not overdue at
 * night). Nothing here is inferred from a schedule alone: no runs is "quiet".
 */
export function agentHealth(runsNewestFirst: ReadonlyArray<AgentRunRow>, cadenceMs: number | null, inSession: boolean, now: number): AgentHealth {
  const failed = (r: AgentRunRow) => r.status === 'error' || r.error;
  const finished = runsNewestFirst.filter((r) => r.status !== 'running' || r.finishedAt !== null);
  const durations = finished
    .map((r) => (r.durationMs ?? (r.finishedAt ? r.finishedAt.getTime() - r.startedAt.getTime() : null)))
    .filter((d): d is number => typeof d === 'number' && Number.isFinite(d) && d >= 0)
    .sort((a, b) => a - b);
  const median = durations.length ? durations[Math.floor((durations.length - 1) / 2)] : null;
  const lastOk = runsNewestFirst.find((r) => r.status === 'ok' && !r.error);
  const lastFailed = runsNewestFirst.find(failed);
  const newest = runsNewestFirst[0];
  const newestFinished = finished[0];

  let status: AgentHealthStatus;
  if (!newest) status = 'quiet';
  else if (newestFinished && failed(newestFinished)) status = 'failing';
  else if (cadenceMs && inSession && now - newest.startedAt.getTime() > OVERDUE_INTERVALS * cadenceMs) status = 'overdue';
  else status = 'reporting';

  const iso = (d: Date | undefined | null) => (d ? d.toISOString() : null);
  return {
    status,
    statusLabel: AGENT_HEALTH_LABEL[status],
    runs24h: runsNewestFirst.length,
    ok24h: runsNewestFirst.filter((r) => r.status === 'ok' && !r.error).length,
    failed24h: runsNewestFirst.filter(failed).length,
    running: runsNewestFirst.filter((r) => r.status === 'running' && r.finishedAt === null).length,
    lastRunAt: iso(newest?.startedAt),
    lastOkAt: iso(lastOk ? (lastOk.finishedAt ?? lastOk.startedAt) : null),
    lastFailedAt: iso(lastFailed ? (lastFailed.finishedAt ?? lastFailed.startedAt) : null),
    medianMs: median,
  };
}

/**
 * Catalog text a customer may read: none of the banned trade wording, no
 * environment variable names and no internal routes. Anything else is dropped,
 * not rewritten.
 */
export function customerText(s: string | null | undefined): string | null {
  if (!s) return null;
  if (bannedWording(s).length) return null;
  if (/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/.test(s)) return null;
  if (/(^|\s)\/[a-z]/.test(s)) return null;
  return s;
}

export interface AgentSchedule {
  /** Expected interval between runs, ms; null = runs when something asks. */
  cadenceMs: number | null;
  /** What starts a run, in plain words, when that text is fit to show. */
  trigger: string | null;
  /** Runs only around the Indian exchange session. */
  sessionBound: boolean;
}

export interface AgentIdentity {
  kind: string;
  schedule: AgentSchedule;
  /** The finding it produces, in one phrase, when fit to show. */
  produces: string | null;
}

/** The pipeline agents run on every closed 5-minute candle in market hours. */
const SESSION_BOUND_SYSTEMS = new Set(['intelligence', 'autonomous']);

export function agentIdentity(system: string, agent: string): AgentIdentity | null {
  const c = COMPONENTS.find((x) => x.telemetry.system === system && x.telemetry.agent === agent);
  if (!c) return null;
  return {
    kind: c.kind,
    schedule: {
      cadenceMs: c.cadenceMs,
      trigger: customerText(c.trigger),
      // The session bounds a scheduled run only: an agent that runs when
      // something asks (cadence null) runs whenever it is asked, market open or not.
      sessionBound: c.cadenceMs != null && (c.sessionBound === true || SESSION_BOUND_SYSTEMS.has(system)),
    },
    produces: customerText(c.findings),
  };
}
