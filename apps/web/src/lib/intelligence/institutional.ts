'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { ProofItem, SetupStep } from '@/lib/trade/setup';

/** Mirrors `InstitutionalOverview` in services/api/src/institutional/institutional-view.service.ts. */
export interface InstAgent { id: string; name: string; role: string; state: 'working' | 'waiting' | 'off' | 'attention'; doing: string; facts: Array<{ label: string; value: string }> }
export type InstState = 'swept' | 'moved' | 'waiting_return' | 'returned' | 'ended';
export interface InstSetup {
  id: string; symbol: string; kind: 'STOCK' | 'INDEX'; side: 'long' | 'short'; state: InstState; ended: string | null; sweepAt: string; candleAt: string; returnedAt: string | null; stepsDone: number; steps: SetupStep[];
  proof: { at: string; items: ProofItem[] } | null;
  /** Admin accounts only. */
  watch: { result: string; r: number | null; plan: { entry: number; stop: number; target: number } | null } | null;
}
export interface InstTally { trades: number; winners: number; averageR: number | null; plusMinus: number | null; targets: number; stops: number }
export interface InstTrade { intentId: string; agent: string; symbol: string; contract: string; side: 'long' | 'short'; state: string; quantity: number; entry: number; entryAt: string; now: number | null; exit: number | null; exitAt: string | null; exitReason: string | null; result: number | null }
export interface InstOverview {
  status: 'ok' | 'off'; at: string; rulesVersion: string; day: string | null; gate: { allowed: boolean; code: string; text: string }; agents: InstAgent[];
  counts: Record<'swept' | 'moved' | 'waiting' | 'returned' | 'ended', number>; more: number; dayReadings: ProofItem[]; setups: InstSetup[]; admin: boolean;
  owner: {
    trades: InstTrade[]; watched: { trades: number; averageR: number | null };
    test: { finishedAt: string; symbols: number; read: number; passed: boolean; days: { from: string; to: string; unseenFrom: string } | null; all: InstTally; earlier: InstTally; unseen: InstTally; random: InstTally; without: Array<{ label: string; tally: InstTally; helps: boolean | null }>; conditions: Array<{ key: string; label: string; passed: boolean }> } | null;
  } | null;
}

/** The scan reads a candle every five minutes and the traders look every ten seconds; fifteen seconds shows both in time. */
export function useInstitutional() {
  return useQuery({ queryKey: ['intelligence', 'institutional'], queryFn: () => api('/institutional/overview') as Promise<InstOverview>, refetchInterval: 15_000, staleTime: 10_000, retry: 1 });
}

export const STATE_WORDS: Record<InstState, string> = { swept: 'Swept, waiting for a strong move', moved: 'Moved, waiting for a break of structure', waiting_return: 'Waiting for the return to the block', returned: 'Back at the block', ended: 'Ended' };
/** A figure in R with its sign: 1R is what the trade risked. */
export const inR = (n: number | null): string => (n === null ? '–' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}R`);
