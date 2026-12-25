import { INDICATORS } from '@startova/indicators';
import { DETECTORS } from './detectors';
import { levelSource } from './levelDrawings';
import { SIDES } from './levels';
import { isStudyId, STUDY_WORDS } from './studies/catalogue';
import type { ChartDrawing } from './drawings';

/**
 * What is currently drawn on the chart, named the way the user asked for it.
 *
 * ── WHY THIS IS DERIVED AND NOT STORED ─────────────────────────────────────
 *
 * The obvious design is a second list in the store: push an id when Tara draws
 * an indicator, pop it when she clears one. That list would be wrong within a
 * day. Drawings are already dropped wholesale when the series key changes
 * (`publishChartSeries`), replaced by tag (`replaceChartDrawings`) and by
 * instance (`replaceChartDrawingsBySource`), and an indicator that REFUSES
 * clears its own source and draws nothing. Each of those is a path on which a
 * parallel list has to be remembered, and the failure is silent and specific:
 * a panel that says "Support & resistance applied" over a chart with no levels
 * on it. That is the same class of error as a stale zone, which this codebase
 * has already been bitten by.
 *
 * So the drawings ARE the state. If it is not on the chart it is not in this
 * list, by construction rather than by discipline.
 *
 * ── WHY TWO SOURCES ────────────────────────────────────────────────────────
 *
 * An indicator carries `source` (its instance key, the unit of erasure) and a
 * detector carries only its `tag`, because a detector has one instance and an
 * indicator may have several. Both are things the user put on the chart and
 * both belong in the panel, so both are read — indicators by source, detectors
 * by tag — and anything with neither (a user's own drawing, a strategy
 * annotation) is deliberately left out.
 */
export interface AppliedLayer {
  /** Stable key — the indicator's source, or the detector's tag. */
  key: string;
  /** "Support & resistance", "Fair value gaps". */
  label: string;
  kind: 'indicator' | 'detector';
  /** How many shapes it currently has on the chart. */
  count: number;
}

/**
 * Strip an instance suffix to get the catalogue id.
 *
 * `source` is `support-resistance` today and `ema@21` the moment a setting a
 * user chose becomes part of the instance key — which `contract.ts` says is
 * how two moving averages stay independently removable. Splitting here rather
 * than assuming equality means this keeps working when that day arrives.
 */
function catalogueId(source: string): string {
  return source.split('@')[0] ?? source;
}

/** Title-case a bare id, for a source whose catalogue entry has gone. */
function fallbackLabel(id: string): string {
  const words = id.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Catalogue labels are imperatives — "Mark support and resistance" — because
 * they are written for a plan preview, where the user is being shown what is
 * about to happen. In a list of what is already ON the chart the verb is
 * wrong, so it is dropped and the remainder re-capitalised.
 */
function asNoun(label: string): string {
  const stripped = label.replace(/^(?:mark|draw|plot|show)\s+/i, '');
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

export function appliedLayers(drawings: readonly ChartDrawing[] | null | undefined): AppliedLayer[] {
  if (!drawings?.length) return [];

  const bySource = new Map<string, number>();
  const byTag = new Map<string, number>();

  for (const d of drawings) {
    if (d.source) {
      bySource.set(d.source, (bySource.get(d.source) ?? 0) + 1);
    } else if (d.tag !== 'user') {
      // A detector's shapes. `user` is excluded on purpose: a line the trader
      // drew themselves is not a layer they asked the assistant to apply, and
      // listing it under "Applied" would invite them to remove it from a panel
      // that does not own it.
      byTag.set(d.tag, (byTag.get(d.tag) ?? 0) + 1);
    }
  }

  const catalogue: Partial<Record<string, { label: string }>> = INDICATORS;

  // `Array.from` rather than `for…of` over the Map: this app's tsconfig
  // targets below es2015, where iterating a Map is a compile error.
  const layers: AppliedLayer[] = [
    ...Array.from(bySource, ([source, count]): AppliedLayer => {
      const id = catalogueId(source);
      const spec = catalogue[id];
      // Support and resistance are drawn, and removed, one by one.
      const side = SIDES.find((s) => source === levelSource(s));
      return {
        key: source,
        label: isStudyId(id) ? STUDY_WORDS[id].name : side ? fallbackLabel(side) : spec ? asNoun(spec.label) : fallbackLabel(id),
        kind: 'indicator',
        count,
      };
    }),
    ...Array.from(byTag, ([tag, count]): AppliedLayer => {
      const spec = Object.values(DETECTORS).find((s) => s.tag === tag);
      return {
        key: tag,
        label: spec ? asNoun(spec.label) : fallbackLabel(tag),
        kind: 'detector',
        count,
      };
    }),
  ];

  // Stable order so the panel does not reshuffle on a redraw: indicators
  // first, then detectors, each alphabetical. Map iteration order is insertion
  // order, which is the order drawings happen to be in — not an order anyone
  // chose.
  //
  // The rank is spelled out rather than taken from `kind.localeCompare`,
  // which sorts "detector" before "indicator" and so quietly delivered the
  // opposite of this comment until a test said so.
  const rank = (kind: AppliedLayer['kind']) => (kind === 'indicator' ? 0 : 1);

  return layers.sort(
    (a, b) => rank(a.kind) - rank(b.kind) || a.label.localeCompare(b.label),
  );
}

/** Just the names, for a one-line summary. */
export function appliedLayerNames(drawings: readonly ChartDrawing[] | null | undefined): string[] {
  return appliedLayers(drawings).map((l) => l.label);
}
