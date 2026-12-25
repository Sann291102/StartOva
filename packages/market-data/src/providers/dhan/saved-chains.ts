import { istDateKey } from '../../calendar/nse-calendar';

/**
 * What the option chain page can still show while Dhan does not answer.
 *
 * On 2026-12-25 Dhan answered 502 on `/optionchain` and `/optionchain/expirylist`
 * for hours. The bridge had been started during the outage, held nothing in
 * memory, and the page was empty: no expiries and no strikes. Two facts did not
 * depend on Dhan answering at that moment:
 *
 *  - which expiries are listed: the scrip master, loaded at start, names every
 *    option contract with its expiry (`ContractExpiries`);
 *  - the last chain Dhan did send, if it is kept on disk (`SavedChains`).
 *
 * A saved chain is for LOOKING AT, with its time beside it. It must never price
 * an order, a position or a stored snapshot: those have their own, much shorter
 * limit in `degraded-chain.ts`. The bridge therefore answers it only to a
 * request that asks for it, in its own field, with `strikes` left empty.
 */

/** The listed expiry days of each underlying, from the scrip master's contracts. */
export class ContractExpiries {
  private readonly days = new Map<string, Set<string>>();

  /**
   * The day is read in IST. The master writes a local time without a zone, so
   * the instant depends on the host's clock; the IST day of it is the same on
   * an IST and on a UTC host.
   */
  add(underlying: string, expiry: Date): void {
    if (Number.isNaN(expiry.getTime())) return;
    const key = underlying.trim().toUpperCase();
    const known = this.days.get(key) ?? new Set<string>();
    known.add(istDateKey(expiry));
    this.days.set(key, known);
  }

  /** Every listed day, earliest first. Past days are the caller's to drop. */
  list(underlying: string): string[] {
    return [...(this.days.get(underlying.trim().toUpperCase()) ?? [])].sort();
  }
}

export interface ChainBody<S> {
  spot: number | null;
  strikes: S[];
}

export interface SavedChain<S> extends ChainBody<S> {
  /** When Dhan sent it, in ms. */
  at: number;
}

/** A full NIFTY chain is about 100 KB, so the file stays within some megabytes. */
export const SAVED_CHAINS_MAX = 250;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The last chain Dhan sent for each underlying and expiry. */
export class SavedChains<S extends { strike: number }> {
  private readonly chains = new Map<string, SavedChain<S>>();
  private changed = false;

  constructor(private readonly max = SAVED_CHAINS_MAX) {}

  private static key(symbol: string, expiry: string): string {
    return `${symbol.trim().toUpperCase()}|${expiry}`;
  }

  /** An empty chain is not kept: it would replace the last real one. */
  put(symbol: string, expiry: string, body: ChainBody<S>, at: number): void {
    if (!body.strikes.length || !DAY.test(expiry)) return;
    const key = SavedChains.key(symbol, expiry);
    // Taken out first, so the oldest answer is always the first of the map.
    this.chains.delete(key);
    this.chains.set(key, { at, spot: body.spot, strikes: body.strikes });
    while (this.chains.size > this.max) this.chains.delete(this.chains.keys().next().value!);
    this.changed = true;
  }

  /** Null when nothing is kept, or when the series has expired. */
  get(symbol: string, expiry: string, tradingDate: string): SavedChain<S> | null {
    if (expiry < tradingDate) return null;
    return this.chains.get(SavedChains.key(symbol, expiry)) ?? null;
  }

  /** What to write to disk, or null when nothing changed since the last write. */
  takeChanges(tradingDate: string): Record<string, SavedChain<S>> | null {
    if (!this.changed) return null;
    for (const key of this.chains.keys()) if (key.slice(key.indexOf('|') + 1) < tradingDate) this.chains.delete(key);
    this.changed = false;
    return Object.fromEntries(this.chains);
  }

  /** The last write failed, so the next one must try again. */
  markChanged(): void {
    this.changed = true;
  }

  /** Read back what was written. Anything malformed or expired is left out. */
  restore(raw: unknown, tradingDate: string, now: number): number {
    if (typeof raw !== 'object' || raw === null) return 0;
    const good: Array<[string, SavedChain<S>]> = [];
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      const expiry = key.slice(key.indexOf('|') + 1);
      if (!key.includes('|') || !DAY.test(expiry) || expiry < tradingDate) continue;
      const v = value as Partial<SavedChain<S>> | null;
      if (!v || typeof v.at !== 'number' || !(v.at > 0 && v.at <= now)) continue;
      if (!Array.isArray(v.strikes) || !v.strikes.length || !v.strikes.every((s) => Number.isFinite(s?.strike))) continue;
      good.push([key, { at: v.at, spot: typeof v.spot === 'number' ? v.spot : null, strikes: v.strikes }]);
    }
    good.sort((a, b) => a[1].at - b[1].at);
    for (const [key, chain] of good.slice(-this.max)) this.chains.set(key, chain);
    return this.chains.size;
  }
}
