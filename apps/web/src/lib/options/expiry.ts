/**
 * Option expiry and strike helpers. Pure, no market values.
 *
 * Moved out of `lib/mock/optionChain.ts` (audit P0, 2026-12-22), which also
 * held an invented expiry table, a fixed NIFTY-shaped ATM strike and a made-up
 * IV smile. Expiries now come only from Dhan's expiry list (ISO dates), and a
 * screen without one says the chain is unavailable.
 */

/** NSE strike intervals per underlying (exchange circulars are the source of
 *  truth and do get revised). Anything not listed uses DEFAULT_STRIKE_STEP. */
const STRIKE_STEP_BY_SYMBOL: Record<string, number> = {
  NIFTY: 50,
  BANKNIFTY: 100,
  FINNIFTY: 50,
  SENSEX: 100,
  MIDCPNIFTY: 25,
};

export const DEFAULT_STRIKE_STEP = 50;

export function strikeStepFor(symbol: string): number {
  return STRIKE_STEP_BY_SYMBOL[symbol] ?? DEFAULT_STRIKE_STEP;
}

/** ISO `YYYY-MM-DD` -> display label ("28 Jul"). Parsed as UTC midnight so the
 *  calendar date never shifts a day with the browser's timezone. */
export function formatExpiryLabel(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Resolves a real expiry (an ISO date from Dhan's list, carried through
 * `/trade?expiry=...`) into `{label, days}` for day-count maths. Anything that
 * is not an ISO date returns null: the old fixed labels ("28 Jul") named no
 * real series and are no longer accepted.
 */
export function resolveExpiry(value: string, now: number = Date.now()): { label: string; days: number } | null {
  if (!ISO_DATE_RE.test(value)) return null;
  const expiryMs = new Date(`${value}T15:30:00+05:30`).getTime(); // NSE expiry cutoff, IST
  if (Number.isNaN(expiryMs)) return null;
  return { label: formatExpiryLabel(value), days: Math.max(0, (expiryMs - now) / 86_400_000) };
}
