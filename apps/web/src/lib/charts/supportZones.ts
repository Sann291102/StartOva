import type { Candle } from '@startova/types';
import { candleTime, type ChartDrawing } from './drawings';
import type { VisibleRange } from './fvg';

/**
 * Support and resistance as the owner defines them (25 December 2026): the zone at the
 * lowest prices on the screen, and the zone at the highest. Only bars on screen count.
 */
export const ZONES_SOURCE = 'support-resistance';
export type ZoneRole = 'support' | 'resistance';

export interface PriceZone {
  role: ZoneRole;
  top: number;
  bottom: number;
  /** The first bar that came into it, as an index of the bars given. */
  from: number;
  /** One bar for each separate visit: the one that went furthest. */
  visits: number[];
}

/** Fewer bars than this show no top and no bottom worth a zone. */
export const LEAST_BARS = 10;
/** A zone is one usual bar high, and never more than this part of the whole screen. */
const MOST_OF_SCREEN = 0.15;

/** Both zones, or null when the screen has too few bars or no movement at all. */
export function highLowZones(candles: readonly Candle[], view?: VisibleRange | null): Record<ZoneRole, PriceZone> | null {
  const seen = candles.map((c, i) => ({ c, i })).filter(({ c }) => !view || (candleTime(c) >= view.from && candleTime(c) <= view.to));
  if (seen.length < LEAST_BARS) return null;
  const low = Math.min(...seen.map(({ c }) => c.low)), high = Math.max(...seen.map(({ c }) => c.high));
  if (!(high > low)) return null;
  const ranges = seen.map(({ c }) => c.high - c.low).sort((a, b) => a - b);
  const usual = ranges[Math.floor(ranges.length / 2)]!;
  const most = (high - low) * MOST_OF_SCREEN;
  const height = usual > 0 ? Math.min(usual, most) : most;

  const zone = (role: ZoneRole): PriceZone => {
    const [bottom, top] = role === 'support' ? [low, low + height] : [high - height, high];
    const visits: number[] = [];
    let inside = false;
    for (const { c, i } of seen) {
      const here = role === 'support' ? c.low <= top : c.high >= bottom;
      const best = visits.at(-1);
      if (here && !inside) visits.push(i);
      else if (here && best !== undefined && (role === 'support' ? c.low < candles[best]!.low : c.high > candles[best]!.high)) visits[visits.length - 1] = i;
      inside = here;
    }
    return { role, bottom, top, from: seen.find(({ c }) => (role === 'support' ? c.low <= top : c.high >= bottom))!.i, visits };
  };
  return { support: zone('support'), resistance: zone('resistance') };
}

const formatter = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const span = (z: PriceZone) => `${formatter.format(z.bottom)} to ${formatter.format(z.top)}`;

export function zoneDrawings(z: PriceZone, candles: readonly Candle[]): ChartDrawing[] {
  const own = { tag: 'indicator' as const, source: ZONES_SOURCE, direction: z.role === 'support' ? 'bullish' as const : 'bearish' as const };
  return [
    { kind: 'zone', id: `${ZONES_SOURCE}:${z.role}`, ...own, top: z.top, bottom: z.bottom, startTime: candleTime(candles[z.from]!), endTime: null, label: `${z.role === 'support' ? 'Support' : 'Resistance'} ${span(z)}` },
    { kind: 'dots', id: `${ZONES_SOURCE}:${z.role}:visits`, ...own, points: z.visits.map((i) => ({ time: candleTime(candles[i]!), price: z.role === 'support' ? candles[i]!.low : candles[i]!.high })) },
  ];
}

/** Where it is and how often price came there. A count, and no word about what comes next. */
export function zoneInWords(z: PriceZone): string {
  const n = z.visits.length;
  return `${z.role === 'support' ? 'Support' : 'Resistance'} is ${span(z)}, the ${z.role === 'support' ? 'lowest' : 'highest'} prices on your screen. Price came there ${n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`}.`;
}
