'use client';

import { useCallback } from 'react';
import { useSearchParams } from 'next/navigation';

/**
 * Filters, sort and the open tab live in the address, so reload, Back and a sent
 * link keep them. `step` makes a new entry for Back; typing in a filter does not.
 */
export function useAddress() {
  const params = useSearchParams();
  const set = useCallback((change: Record<string, string | null | undefined>, step = false) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(change)) value ? next.set(key, value) : next.delete(key);
    const query = next.toString();
    window.history[step ? 'pushState' : 'replaceState'](null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, []);
  return [params, set] as const;
}
