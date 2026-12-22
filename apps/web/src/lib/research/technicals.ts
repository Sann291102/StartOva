'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '../api';

/**
 * The Research technicals report, computed on the server
 * (`GET /research/:symbol/technicals`) with the shared indicator code. This
 * file only carries it across: nothing is calculated in the browser, and a
 * failed request stays an error so the screen says so.
 *
 * Mirrors `services/api/src/research/technicals.types.ts`.
 */

export type EvidenceKind = 'verified' | 'calculated' | 'observation' | 'ai' | 'unavailable';
export type EvidenceUnit = 'price' | 'percent' | 'index' | 'ratio' | 'volume' | 'count';

export interface EvidenceItem {
  id: string;
  label: string;
  kind: EvidenceKind;
  value: number | null;
  unit: EvidenceUnit;
  method: string;
  reading: string | null;
  reason?: string;
  at?: string;
}

export interface SupportResistanceLevel {
  price: number;
  touches: number;
  lastTouched: string | null;
  role: 'support' | 'resistance';
}

export type TechnicalsMarket = 'INDIA' | 'US' | 'CRYPTO';

export interface TechnicalsReport {
  symbol: string;
  market: TechnicalsMarket;
  source: string;
  interval: '1d';
  status: 'ok' | 'unavailable';
  reason?: string;
  generatedAt: string;
  asOf: string | null;
  bars: number;
  formingBarExcluded: boolean;
  verified: EvidenceItem[];
  indicators: EvidenceItem[];
  observations: EvidenceItem[];
  supportResistance: {
    kind: 'observation' | 'unavailable';
    method: string;
    levels: SupportResistanceLevel[];
    reason?: string;
    validity?: unknown;
  };
  floorPivots: {
    kind: 'calculated' | 'unavailable';
    method: string;
    basedOn: string | null;
    values: { pivot: number; r1: number; r2: number; s1: number; s2: number } | null;
  };
  series: Array<{ t: string; c: number; v: number }>;
  note: string;
}

export interface TechnicalsQuery {
  /** Research passes the listing exchange; NASDAQ/NYSE/AMEX read US bars. */
  exchange?: string;
  /** The Trade screen passes the market its instrument is priced in. */
  market?: 'india' | 'us' | 'crypto';
}

export function fetchTechnicals(symbol: string, q: TechnicalsQuery = {}): Promise<TechnicalsReport> {
  const params = new URLSearchParams();
  if (q.exchange) params.set('exchange', q.exchange);
  if (q.market) params.set('market', q.market);
  const qs = params.toString();
  return api(`/research/${encodeURIComponent(symbol)}/technicals${qs ? `?${qs}` : ''}`) as Promise<TechnicalsReport>;
}

/** Daily bars change once a session, and the server caches for ten minutes. */
export function useTechnicals(symbol: string, q: TechnicalsQuery = {}) {
  return useQuery({
    queryKey: ['research', 'technicals', symbol, q.exchange ?? '', q.market ?? ''],
    queryFn: () => fetchTechnicals(symbol, q),
    enabled: Boolean(symbol),
    staleTime: 10 * 60_000,
    retry: 1,
  });
}
