import { mapStep } from '@startova/ui';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';

/**
 * The one rule for the colour of a stock or a sector on the market map. Every
 * picture (tiles, matrix, bubbles, the sector list, Home) asks here, so one
 * stock cannot have two colours. Pure: no clock, no fetch.
 *
 * The change always decides the colour and how strong it is; nothing is grey.
 * What else there is to know is said in words and, for an old price, in stripes.
 * - `live`: the price is of now.
 * - `last`: the exchange is shut or in its pre-open; the change of the last session.
 * - `stale`: an old price while others have newer ones; its colour is striped.
 * - `none`: no price, or no known change; no colour at all, and said in words.
 */
export type ToneWhy = 'live' | 'last' | 'stale' | 'none';
export interface Tone {
  why: ToneWhy;
  /** Step 0 (−2% or less) to 6 (+2% or more); null only without a known change. */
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
}

/** An F&O stock with no trade for this long, measured against the newest one, is old: they trade every few seconds. */
export const OLD_AFTER_MS = 15 * 60_000;
/** The whole feed is old when nothing trades for this long while the exchange is open. The server uses the same limit. */
export const STALL_MS = 120_000;

const known = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);
type Priced = Pick<DhanLiveQuote, 'ltp' | 'changePct' | 'priceSource' | 'session' | 'updatedAt' | 'cash'>;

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
  // A small share can go an hour without a trade, and its price is still the current one.
  if (q.cash) return false;
  const at = q.updatedAt ? Date.parse(q.updatedAt) : NaN;
  return m.newest !== null && Number.isFinite(at) && m.newest - at > OLD_AFTER_MS;
}

/** A change that may count in the average of a sector: known, and of the same session as the rest. */
export const counts = (q: Priced, m: Moment): boolean => known(q.ltp) && known(q.changePct) && !old(q, { ...m, stalled: false });

export function stockTone(q: Priced | undefined, m: Moment): Tone {
  if (!q || !known(q.ltp) || !known(q.changePct)) return { why: 'none', step: null };
  return { why: old(q, m) ? 'stale' : m.open ? 'live' : 'last', step: mapStep(q.changePct) };
}

export function sectorTone(changePct: number | null, m: Moment): Tone {
  if (!known(changePct)) return { why: 'none', step: null };
  return { why: m.open && m.stalled ? 'stale' : m.open ? 'live' : 'last', step: mapStep(changePct) };
}

const day = (session: string) => new Date(`${session}T00:00:00+05:30`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });

/** What the colour alone does not say, for a tooltip and a screen reader. Empty for a live price. */
export function toneWords(t: Tone, q?: Pick<DhanLiveQuote, 'session'>): string {
  if (t.why === 'last') return 'last session';
  if (t.why === 'stale') return q?.session ? `old price, of ${day(q.session)}` : 'old price';
  return '';
}

/** The sentence over a map while the exchange is shut; null while it is open. */
export function shutWords(m: Moment): string | null {
  if (m.open) return null;
  return `${m.preOpen ? 'Pre-open: trading starts at 09:15' : 'Market closed'}. ${m.session ? `Colours and changes are those of the last session, ${day(m.session)}.` : ''}`.trim();
}
