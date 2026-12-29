'use client';

import { useMemo, useRef } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { mergeCandles, type FootprintCandleBar, type FootprintSeriesBar } from './rows';

/** Reads the guarded footprint routes. No number here is made up: a failed read leaves the last one standing and says so. */

export type FootprintMinutes = 1 | 5 | 15;
export interface FootprintChart { key: string; minutes: FootprintMinutes }

export type FootprintSegment = 'NSE' | 'BSE' | 'NSE_FNO' | 'BSE_FNO';
export type FootprintInstrumentKind = 'EQUITY' | 'INDEX_FUT' | 'STOCK_FUT' | 'OPTIDX' | 'OPTSTK';
export type FootprintCoverageState = 'RECORDING' | 'SUBSCRIBED_NO_TICKS' | 'UNSUBSCRIBED_BUDGET' | 'UNAVAILABLE_PROVIDER' | 'MARKET_CLOSED' | 'HIST_ONLY';

/** Mirrors `FootprintScreenStatus` in services/api/src/footprint/footprint.service.ts. */
export interface FootprintStatus {
  source: string;
  testData: boolean;
  now: number;
  marketOpen: boolean;
  feed: { state: 'connected' | 'connecting' | 'disconnected' | 'auth' | 'unreachable'; since: number | null; reason: string | null };
  storage: { ok: boolean; reason: string | null };
  instruments: {
    key: string;
    exchange: FootprintSegment;
    symbol: string;
    name: string;
    tickSize: number;
    lastTradeAt: number | null;
    instrumentType?: FootprintInstrumentKind;
    underlying?: string;
    expiry?: string;
    strike?: number;
    optionType?: 'CE' | 'PE';
    coverageState?: FootprintCoverageState;
    coverageReason?: string;
  }[];
}

export interface FootprintCoverageResponse {
  source: string;
  now: number;
  marketOpen: boolean;
  budget: {
    limit: number;
    headroom: number;
    usable: number;
    reservedExternal: number;
    subscribedCount: number;
    excludedCount: number;
  };
  totals: {
    discovered: number;
    subscribed: number;
    excluded: number;
    unavailable: number;
    byState: Record<string, number>;
    byType: Record<string, number>;
  };
  matched: number;
  items: {
    key: string;
    exchange: string;
    symbol: string;
    name: string;
    instrumentType: string;
    underlying: string | null;
    expiry: string | null;
    strike: number | null;
    optionType: string | null;
    priorityTier: number | null;
    coverageState: FootprintCoverageState;
    coverageReason: string;
    lastTradeAt: number | null;
    lastPacketAt: number | null;
  }[];
}
interface BarsAnswer { status: FootprintStatus; charts: { key: string; timeframe: FootprintMinutes; bars: FootprintSeriesBar[] }[] }

export const chartId = (c: FootprintChart) => `${c.key}:${c.minutes}`;

/** Whether this account sees the view at all. The routes check again on every request. */
export function useFootprintAccess(enabled: boolean) {
  return useQuery({ queryKey: ['intelligence', 'footprint', 'access'], queryFn: () => api('/footprint/access') as Promise<{ available: boolean }>, enabled, staleTime: 60_000, retry: 1 });
}

/** Whether this server has the view at all, for somebody who has no pass yet. Unknown counts as no. */
export function useFootprintOffered() {
  return useQuery({ queryKey: ['intelligence', 'footprint', 'offered'], queryFn: () => api('/footprint/offered') as Promise<{ offered: boolean }>, staleTime: 5 * 60_000, retry: 1 });
}

export function useFootprintStatus(enabled = true) {
  return useQuery({ queryKey: ['intelligence', 'footprint', 'status'], queryFn: () => api('/footprint/status') as Promise<FootprintStatus>, enabled, staleTime: 60_000, retry: 1 });
}

export function useFootprintCoverage(params: { type?: string; underlying?: string; state?: string; q?: string; limit?: number; offset?: number }, enabled = true) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') qs.set(k, String(v));
  }
  const suffix = qs.size ? `?${qs.toString()}` : '';
  return useQuery({
    queryKey: ['intelligence', 'footprint', 'coverage', suffix],
    queryFn: () => api(`/footprint/coverage${suffix}`) as Promise<FootprintCoverageResponse>,
    enabled,
    staleTime: 15_000,
    retry: 1,
  });
}

const LIVE_MS = 2_000;
const CLOSED_MS = 30_000;

/**
 * All charts of the screen in one request every two seconds. After the first load
 * only the newest candles are asked for: the last one is still growing, and the one
 * before it may have got its final trades late.
 */
export function useFootprintBars(charts: readonly FootprintChart[]) {
  const held = useRef(new Map<string, Map<number, FootprintSeriesBar>>());
  const ids = Array.from(new Set(charts.map(chartId))).sort();
  return useQuery({
    queryKey: ['intelligence', 'footprint', 'bars', ids.join(',')],
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
    retry: 1,
    refetchInterval: (q) => (q.state.data && !q.state.data.status.marketOpen ? CLOSED_MS : LIVE_MS),
    queryFn: async () => {
      const ask = ids.map((id) => {
        const times = Array.from(held.current.get(id)?.keys() ?? []);
        const from = times[times.length - 2];
        return from === undefined ? id : `${id}:${from}`;
      });
      const answer = (await api(`/footprint/bars?charts=${encodeURIComponent(ask.join(','))}`)) as BarsAnswer;
      const series: Record<string, FootprintSeriesBar[]> = {};
      for (const c of answer.charts) {
        const id = `${c.key}:${c.timeframe}`;
        const all = new Map(held.current.get(id));
        for (const b of c.bars) all.set(b.time, b);
        held.current.set(id, all);
        series[id] = Array.from(all.values());
      }
      return { status: answer.status, series };
    },
  });
}

/** Normal candles, for the time before the recording. */
export function useFootprintCandles(chart: FootprintChart, enabled = true) {
  return useQuery({
    queryKey: ['intelligence', 'footprint', 'candles', chartId(chart)],
    queryFn: async () => ((await api(`/footprint/candles?key=${encodeURIComponent(chart.key)}&tf=${chart.minutes}`)) as { candles: FootprintCandleBar[] }).candles,
    enabled,
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });
}

/**
 * One chart's candles, old and recorded, in time order. A stock that is not recorded brings
 * its own normal candles (`plain`, null while they are read): the recorder knows none of it.
 */
export function useFootprintSeries(chart: FootprintChart, recorded: FootprintSeriesBar[] | undefined, plain?: readonly FootprintCandleBar[] | null) {
  const candles = useFootprintCandles(chart, plain === undefined);
  const bars = useMemo(() => mergeCandles(plain === undefined ? candles.data ?? [] : [...(plain ?? [])], recorded ?? []), [plain, candles.data, recorded]);
  return { bars, waiting: plain === undefined ? candles.isPending || recorded === undefined : plain === null };
}
