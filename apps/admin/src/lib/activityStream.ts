import type { AgentActivityFrame, AgentActivityRow, AgentRunFrame } from '@/lib/api';
import type { StreamEntry } from '@/components/orchestrator/ActivityStream';

/**
 * Derive a stable, deterministic canonical key for an AgentActivity event.
 *
 * 1. When a canonical UUID `id` exists (stamped at emission in `@startova/ai-core`
 *    and persisted untouched to Postgres `AgentActivity.id`), both the live SSE
 *    frame and the historical backfill row share `act:<id>`, guaranteeing
 *    1-to-1 deduplication across live + history + reconnects AND keeping two
 *    distinct events emitted in the same millisecond separate.
 * 2. When a legacy/external frame has no `id`, derive a content signature
 *    including `detail`, `peer`, and `durationMs` so distinct actions in the
 *    same ms (e.g. `contracts` vs `signals` both calling `trackAgent` at ms T)
 *    receive distinct keys, while an exact replay deduplicates cleanly.
 */
export function activityEntryKey(input: {
  id?: string | null;
  runId: string;
  agent: string;
  at: number;
  state: string;
  peer?: string | null;
  detail?: string | null;
  durationMs?: number | null;
}): string {
  if (input.id) return `act:${input.id}`;
  return [
    'actf',
    input.runId,
    input.agent,
    input.at,
    input.state,
    input.peer ?? '',
    input.durationMs ?? '',
    input.detail ?? '',
  ].join('|');
}

export function entryFromLiveActivity(event: AgentActivityFrame): StreamEntry {
  return {
    key: activityEntryKey(event),
    at: event.at,
    agent: event.agent,
    kind: 'activity',
    state: event.state,
    peer: event.peer,
    detail: event.detail,
    durationMs: event.durationMs,
  };
}

export function entryFromHistoricalActivity(row: AgentActivityRow): StreamEntry {
  const at = Date.parse(row.createdAt);
  return {
    key: activityEntryKey({
      id: row.id,
      runId: row.runId,
      agent: row.agent,
      at,
      state: row.state,
      peer: row.peer,
      detail: row.detail,
      durationMs: row.durationMs,
    }),
    at,
    agent: row.agent,
    kind: 'activity',
    state: row.state,
    peer: row.peer ?? undefined,
    detail: row.detail ?? undefined,
    durationMs: row.durationMs ?? undefined,
    historical: true,
  };
}

export function entryFromRun(event: AgentRunFrame): StreamEntry {
  return {
    key: `run:${event.runId}:${event.phase}`,
    at: event.at,
    agent: event.trigger ?? 'run',
    kind: 'run',
    phase: event.phase,
    status: event.status,
    durationMs: event.durationMs,
    symbol: event.symbol,
  };
}

/**
 * Merge incoming entries into the current stream buffer, guaranteeing unique
 * `entry.key` values, newest-first order, and bounded length. When both a live
 * entry and a historical entry share the same canonical key, the live entry
 * wins (clearing the muted `historical` flag).
 */
export function mergeStreamEntries(
  existing: StreamEntry[],
  incoming: StreamEntry[],
  maxEntries: number,
): StreamEntry[] {
  const byKey = new Map<string, StreamEntry>();

  for (const item of existing) {
    byKey.set(item.key, item);
  }

  for (const item of incoming) {
    const prev = byKey.get(item.key);
    if (!prev) {
      byKey.set(item.key, item);
    } else if (prev.historical && !item.historical) {
      // Live SSE event upgrades a seeded historical row in-place without duplicating it.
      byKey.set(item.key, item);
    }
  }

  return Array.from(byKey.values())
    .sort((a, b) => b.at - a.at)
    .slice(0, maxEntries);
}
