/**
 * `@tradew/indicators` — the catalogue Tara draws from.
 *
 * ## What this package is for
 *
 * Choosing an indicator is the easy half: the user names it. The hard half —
 * and the half that decides whether the drawing is worth anything — is picking
 * its settings for THIS instrument and being able to say what the drawing
 * actually claims. That is what every entry here has to do before it may put
 * anything on a chart. `contract.ts` states the obligations; `fit.ts` is how a
 * setting is measured rather than inherited; `assert.ts` is the audit each
 * entry runs on its own output and refuses to emit if it fails.
 *
 * ## What it deliberately does not contain
 *
 * **Chart types.** Entries emit measurements — bar indices and prices — and
 * the caller turns those into whatever it draws with. This package is consumed
 * by a browser chart today and would be consumed by a server-side narrator
 * tomorrow, and those cannot share a canvas primitive. It also keeps the
 * measurements/conclusions boundary enforced by shape rather than by
 * discipline: there is nothing here that could hold a recommendation.
 *
 * **Its own swing detection.** `findSwings`, `atr` and the structure reads
 * come from `@tradew/strategy-core`, which the autonomous engine and the
 * backtester already share. A second swing detector would be a second answer
 * to "where did price turn", and the chart and the engine would eventually
 * disagree in front of a user.
 *
 * ## What it must never contain
 *
 * Nothing here may rank, score for quality, or suggest a direction to trade.
 * `role` on a level means "price is currently below this" and nothing more.
 * The numbers an entry produces are measurements of what has already happened.
 */

export * from './contract';
export * from './assert';
export * from './fit';
export { supportResistance } from './entries/support-resistance';

import type { IndicatorSpec } from './contract';
import { supportResistance } from './entries/support-resistance';

/**
 * Every indicator Tara can draw, by id.
 *
 * A closed registry, and that is the security property: the model chooses a
 * NAME from this list, never a computation. Anything not registered here
 * cannot be drawn, however the request is phrased — the same posture
 * `safety.ts` takes to order actions, where absence is the enforcement rather
 * than a check that could be argued with.
 */
export const INDICATORS: Record<string, IndicatorSpec> = {
  [supportResistance.id]: supportResistance,
};

/** Resolve a spoken indicator name to its entry, or null. */
export function indicatorFor(spoken: string): IndicatorSpec | null {
  const needle = spoken.trim().toLowerCase();
  if (!needle) return null;

  const direct = INDICATORS[needle];
  if (direct) return direct;

  for (const spec of Object.values(INDICATORS)) {
    if (spec.aliases.includes(needle)) return spec;
  }
  return null;
}
