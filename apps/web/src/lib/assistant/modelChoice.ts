import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, getToken } from '@/lib/api';
import { qk } from '@/lib/query/keys';

/** `GET /ai/models`. A customer gets `locked`, `ready` or `no_key`, an admin what is really known. */
export interface ModelRow {
  id: string;
  label: string;
  company: string;
  state: 'works' | 'failed' | 'untested' | 'no_key' | 'locked' | 'ready';
  failure?: keyof typeof FAILED;
  seconds?: number;
  /** The server setting that is missing. */
  key?: string;
  costUsd?: number;
}
const FAILED = { key_refused: 'Key not accepted', no_credit: 'No credit left', no_model: 'Not open to this account', busy: 'Busy right now', slow: 'Took too long', rejected: 'Did not accept the question', down: 'Cannot be reached' };

export const canPick = (m: ModelRow) => m.state !== 'no_key' && m.state !== 'locked';

export const stateWords = (m: ModelRow): string =>
  m.state === 'locked' ? 'Locked' : m.state === 'ready' ? 'Open in your plan' : m.state === 'works' ? `Works${m.seconds === undefined ? '' : `, ${m.seconds} s`}` : m.state === 'failed' ? FAILED[m.failure ?? 'down'] : m.state === 'untested' ? 'Connected, not tested yet' : 'Not connected';

const KEPT = 'startova.tara.model';
const kept = () => { try { return localStorage.getItem(KEPT); } catch { return null; } };

/**
 * The model the next question goes to. Set only once the server said this account may
 * choose and the company is connected, so a choice left in the browser by somebody else
 * is never sent.
 */
let active: string | null = null;
export const activeModel = () => active;

export function useModelChoice(open: boolean) {
  const client = useQueryClient();
  const q = useQuery({ queryKey: qk.ai.models(), queryFn: () => api('/ai/models') as Promise<{ admin: boolean; models: ModelRow[] }>, enabled: open && Boolean(getToken()), staleTime: 30_000, retry: false });
  const [wanted, setWanted] = useState(kept);
  const [checking, setChecking] = useState<string | null>(null);
  const models = q.data?.models ?? [];
  const chosen = models.find((m) => m.id === wanted && canPick(m)) ?? null;
  const id = chosen?.id ?? null;
  useEffect(() => { active = id; return () => { active = null; }; }, [id]);

  return {
    shown: q.data !== undefined,
    admin: q.data?.admin === true,
    locked: models.some((m) => m.state === 'locked'),
    models,
    chosen,
    checking,
    reload: () => void q.refetch(),
    choose(next: string | null) {
      setWanted(next);
      try { if (next) localStorage.setItem(KEPT, next); else localStorage.removeItem(KEPT); } catch { /* it holds until the page is left */ }
    },
    /** One short real question, on a press and never by itself: it costs a little. */
    async check(model: string) {
      setChecking(model);
      try {
        const row = (await api('/ai/models/check', { method: 'POST', body: JSON.stringify({ model }) })) as ModelRow;
        client.setQueryData<{ admin: boolean; models: ModelRow[] }>(qk.ai.models(), (old) => old && { ...old, models: old.models.map((m) => (m.id === model ? row : m)) });
      } catch { void q.refetch(); } finally { setChecking(null); }
    },
  };
}
