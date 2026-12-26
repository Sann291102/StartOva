import { chartDay } from '@/lib/hooks/liveCandle';

/**
 * Safety, attribution, keyboard-focus, and local-persistence helpers shared by
 * all StartOva Vela chart surfaces.
 */

/** Mandatory Apache-2.0 NOTICE link destination for Vela attribution. */
export const VELA_ATTRIBUTION_URL = 'https://velacharts.dev';
export const VELA_ATTRIBUTION_LABEL = 'Charts by Vela';

/**
 * Returns true when an event originates inside an editable text field or
 * dialog control so chart keyboard shortcuts never steal keystrokes from
 * Tara chat, symbol search, or the order ticket.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') return false;
  const el = target as HTMLElement;
  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"], [role="textbox"]')) return true;
  return false;
}

/**
 * Scoped persistence key for manual user drawings in `localStorage`.
 * Keyed by both user scope and `seriesKey` so switching accounts or symbols
 * never leaks drawings across instruments.
 */
export function velaDrawingsStorageKey(scope: string, seriesKey: string): string {
  return `startova:vela:drawings:v1:${scope}:${seriesKey}`;
}

/**
 * What was kept before choices belonged to a person goes to the first person who
 * opens the chart again, once, so nobody loses a drawing and nobody else sees it.
 */
function adopt(own: string, shared: string): void {
  if (own === shared || window.localStorage.getItem(own) !== null) return;
  const old = window.localStorage.getItem(shared);
  if (old === null) return;
  window.localStorage.setItem(own, old);
  window.localStorage.removeItem(shared);
}

export function loadPersistedDrawings(scope: string, seriesKey: string): unknown | null {
  if (typeof window === 'undefined') return null;
  try {
    adopt(velaDrawingsStorageKey(scope, seriesKey), velaDrawingsStorageKey('local', seriesKey));
    const raw = window.localStorage.getItem(velaDrawingsStorageKey(scope, seriesKey));
    if (!raw) return null;
    // Drawn before daily candles stood on their own day: each end goes with its candle.
    return JSON.parse(raw, (key, value: unknown) => (key === 'time' && typeof value === 'number' ? chartDay(value) : value)) as unknown;
  } catch {
    return null;
  }
}

export function savePersistedDrawings(scope: string, seriesKey: string, doc: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(velaDrawingsStorageKey(scope, seriesKey), JSON.stringify(doc));
  } catch {
    // Quota exceeded or private mode — chart still works in memory.
  }
}

/**
 * Scoped persistence key for active native indicator type IDs.
 * Keyed per symbol (NOT per timeframe) so indicators like Volume and RSI
 * survive timeframe switches (e.g. 15m -> 5m) and browser reloads.
 */
export function velaIndicatorsStorageKey(scope: string, indicatorKey: string): string {
  return `startova:vela:indicators:v1:${scope}:${indicatorKey}`;
}

/** Only the types. The settings that may stand behind an "@" are for `keptIndicators`. */
export function loadPersistedIndicators(scope: string, indicatorKey: string): string[] {
  return Array.from(new Set(persistedEntries(scope, indicatorKey).map((e) => e.split('@')[0]!)));
}

function persistedEntries(scope: string, indicatorKey: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(velaIndicatorsStorageKey(scope, indicatorKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)));
  } catch {
    return [];
  }
}

/** The same, but null when nothing was ever chosen for this instrument. */
export function keptIndicators(scope: string, indicatorKey: string): string[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const own = velaIndicatorsStorageKey(scope, indicatorKey);
    adopt(own, velaIndicatorsStorageKey('local', indicatorKey));
    return window.localStorage.getItem(own) === null ? null : persistedEntries(scope, indicatorKey);
  } catch {
    return null;
  }
}

export function savePersistedIndicators(scope: string, indicatorKey: string, types: readonly string[]): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = Array.from(new Set(types.filter((v) => typeof v === 'string' && v.trim().length > 0)));
    window.localStorage.setItem(velaIndicatorsStorageKey(scope, indicatorKey), JSON.stringify(clean));
  } catch {
    // Quota exceeded or private mode — indicators remain active in memory.
  }
}
