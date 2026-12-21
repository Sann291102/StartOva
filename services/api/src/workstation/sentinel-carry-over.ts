import { MAX_PINS } from './intelligence-pins.service';

/**
 * PR D (Sentinel customer retirement): which of a customer's Sentinel watches
 * become Intelligence pins.
 *
 * A Sentinel watch said "I care about this symbol", plus the customer's own
 * option legs, levels and state. Intelligence has a home for the first part
 * only: the "Pin to my watch" list on the evidence panel. Levels, legs and
 * state have no home there (Intelligence keeps no personal trade levels), so
 * they stay in their rows, untouched and hidden.
 *
 * A symbol is carried over only when Intelligence actually reads it (it has a
 * structure snapshot), so every carried pin opens a real evidence panel
 * instead of "not scanned yet". Newest watch first, never past the pin limit,
 * never a symbol the customer has already pinned. Pure: the caller reads the
 * rows and writes the result.
 */

/** Same rule the pin route applies to `:symbol`. */
const PIN_SYMBOL = /^[A-Z0-9&_-]{1,30}$/;

export interface WatchRow {
  userId: string;
  symbol: string;
  createdAt: Date;
}

export type SkipReason = 'not_scanned' | 'invalid_symbol' | 'already_pinned' | 'pin_limit';

export interface UserCarryOver {
  userId: string;
  /** Symbols to pin, newest watch first. */
  pin: string[];
  /** Symbols left as they are, and why. */
  skipped: { symbol: string; reason: SkipReason }[];
}

export function normaliseWatchSymbol(raw: string): string {
  return raw.trim().toUpperCase();
}

export function planCarryOver(
  watches: readonly WatchRow[],
  scanned: ReadonlySet<string>,
  existingPins: ReadonlyMap<string, ReadonlySet<string>>,
  maxPins: number = MAX_PINS,
): UserCarryOver[] {
  const byUser = new Map<string, WatchRow[]>();
  for (const w of watches) {
    const list = byUser.get(w.userId) ?? [];
    list.push(w);
    byUser.set(w.userId, list);
  }

  const out: UserCarryOver[] = [];
  for (const userId of Array.from(byUser.keys()).sort()) {
    const rows = byUser.get(userId)!.slice().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const have = existingPins.get(userId) ?? new Set<string>();
    let room = Math.max(0, maxPins - have.size);
    const seen = new Set<string>();
    const plan: UserCarryOver = { userId, pin: [], skipped: [] };
    for (const row of rows) {
      const symbol = normaliseWatchSymbol(row.symbol);
      if (seen.has(symbol)) continue;
      seen.add(symbol);
      if (!PIN_SYMBOL.test(symbol)) plan.skipped.push({ symbol, reason: 'invalid_symbol' });
      else if (have.has(symbol)) plan.skipped.push({ symbol, reason: 'already_pinned' });
      else if (!scanned.has(symbol)) plan.skipped.push({ symbol, reason: 'not_scanned' });
      else if (room <= 0) plan.skipped.push({ symbol, reason: 'pin_limit' });
      else {
        plan.pin.push(symbol);
        room -= 1;
      }
    }
    out.push(plan);
  }
  return out;
}
