'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useSessionStore } from '@/lib/store/sessionStore';
import { qk } from './keys';

export interface WatchlistItem {
  id: string;
  symbol: string;
  /** "24000 CE 30 Dec 2026" for an option contract, else empty. */
  contract: string;
  name: string;
}
export interface Watchlist {
  id: string;
  name: string;
  items: WatchlistItem[];
}
export interface Watchlists {
  lists: Watchlist[];
  limits: { lists: number; items: number };
}
export type NewWatchlistItem = { symbol: string; name?: string; contract?: string };

/** Every list of the person. Home, Trade, Research and Markets read this one answer. */
export function useWatchlists() {
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  return useQuery({ queryKey: qk.markets.watchlists(), queryFn: () => api('/watchlists') as Promise<Watchlists>, enabled: signedIn });
}

type Change =
  | { do: 'create'; name: string }
  | { do: 'rename'; id: string; name: string }
  | { do: 'delete'; id: string }
  | { do: 'add'; id: string; items: NewWatchlistItem[] }
  | { do: 'remove'; id: string; itemIds: string[] }
  | { do: 'move'; id: string; itemIds: string[]; to: string };

function send(c: Change): Promise<Watchlists> {
  const post = (path: string, body: object, method = 'POST') => api(path, { method, body: JSON.stringify(body) }) as Promise<Watchlists>;
  switch (c.do) {
    case 'create': return post('/watchlists', { name: c.name });
    case 'rename': return post(`/watchlists/${c.id}`, { name: c.name }, 'PATCH');
    case 'delete': return api(`/watchlists/${c.id}`, { method: 'DELETE' }) as Promise<Watchlists>;
    case 'add': return post(`/watchlists/${c.id}/items`, { items: c.items });
    case 'remove': return post(`/watchlists/${c.id}/items/remove`, { itemIds: c.itemIds });
    case 'move': return post(`/watchlists/${c.id}/items/move`, { itemIds: c.itemIds, to: c.to });
  }
}

/** Every change is answered with all lists, so no screen has to guess. */
export function useChangeWatchlists() {
  const client = useQueryClient();
  return useMutation({ mutationFn: send, onSuccess: (all) => client.setQueryData(qk.markets.watchlists(), all) });
}
