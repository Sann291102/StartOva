'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useSessionStore } from '@/lib/store/sessionStore';
import { qk } from './keys';

const NONE: Record<string, string> = {};

/** Which sector each stock belongs to. It hardly ever changes; empty until the server has filled it. */
export function useSectors() {
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const { data, isPending } = useQuery({
    queryKey: qk.markets.sectors(),
    queryFn: () => api('/markets/sectors') as Promise<{ sectors: Record<string, string> }>,
    enabled: signedIn,
    staleTime: 60 * 60_000,
  });
  return { sectorOf: data?.sectors ?? NONE, loading: isPending };
}
