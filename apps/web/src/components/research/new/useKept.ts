'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchResearchPreferences, saveResearchPreferences, type ResearchPreferences, type SavedResearchEntry } from '@/lib/research/storage';

const KEY = ['research', 'prefs'];
/** The server keeps 8 KB per person for this. Fewer visits leave more room for notes. */
const VISITS = 10;

export const useKept = () => useQuery({ queryKey: KEY, queryFn: fetchResearchPreferences, staleTime: 60_000, retry: 1 });

let last: Promise<unknown> = Promise.resolve();
/** One change after the other, each on what the server holds now: a visit never writes over a note. */
export function changeKept(change: (now: ResearchPreferences) => ResearchPreferences): Promise<ResearchPreferences> {
  const work = async () => {
    const value = change(await fetchResearchPreferences());
    await saveResearchPreferences(value);
    return value;
  };
  // The lock makes other tabs of this browser wait too.
  const next = last.catch(() => undefined).then(() => (navigator.locks ? navigator.locks.request('startova-research', work).then((v) => v) : work()));
  last = next;
  return next;
}

export const visited = (symbol: string) => (now: ResearchPreferences): ResearchPreferences => ({
  ...now,
  history: [{ symbol, periodType: 'annual' as const, viewedAt: new Date().toISOString() }, ...now.history.filter((h) => h.symbol !== symbol)].slice(0, VISITS),
});

export function useKeepResearch() {
  const client = useQueryClient();
  const [status, setStatus] = useState('');
  const run = async (change: (now: ResearchPreferences) => ResearchPreferences, done: string) => {
    setStatus('Saving…');
    try {
      client.setQueryData(KEY, await changeKept(change));
      setStatus(done);
      return true;
    } catch (e) {
      const text = e instanceof Error ? e.message : '';
      setStatus(/too large/i.test(text) ? 'There is no room left. Delete an older entry first.' : 'It could not be saved. Try again.');
      return false;
    }
  };
  return {
    status,
    keep: (entry: Pick<SavedResearchEntry, 'symbol' | 'kind' | 'title' | 'body'>) =>
      run((now) => ({ ...now, saved: [{ ...entry, id: crypto.randomUUID(), periodType: 'annual' as const, createdAt: new Date().toISOString() }, ...now.saved] }), 'Saved'),
    drop: (id: string) => run((now) => ({ ...now, saved: now.saved.filter((s) => s.id !== id) }), 'Deleted'),
  };
}
