/**
 * The words a customer sees about WHERE prices come from and HOW CURRENT they
 * are (Task 9B). The bridge stamps every snapshot with `display`; this turns
 * that stamp into labels. Pure, so the wording is unit-tested.
 *
 * An older bridge sends no stamp. Then nothing is claimed: no source, no
 * "live", no "delayed". A label that might be wrong is worse than none.
 */

export interface DisplayStampLike {
  mode?: unknown;
  delayMinutes?: unknown;
  via?: unknown;
  warmingUp?: unknown;
}

export interface DisplayLabels {
  /** Short upper-case badge for the ticker, or null (nothing to flag). */
  badge: string | null;
  /** Short source note, e.g. "via Dhan", or null when unknown. */
  source: string | null;
  /** Full sentence for a tooltip or screen reader, or null when unknown. */
  title: string | null;
  /** Sentence for the Home header, or null when unknown. */
  sentence: string | null;
  delayed: boolean;
  warmingUp: boolean;
}

const NONE: DisplayLabels = { badge: null, source: null, title: null, sentence: null, delayed: false, warmingUp: false };

export function displayLabels(stamp: DisplayStampLike | null | undefined): DisplayLabels {
  if (!stamp || (stamp.mode !== 'live' && stamp.mode !== 'delayed')) return NONE;
  const via = typeof stamp.via === 'string' && stamp.via.trim() ? stamp.via.trim() : null;
  const source = via ? `via ${via}` : null;
  const sourceSentence = via ? ` Data via ${via}.` : '';

  if (stamp.mode === 'live') {
    return {
      badge: null,
      source,
      title: `Live prices.${sourceSentence}`,
      sentence: via ? `Data via ${via}.` : null,
      delayed: false,
      warmingUp: false,
    };
  }

  const minutes =
    typeof stamp.delayMinutes === 'number' && Number.isFinite(stamp.delayMinutes) && stamp.delayMinutes > 0
      ? Math.round(stamp.delayMinutes)
      : null;
  const late = minutes ? `${minutes} minutes` : 'a few minutes';
  if (stamp.warmingUp === true) {
    return {
      badge: 'DELAYED PRICES STARTING',
      source,
      title: `Prices are shown ${late} late and appear once that time has passed.${sourceSentence}`,
      sentence: `Prices are shown ${late} late and appear once that time has passed.${sourceSentence}`,
      delayed: true,
      warmingUp: true,
    };
  }
  return {
    badge: minutes ? `${minutes} MIN DELAYED` : 'DELAYED',
    source,
    title: `Prices are delayed by ${late}. Option chains are not shown while prices are delayed.${sourceSentence}`,
    sentence: `Prices are delayed by ${late}.${sourceSentence}`,
    delayed: true,
    warmingUp: false,
  };
}
