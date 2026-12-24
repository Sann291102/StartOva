'use client';

import { useEffect } from 'react';
import { useWorkspaceStore, type ChartContext } from '../store/workspaceStore';

/**
 * Register the chart this component is showing as the one the user is on.
 *
 * ── WHY EVERY CHART CALLS THIS, EVEN ONE WE CANNOT DRAW ON ─────────────────
 *
 * `useChartDrawings` publishes the BARS, so only a chart that has bars can
 * call it. That left the TradingView pane on `/markets` invisible to the
 * assistant, and the consequence was not a missing feature but a wrong
 * action: "draw support and resistance", asked while looking at the BTC chart
 * on Markets, found no published series, concluded that no chart was open,
 * and pushed the user to `/trade` — a different chart, usually a different
 * instrument. Every action in that plan did exactly what it said.
 *
 * Knowing a chart is there is what lets the honest answer exist: *there is a
 * chart here, it is TradingView's, and I have no hands inside it.*
 *
 * ── THE KEYED CLEANUP IS NOT OPTIONAL ──────────────────────────────────────
 *
 * Mirrors `useChartDrawings` exactly. On a symbol or timeframe change React
 * runs the OUTGOING effect's cleanup after the INCOMING effect has already
 * published, so an unguarded clear would withdraw the context that had just
 * arrived and leave the assistant blind on the chart now in front of the user.
 * `clearChartContext` takes the key so a chart can only withdraw its own.
 *
 * The context is passed field by field rather than as an object so that a
 * caller building it inline does not re-publish on every render — the effect
 * depends on the primitives, not on object identity.
 *
 * ── `null` MEANS "THERE IS NO CHART HERE RIGHT NOW" ────────────────────────
 *
 * A hook cannot be called conditionally, and the surfaces that own a chart
 * also own tabs that are NOT a chart: `ChartPanel` renders the option chain,
 * depth and technicals through the same component, and publishing a chart
 * context from those would have the assistant describe bars nobody is looking
 * at — the same class of confident-and-wrong as the cases above, just in the
 * other direction. So the caller passes `null` for those views and the hook
 * publishes nothing; the previous key's cleanup has already withdrawn it.
 */
export function useActiveChart(context: ChartContext | null): void {
  const publish = useWorkspaceStore((s) => s.publishChartContext);
  const clear = useWorkspaceStore((s) => s.clearChartContext);

  // Destructured to primitives so the effect's dependency list is values, not
  // an object literal that is a new reference on every render.
  const seriesKey = context?.seriesKey ?? null;
  const symbol = context?.symbol ?? null;
  const venue = context?.venue ?? null;
  const timeframe = context?.timeframe ?? null;
  const surface = context?.surface ?? null;
  const dataMode = context?.dataMode ?? null;
  const barCount = context?.barCount ?? null;
  const drawable = context?.drawable ?? null;
  const fresh = context?.fresh;

  useEffect(() => {
    if (
      seriesKey === null ||
      symbol === null ||
      timeframe === null ||
      surface === null ||
      dataMode === null ||
      barCount === null ||
      drawable === null
    ) {
      return;
    }
    publish({ seriesKey, symbol, venue, timeframe, surface, dataMode, barCount, drawable, fresh });
    return () => clear(seriesKey);
  }, [seriesKey, symbol, venue, timeframe, surface, dataMode, barCount, drawable, fresh, publish, clear]);
}
