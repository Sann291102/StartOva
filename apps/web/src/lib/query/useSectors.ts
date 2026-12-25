'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useSessionStore } from '@/lib/store/sessionStore';
import { qk } from './keys';

interface Answer { sectors: Record<string, string>; industries?: Record<string, string>; marketCapCr?: Record<string, number> }
const NONE: Record<string, string> = {};
const NO_CAPS: Record<string, number> = {};

/**
 * Which sector and industry each stock belongs to, and its market value (its
 * weight in the sector). It hardly ever changes, but the server fills it one
 * stock at a time, so an open page asks again: it used to keep a half-filled
 * answer for an hour.
 */
export function useSectors() {
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const { data, isPending } = useQuery({
    queryKey: qk.markets.sectors(),
    queryFn: () => api('/markets/sectors') as Promise<Answer>,
    enabled: signedIn,
    staleTime: 5 * 60_000,
    refetchInterval: 10 * 60_000,
  });
  return { sectorOf: data?.sectors ?? NONE, industryOf: data?.industries ?? NONE, capOf: data?.marketCapCr ?? NO_CAPS, loading: isPending };
}
