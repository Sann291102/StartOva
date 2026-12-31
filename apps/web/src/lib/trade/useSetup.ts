'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { SetupAnswer } from './setup';
import { setupParam, type SetupRef } from './setup-ref';

/** The setup behind one trade. An open trade is read again, because its stop moves and it may close. */
export function useSetup(ref: SetupRef | null) {
  return useQuery({
    queryKey: ['setup', ref ? setupParam(ref) : ''],
    queryFn: () => api(`/setups/${ref!.kind}/${ref!.id}`) as Promise<SetupAnswer>,
    enabled: ref !== null, retry: 1, staleTime: 5_000,
    refetchInterval: (q) => { const d = q.state.data; return d?.status === 'ok' && d.setup.live?.status === 'closed' ? false : 15_000; },
  });
}
