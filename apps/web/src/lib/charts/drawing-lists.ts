import type { ChartDrawing, DrawingTag } from './drawings';

/**
 * Edits to a list of drawings, by tag or by the indicator they came from.
 *
 * Every page loads this file, because the workspace store does. Nothing that is
 * needed only where a chart stands belongs here, and `drawings.ts` may be imported
 * for its types only.
 */

/** Everything except the given tag. Backs `CHART_CLEAR_DRAWINGS`. */
export function clearDrawingsByTag(drawings: readonly ChartDrawing[], tag: DrawingTag): ChartDrawing[] {
  return drawings.filter((d) => d.tag !== tag);
}

export function drawingsWithTag(drawings: readonly ChartDrawing[], tag: DrawingTag): ChartDrawing[] {
  return drawings.filter((d) => d.tag === tag);
}

/**
 * Replace every drawing carrying `tag` with `next`, preserving all other tags
 * and their relative order.
 *
 * This is the only write a detector performs. It is a wholesale replace rather
 * than a merge because a detector's output is a complete statement about the
 * visible range — an FVG that was mitigated since the last run must *vanish*,
 * and a merge would leave it on the chart forever.
 */
export function replaceDrawingsByTag(
  drawings: readonly ChartDrawing[],
  tag: DrawingTag,
  next: readonly ChartDrawing[],
): ChartDrawing[] {
  if (next.some((d) => d.tag !== tag)) {
    throw new Error(`replaceDrawingsByTag: every replacement must carry tag "${tag}"`);
  }
  return [...clearDrawingsByTag(drawings, tag), ...next];
}

export function clearDrawingsBySource(drawings: readonly ChartDrawing[], source: string): ChartDrawing[] {
  return drawings.filter((d) => d.source !== source);
}

/**
 * Replace every drawing from one indicator instance, leaving every other
 * instance — and every tag — alone.
 *
 * Wholesale replace, and throws on a foreign source, for the same two reasons
 * as `replaceDrawingsByTag`: an indicator's output is a complete statement
 * about the bars it was given, so a level that no longer clusters must vanish
 * rather than linger; and writing under a source you do not own is how one
 * indicator silently erases another.
 */
export function replaceDrawingsBySource(
  drawings: readonly ChartDrawing[],
  source: string,
  next: readonly ChartDrawing[],
): ChartDrawing[] {
  if (next.some((d) => d.source !== source)) {
    throw new Error(`replaceDrawingsBySource: every replacement must carry source "${source}"`);
  }
  return [...clearDrawingsBySource(drawings, source), ...next];
}
