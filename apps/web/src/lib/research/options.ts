'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import type { ResearchSection } from './types';

/**
 * Research → Options (Task 3D-2b): the daily options positioning the server
 * stores after each NSE close (`GET /research/:symbol/options`). Nothing is
 * calculated here except display formatting; a value the server sends as null
 * is shown as missing.
 *
 * Mirrors `services/api/src/research/research-options.service.ts`.
 */

export interface PositioningSession {
  tradingDate: string;
  expiry: string;
  spot: number | null;
  pcrOi: number | null;
  pcrVolume: number | null;
  totalCallOi: number;
  totalPutOi: number;
  maxPain: number | null;
}

export interface LadderStrike {
  strike: number;
  callOi: number;
  putOi: number;
  callOiChange: number | null;
  putOiChange: number | null;
  callVolume: number;
  putVolume: number;
}

export interface OptionsPositioning {
  symbol: string;
  latest: PositioningSession & {
    chainAt: string;
    prevCallOi: number | null;
    prevPutOi: number | null;
    callVolume: number;
    putVolume: number;
    maxCallOiStrike: number | null;
    maxPutOiStrike: number | null;
    strikeCount: number;
    strikes: LadderStrike[];
  };
  history: PositioningSession[];
  ruleVersion: string;
}

export function fetchOptionsPositioning(symbol: string): Promise<ResearchSection<OptionsPositioning>> {
  return api(`/research/${encodeURIComponent(symbol)}/options`) as Promise<ResearchSection<OptionsPositioning>>;
}

export function useOptionsPositioning(symbol: string) {
  return useQuery({
    queryKey: ['research', 'options', symbol],
    queryFn: () => fetchOptionsPositioning(symbol),
    // Stored once a day after the close; nothing to refetch on focus.
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

/** Open interest and volume in Indian units: 1.26 Cr, 4.50 L, 12,345. */
export function compactIndian(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sign}${(a / 1e5).toFixed(2)} L`;
  return `${sign}${Math.round(a).toLocaleString('en-IN')}`;
}

/** A change with its sign: +4.50 L, −12,345, 0. */
export function signedIndian(n: number): string {
  return n > 0 ? `+${compactIndian(n)}` : compactIndian(n);
}

/** 2026-12-22 → 22 Dec 2026 (the date is an IST calendar date, so it is read as UTC). */
export function sessionDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : iso;
}

export function strikeLabel(n: number): string {
  return n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}
