'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { fetchQuotes, type LiveQuote } from '@/lib/marketData';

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
  system: 'sentinel' | 'autonomous';
  name: string;
  label: string;
  role: string;
  state: AgentRunState;
  lastSeen: string | null;
  detail: string | null;
  transitions24h: number;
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

export const intelligenceKeys = {
  agents: ['intelligence', 'agents'] as const,
  core: ['intelligence', 'core'] as const,
  activity: (system: string) => ['intelligence', 'activity', system] as const,
  quotes: (symbols: string) => ['intelligence', 'quotes', symbols] as const,
};

/** Agent states change within seconds while a pass runs; 10 s matches the Sentinel workspace's own cadence. */
const AGENT_POLL_MS = 10_000;
const QUOTE_POLL_MS = 5_000;

export function useWorkstationAgents() {
  return useQuery({
    queryKey: intelligenceKeys.agents,
    queryFn: () => api('/workstation/agents') as Promise<WorkstationAgent[]>,
    refetchInterval: AGENT_POLL_MS,
    retry: 1,
  });
}

export function useWorkstationCore() {
  return useQuery({
    queryKey: intelligenceKeys.core,
    queryFn: () => api('/workstation/core') as Promise<WorkstationCore>,
    refetchInterval: 30_000,
    retry: 1,
  });
}

export function useWorkstationActivity(system: 'all' | 'sentinel' | 'autonomous') {
  return useInfiniteQuery({
    queryKey: intelligenceKeys.activity(system),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '25' });
      if (system !== 'all') params.set('system', system);
      if (pageParam) params.set('cursor', pageParam);
      return api(`/workstation/activity?${params}`) as Promise<{ items: WorkstationRun[]; nextCursor: string | null }>;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 15_000,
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
