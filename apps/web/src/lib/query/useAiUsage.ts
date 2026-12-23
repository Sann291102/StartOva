'use client';

import { useQuery } from '@tanstack/react-query';
import { api, getToken } from '@/lib/api';
import { qk } from './keys';

/** `GET /ai/usage`: the signed-in user's AI allowance for today (India time). */
export interface AiUsage {
  enforced: boolean;
  exempt: boolean;
  period: 'day';
  timeZone: 'Asia/Kolkata';
  resetsAt: string;
  requests: { used: number; limit: number; remaining: number };
  tokens: { used: number; limit: number; remaining: number };
  maxTokensPerRequest: number;
}

/**
 * Today's AI allowance. Only fetched for a signed-in user; `refetch()` it after
 * a Tara turn so the remaining count follows what the server counted, never a
 * number kept in the browser.
 */
export function useAiUsage(enabled = true) {
  return useQuery({
    queryKey: qk.ai.usage(),
    queryFn: () => api('/ai/usage') as Promise<AiUsage>,
    enabled: enabled && Boolean(getToken()),
    staleTime: 30_000,
    retry: false,
  });
}

/** The one line under Tara's input, or null when there is nothing true to say. */
export function aiUsageLine(u: AiUsage | undefined | null): string | null {
  if (!u) return null;
  if (u.exempt) return `Admin: AI not limited (${u.requests.used} used today)`;
  if (!u.enforced) return `${u.requests.used} AI questions used today`;
  const left = u.tokens.remaining <= 0 ? 0 : u.requests.remaining;
  return `${left} of ${u.requests.limit} AI questions left today. Resets at midnight IST.`;
}
