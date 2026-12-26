'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { DailyFigures, DailyHistory } from '@/lib/markets/daily';
import { useSessionStore } from '@/lib/store/sessionStore';
import { qk } from './keys';

const NONE: Record<string, DailyFigures> = {};

/** What the stored daily candles say about each stock. It changes once a day; empty until the server has collected it. */
export function useDaily() {
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const { data, isPending } = useQuery({ queryKey: qk.markets.daily(), queryFn: () => api('/markets/daily') as Promise<DailyHistory>, enabled: signedIn, staleTime: 30 * 60_000 });
  return { names: data?.names ?? NONE, day: data?.day ?? null, loading: signedIn && isPending, has: !!data?.day };
}
