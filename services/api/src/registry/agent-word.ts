import type { DerivedStatus } from './component-status';

/**
 * The one word both apps show for an agent.
 *
 * `deriveStatus` decides from measurements; this only turns its ten operator
 * statuses into the seven words a person reads. The customer screen and the
 * console both take their word from here, so they cannot disagree. A part that
 * has reported nothing is never "working" and never "online".
 */
export type AgentWord = 'working' | 'idle' | 'late' | 'failed' | 'offline' | 'off' | 'silent';

export const AGENT_WORD_LABEL: Record<AgentWord, string> = {
  working: 'Working now',
  idle: 'Online, idle',
  late: 'Late',
  failed: 'Last run failed',
  offline: 'Offline, market closed',
  off: 'Switched off',
  silent: 'No report in 24 hours',
};

const REPORT_WINDOW_MS = 24 * 3_600_000;

/** `inWork`: a transition of a run that is still open was seen just now. */
export function agentWord(s: Pick<DerivedStatus, 'status' | 'lastWorkAt'>, inWork: boolean, now: Date): AgentWord {
  if (s.status === 'disabled') return 'off';
  if (inWork) return 'working';
  if (s.status === 'failing') return 'failed';
  if (s.status === 'stale') return 'late';
  // It works in market hours only and the market is closed, so nothing is due.
  if (s.status === 'dormant') return 'offline';
  // Waiting for a request: that it is there at all is only known when it
  // reported within the day.
  const reported = s.lastWorkAt !== null && now.getTime() - s.lastWorkAt.getTime() <= REPORT_WINDOW_MS;
  return reported ? 'idle' : 'silent';
}
