'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Candle } from '@startova/types';
import { api } from '@/lib/api';
import type { ChartDrawing } from '@/lib/charts/drawings';
import { motionWanted } from '@/lib/charts/motion/usePlay';
import { getVelaController } from '@/lib/charts/vela/chartControl';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { SETUP_SOURCE, contractDrawings, setupDrawings, setupParam, setupRange, type SetupAnswer, type SetupRef, type SetupView } from './setup';

/** The setup behind one trade. An open trade is read again, because its stop moves and it may close. */
export function useSetup(ref: SetupRef | null) {
  return useQuery({
    queryKey: ['setup', ref ? setupParam(ref) : ''],
    queryFn: () => api(`/setups/${ref!.kind}/${ref!.id}`) as Promise<SetupAnswer>,
    enabled: ref !== null, retry: 1, staleTime: 5_000,
    refetchInterval: (q) => { const d = q.state.data; return d?.status === 'ok' && d.setup.live?.status === 'closed' ? false : 15_000; },
  });
}

/** The chart needs a moment after its bars before it can be drawn on. */
const READY_MS = 6_000;

/**
 * Puts the setup on the open chart, as Tara's own drawing: she draws it once, shape by
 * shape, and nobody has to ask. When a person takes it off, it stays off until they
 * ask for it: every new number in `again` draws it once more.
 */
export function useDrawnSetup(setup: SetupView | null, seriesKey: string | null, again = 0): void {
  const series = useWorkspaceStore((s) => s.chartSeries);
  const candles = series && series.seriesKey === seriesKey ? series.candles : null;
  const drawn = useRef<{ on: string; what: string } | null>(null);
  // The newest bar grows all the time; the drawing changes only when a bar is added or the trade moves.
  const bars = candles?.length ?? 0;
  const shapes = useMemo(() => (setup && candles ? (setup.contract ? contractDrawings(setup, candles) : setupDrawings(setup, candles)) : null), [setup, bars, seriesKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const what = shapes ? JSON.stringify(shapes) : null;

  useEffect(() => {
    if (!setup || !seriesKey || !candles || !shapes || what === null) return undefined;
    const on = `${setup.id}|${seriesKey}|${again}`, store = useWorkspaceStore.getState();
    if (drawn.current?.on === on) {
      if (drawn.current.what === what) return undefined;
      const there = store.chartDrawings?.seriesKey === seriesKey && store.chartDrawings.drawings.some((d) => d.source === SETUP_SOURCE);
      if (!there) return undefined; // taken off by the person
      drawn.current = { on, what };
      store.replaceChartDrawingsBySource(seriesKey, SETUP_SOURCE, shapes);
      return undefined;
    }
    // Shapes that are still there would only stand; she draws on a chart without them.
    if (again > 0) store.replaceChartDrawingsBySource(seriesKey, SETUP_SOURCE, []);
    let gone = false;
    const began = Date.now();
    const go = async () => {
      if (gone) return;
      const hands = getVelaController(seriesKey);
      if (!hands?.view() && Date.now() - began < READY_MS) { window.setTimeout(() => void go(), 120); return; }
      const range = setupRange(setup, candles);
      if (range && hands) await hands.closer(range, motionWanted()).catch(() => false);
      if (gone) return;
      drawn.current = { on, what };
      useWorkspaceStore.getState().replaceChartDrawingsBySource(seriesKey, SETUP_SOURCE, shapes);
    };
    void go();
    return () => { gone = true; };
  }, [setup, seriesKey, what, again]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The part of the bars a second, smaller chart shows: from a little before the first step on. */
export function aroundSetup(setup: SetupView, candles: Candle[]): { candles: Candle[]; drawings: ChartDrawing[] } {
  const range = setupRange(setup, candles);
  const from = range ? candles.findIndex((c) => c.timestamp.getTime() / 1000 >= range.from) : 0;
  const part = candles.slice(Math.max(0, from));
  return { candles: part, drawings: setupDrawings(setup, part) };
}
