import { mapStep } from '@startova/ui';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';

/**
 * The one rule for the colour of a stock or a sector on the market map. Every
 * picture (tiles, matrix, bubbles, the sector list, the card, Home) asks here,
 * so one stock cannot have two colours. Pure: no clock, no fetch.
 *
 * - `live`: the change decides the colour and how strong it is.
 * - `closed`: the exchange is shut or in its pre-open; grey, the last change is written.
 * - `stale`: an old price while others have newer ones; grey with stripes.
 * - `none`: no price, or no known change; grey and said in words.
 */
export type ToneWhy = 'live' | 'closed' | 'stale' | 'none';
export interface Tone {
  why: ToneWhy;
  /** Step 0 (−2% or less) to 6 (+2% or more); null is grey. */
  step: number | null;
}

/** What the whole feed says about now. */
export interface Moment {
  open: boolean;
  preOpen: boolean;
  /** The feed says "open" but nothing in it has moved for STALL_MS. */
  stalled: boolean;
  /** Latest trading day any stock was priced in. */
  session: string | null;
  /** Time of the newest price, in ms. */
  newest: number | null;
  /** The person asked for the colours of the last session while the exchange is shut. */
  lastSession: boolean;
}

/** A stock with no trade for this long, measured against the newest one, is old. F&O stocks trade every few seconds. */
export const OLD_AFTER_MS = 15 * 60_000;
/** The whole feed is old when nothing trades for this long while the exchange is open. The server uses the same limit. */
export const STALL_MS = 120_000;

const known = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);
type Priced = Pick<DhanLiveQuote, 'ltp' | 'changePct' | 'priceSource' | 'session' | 'updatedAt'>;

/** Newest day and time among the stocks. */
export function newestOf(stocks: readonly Pick<DhanLiveQuote, 'session' | 'updatedAt' | 'ltp'>[]): Pick<Moment, 'session' | 'newest'> {
  let session: string | null = null;
  let newest: number | null = null;
  for (const q of stocks) {
    if (!known(q.ltp)) continue;
    if (q.session && (session === null || q.session > session)) session = q.session;
    const at = q.updatedAt ? Date.parse(q.updatedAt) : NaN;
    if (Number.isFinite(at) && (newest === null || at > newest)) newest = at;
  }
  return { session, newest };
}

/** Whether the price belongs to now: today's session while open, the last session when shut. */
function old(q: Priced, m: Moment): boolean {
  if (q.session && m.session && q.session < m.session) return true;
  if (!m.open) return false;
  if (m.stalled || (q.priceSource != null && q.priceSource !== 'live')) return true;
  const at = q.updatedAt ? Date.parse(q.updatedAt) : NaN;
  return m.newest !== null && Number.isFinite(at) && m.newest - at > OLD_AFTER_MS;
}

/** A change that may count in the average of a sector: known, and of the same session as the rest. */
export const counts = (q: Priced, m: Moment): boolean => known(q.ltp) && known(q.changePct) && !old(q, { ...m, stalled: false });

export function stockTone(q: Priced | undefined, m: Moment): Tone {
  if (!q || !known(q.ltp) || !known(q.changePct)) return { why: 'none', step: null };
  if (old(q, m)) return { why: 'stale', step: null };
  if (!m.open && !m.lastSession) return { why: 'closed', step: null };
  return { why: 'live', step: mapStep(q.changePct) };
}

export function sectorTone(changePct: number | null, m: Moment): Tone {
  if (!known(changePct)) return { why: 'none', step: null };
  if (m.open && m.stalled) return { why: 'stale', step: null };
  if (!m.open && !m.lastSession) return { why: 'closed', step: null };
  return { why: 'live', step: mapStep(changePct) };
}

/** Why a tile is grey, for a tooltip and a screen reader. Empty for a coloured one. */
export const toneWords = (t: Tone, m: Moment): string => ({ live: '', closed: m.preOpen ? 'pre-open, change of the last session' : 'market closed, change of the last session', stale: 'old price', none: '' })[t.why];
