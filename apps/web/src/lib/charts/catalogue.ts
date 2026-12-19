import { INDICATORS } from '@tradew/indicators';
import { DETECTORS } from './detectors';

/**
 * What can actually be drawn on a chart, read from the registries themselves.
 *
 * ── WHY THIS IS NOT A WRITTEN-OUT LIST ─────────────────────────────────────
 *
 * The assistant now answers "I can't draw that — here is what I can draw",
 * and that second half is a promise. A hand-maintained list keeps its shape
 * perfectly while going quietly out of date: it would still say "support and
 * resistance, fair value gaps" the day a third entry is registered, and it
 * would still say it the day one is removed — a promise to draw something
 * that no longer exists.
 *
 * `INDICATORS` and `DETECTORS` are the registries the executor actually
 * dispatches through. Reading them means the sentence cannot name anything
 * the app will not draw, and cannot omit anything it will.
 */

/**
 * Catalogue labels are imperatives — "Mark support and resistance" — because
 * they are written for a plan preview, where the user is being shown what is
 * about to happen. In a list of capabilities or of what is already on the
 * chart, the verb is wrong; it is dropped and the remainder re-capitalised.
 */
export function asNoun(label: string): string {
  const stripped = label.replace(/^(?:mark|draw|plot|show)\s+/i, '');
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

/** Lower-cased, for reading inside a sentence: "support and resistance". */
export function drawableNames(): string[] {
  const names = [
    ...Object.values(INDICATORS).map((spec) => asNoun(spec.label).toLowerCase()),
    ...Object.values(DETECTORS).map((spec) => asNoun(spec.label).toLowerCase()),
  ];
  return Array.from(new Set(names)).sort();
}

/** "support and resistance, and fair value gaps" — for the refusal sentence. */
export function drawableSentence(): string {
  const names = drawableNames();
  if (names.length === 0) {
    // Not reachable today, and deliberately not phrased as though it were an
    // error: an empty registry is a true statement about this build.
    return 'nothing yet';
  }
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
