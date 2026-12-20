import type { Candle } from '@startova/types';
import type { ChartMarker } from '@/components/charts/TradeChart';
import { candleTime } from '@/lib/charts/drawings';

/**
 * Milestone 5: the Intelligence chart's markers.
 *
 * Owner decision (2026-12-20): a customer's chart shows the 5-minute candles
 * and a marker on each candle where the structure engine saw something
 * happen. Markers are times, kinds and words. No box, line, level or VWAP is
 * drawn: zone edges stay on the server for customers. The admin chart shows
 * the edges, owner and admins only.
 */

export type ChartEventKind = 'zone_formed' | 'zone_retest' | 'zone_broken' | 'bos' | 'sweep' | 'fvg';
export type ChartSide = 'bull' | 'bear';

/** Mirrors `ChartEvent` in services/api/src/workstation/chart-events.ts. */
export interface ChartEvent {
  at: string;
  kind: ChartEventKind;
  side: ChartSide;
  label: string;
}

/** Mirrors `ChartEventsResponse`. */
export type ChartEventsResponse =
  | { status: 'ok'; symbol: string; rulesVersion: string; lastClosedAt: string; scannedAt: string; stale: boolean; events: ChartEvent[] }
  | { status: 'unavailable'; symbol: string; reason: ChartUnavailableReason };

export type ChartUnavailableReason = 'display_not_permitted' | 'scan_off' | 'not_scanned' | 'old_rules' | 'too_few_candles' | 'candles_unreachable';

export const CHART_UNAVAILABLE_TEXT: Record<ChartUnavailableReason, string> = {
  display_not_permitted: 'Market displays are switched off on this server (data rights not yet cleared).',
  scan_off: 'The structure scan is switched off on this server, so there are no markers.',
  not_scanned: 'The structure scan has not read this symbol yet. Markers appear after its next pass.',
  old_rules: 'The stored scan used older rules. Markers appear after the next pass.',
  too_few_candles: 'Not enough closed candles to read structure yet.',
  candles_unreachable: 'The scan could not read candles for this symbol on its last pass.',
};

/** Legend order, short on-chart text, and how each kind is drawn. */
export const EVENT_KINDS: Array<{ kind: ChartEventKind; name: string; short: string }> = [
  { kind: 'zone_formed', name: 'Zone formed', short: 'Zone' },
  { kind: 'zone_retest', name: 'Return to a zone', short: 'Retest' },
  { kind: 'zone_broken', name: 'Zone broken', short: 'Broken' },
  { kind: 'bos', name: 'Break of structure', short: 'BOS' },
  { kind: 'sweep', name: 'Liquidity sweep', short: 'Sweep' },
  { kind: 'fvg', name: 'Gap left', short: 'FVG' },
];

/** Gaps are frequent on 5-minute candles, so they start hidden. */
export const DEFAULT_HIDDEN: ReadonlySet<ChartEventKind> = new Set<ChartEventKind>(['fvg']);

const SHORT = new Map(EVENT_KINDS.map((k) => [k.kind, k.short]));

function style(kind: ChartEventKind, side: ChartSide): Pick<ChartMarker, 'position' | 'shape' | 'colorToken'> {
  const below = side === 'bull';
  switch (kind) {
    case 'zone_formed':
      return { position: below ? 'belowBar' : 'aboveBar', shape: 'square', colorToken: below ? '--green' : '--red' };
    case 'zone_retest':
      return { position: below ? 'belowBar' : 'aboveBar', shape: 'circle', colorToken: '--teal' };
    case 'zone_broken':
      // A demand zone breaks downward, a supply zone upward.
      return { position: below ? 'belowBar' : 'aboveBar', shape: 'square', colorToken: '--amber' };
    case 'bos':
      return { position: below ? 'belowBar' : 'aboveBar', shape: below ? 'arrowUp' : 'arrowDown', colorToken: below ? '--green' : '--red' };
    case 'sweep':
      return { position: below ? 'belowBar' : 'aboveBar', shape: 'circle', colorToken: '--amber' };
    case 'fvg':
    default:
      return { position: below ? 'belowBar' : 'aboveBar', shape: 'circle', colorToken: '--muted' };
  }
}

/**
 * Candles whose five minutes have ended. The chart never shows the forming
 * candle: structure is read from closed candles only, and a live bar beside
 * the markers would suggest otherwise.
 */
export function closedOnly(candles: readonly Candle[] | null, now: number, intervalMs = 5 * 60_000): Candle[] {
  if (!candles) return [];
  return candles.filter((c) => c.timestamp.getTime() + intervalMs <= now);
}

/**
 * Markers for the events whose candle is on the chart, in time order.
 * An event for a candle the series does not hold is left off rather than
 * pinned to the wrong bar.
 */
export function eventMarkers(events: readonly ChartEvent[], candles: readonly Candle[], hidden: ReadonlySet<ChartEventKind>): ChartMarker[] {
  const times = new Set(candles.map((c) => candleTime(c)));
  return events
    .filter((e) => !hidden.has(e.kind))
    .map((e) => ({ e, time: Math.floor(Date.parse(e.at) / 1000) }))
    .filter(({ time }) => times.has(time))
    .sort((a, b) => a.time - b.time)
    .map(({ e, time }) => ({ time, text: SHORT.get(e.kind) ?? e.kind, ...style(e.kind, e.side) }));
}

/** How many events of each kind, for the legend. */
export function eventCounts(events: readonly ChartEvent[]): Record<ChartEventKind, number> {
  const out = { zone_formed: 0, zone_retest: 0, zone_broken: 0, bos: 0, sweep: 0, fvg: 0 } as Record<ChartEventKind, number>;
  for (const e of events) out[e.kind] = (out[e.kind] ?? 0) + 1;
  return out;
}
