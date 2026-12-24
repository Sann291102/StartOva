import type { Candle } from '@startova/types';
import { candleTime, type ChartDrawing, type DrawingTag, type RingDrawing } from './drawings';
import { FVG_DEFAULT, FVG_MORE, chooseGaps, detectFVG, toZoneDrawings, type FairValueGap, type FvgRequest, type VisibleRange } from './fvg';

/**
 * The registry of things Tara can find on a chart by herself.
 *
 * One entry per detector, and the entry owns all three of: what it draws, what
 * tag it draws under, and how it is described out loud. Splitting those apart
 * is how a detector ends up drawing under one tag and clearing another — the
 * bug that leaves stale zones on the chart forever with no way to remove them.
 *
 * ── EVERY SPOKEN NUMBER COMES FROM THE SAME OBJECT THAT WAS DRAWN ──────────
 *
 * `summarize` is handed the detector's own output, not a re-derivation. This
 * is the AI-OS rule ("structured JSON is authoritative for anything numeric")
 * applied at the smallest scale: what Tara says and what the chart shows are
 * the same data, so they cannot disagree. A second pass over the candles to
 * produce the sentence would be a second source of truth.
 */

export type DetectorId = 'fvg';

export interface DetectorRun {
  drawings: ChartDrawing[];
  /** One sentence, plain enough to be read aloud by `useVoiceOutput`. */
  summary: string;
  /** Trace lines for the dock — what was scanned and what came back. */
  steps: string[];
}

export interface DetectorSpec {
  id: DetectorId;
  tag: DrawingTag;
  /** How the detector is named in a plan preview: "Mark fair value gaps". */
  label: string;
  /** `view` is the part on screen, and the only part that counts. Without it all bars do. */
  run(candles: readonly Candle[], view?: VisibleRange, request?: FvgRequest): DetectorRun;
}

/** How many gaps get named individually. */
const SPOKEN_GAP_LIMIT = 4;
const PLAIN: FvgRequest = { count: FVG_DEFAULT, pick: 'major', exact: false };
const plural = (n: number) => `${n} fair value gap${n === 1 ? '' : 's'}`;

function describeGap(g: FairValueGap): string {
  return `${g.direction} ${round(g.bottom)}–${round(g.top)}${g.mitigatedAt === null ? '' : ', price came back to it'}`;
}

function round(n: number): string {
  // Two decimals only where they carry information — index levels read as
  // "24450", option premiums as "142.35".
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/** The three bars of one gap, circled: the gap is what the first and the third leave open between them. */
function ringOf(gap: FairValueGap, candles: readonly Candle[]): RingDrawing | null {
  const bars = candles.filter((c) => candleTime(c) >= gap.startTime && candleTime(c) <= gap.formedAt);
  if (!bars.length) return null;
  return { kind: 'ring', id: `fvg:ring:${gap.startTime}`, tag: 'fvg', direction: 'neutral', fromTime: gap.startTime, toTime: gap.formedAt, top: Math.max(...bars.map((c) => c.high)), bottom: Math.min(...bars.map((c) => c.low)) };
}

export const DETECTORS: Record<DetectorId, DetectorSpec> = {
  fvg: {
    id: 'fvg',
    tag: 'fvg',
    label: 'Mark fair value gaps',
    run(candles, view = { from: -Infinity, to: Infinity }, request = PLAIN) {
      const all = detectFVG(candles);
      const { gaps, inView } = chooseGaps(all, candles, view, request);
      const steps = [
        `Read the ${candles.filter((c) => candleTime(c) >= view.from && candleTime(c) <= view.to).length} bars on screen`,
        `Found ${plural(inView)} there, drew ${gaps.length}`,
      ];
      const first = gaps[0];
      if (!first) {
        const summary = inView
          ? `The part of the chart you see has ${plural(inView)}, but only small ones, so I drew none. Say “draw ${Math.min(inView, FVG_DEFAULT)} FVGs” to see them.`
          : `There is no fair value gap on the part of the chart you see, so I drew nothing.${all.length ? ' There are some on other parts: move the chart and ask me again.' : ''}`;
        return { drawings: [], summary, steps };
      }

      // The star goes to the first one, and its three bars are circled.
      const ring = ringOf(first, candles);
      const drawings: ChartDrawing[] = [...(ring ? [ring] : []), ...toZoneDrawings(gaps)];
      const n = gaps.length;
      const lead = request.exact && n < request.count
        ? `You asked for ${request.count}. The part of the chart you see has ${n}`
        : request.pick === 'latest'
          ? n === 1 ? 'The latest fair value gap on screen' : `The latest ${plural(n)} on screen`
          : n < inView ? `The ${n === 1 ? 'major one' : `${n} major ones`} of ${plural(inView)} on screen` : `${plural(n)} on screen`;
      const named = gaps.slice(0, SPOKEN_GAP_LIMIT).map(describeGap).join('; ');
      const rest = n > SPOKEN_GAP_LIMIT ? `; and ${n - SPOKEN_GAP_LIMIT} more` : '';
      const offer = !request.exact && request.count < FVG_MORE && n === request.count && inView > n ? ' Say “more FVGs” to see more.' : '';
      return { drawings, summary: `${lead}: ${named}${rest}.${offer}`, steps };
    },
  },
};

/** Resolve a spoken detector name, or null. Used by the command grammar. */
export function detectorFor(id: string): DetectorSpec | null {
  return (DETECTORS as Record<string, DetectorSpec | undefined>)[id] ?? null;
}
