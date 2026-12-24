import type { DhanOptionChain, DhanOptionLeg } from '@/lib/dhanLiveFeed';

/**
 * The option chain as the page shows it. Pure. What the exchange did not send is
 * null and is written as missing: a missing price is never 0.00.
 */
export interface ChainLeg {
  price: number | null;
  changePct: number | null;
  iv: number | null;
  oi: number | null;
  oiChangePct: number | null;
  volume: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
}
export interface ChainRow { strike: number; call: ChainLeg | null; put: ChainLeg | null }

const above0 = (n: number | null | undefined) => (typeof n === 'number' && n > 0 ? n : null);
const move = (now: number, before: number | null | undefined) => (above0(before) ? ((now - before!) / before!) * 100 : null);

export function legOf(l: DhanOptionLeg | null): ChainLeg | null {
  if (!l) return null;
  const price = above0(l.ltp);
  return {
    price,
    changePct: price === null ? null : move(price, l.previousClose),
    iv: above0(l.iv),
    oi: l.oi ?? null,
    oiChangePct: l.oi == null ? null : move(l.oi, l.previousOi),
    volume: l.volume ?? null,
    delta: l.delta ?? null,
    gamma: l.gamma ?? null,
    theta: l.theta ?? null,
    vega: l.vega ?? null,
  };
}

export const chainRows = (chain: DhanOptionChain | null): ChainRow[] =>
  (chain?.strikes ?? []).map((s) => ({ strike: s.strike, call: legOf(s.ce), put: legOf(s.pe) }));

/** The strike closest to the price, or null when the price is not known. */
export function nearestStrike(rows: readonly ChainRow[], spot: number | null): number | null {
  if (spot == null || rows.length === 0) return null;
  return rows.reduce((a, r) => (Math.abs(r.strike - spot) < Math.abs(a.strike - spot) ? r : a)).strike;
}

export interface ChainSummary {
  /** Open interest of puts for one of calls. */
  putCall: number | null;
  /** The strike at which the written options would pay out least at expiry. */
  maxPain: number | null;
  /** The plain average of every known implied volatility. */
  iv: number | null;
}

export function chainSummary(rows: readonly ChainRow[]): ChainSummary {
  const calls = rows.reduce((n, r) => n + (r.call?.oi ?? 0), 0);
  const puts = rows.reduce((n, r) => n + (r.put?.oi ?? 0), 0);
  const ivs = rows.flatMap((r) => [r.call?.iv, r.put?.iv]).filter((v): v is number => v != null);
  let maxPain: number | null = null;
  if (calls + puts > 0) {
    let least = Infinity;
    for (const { strike } of rows) {
      const paid = rows.reduce((n, r) => n + Math.max(0, strike - r.strike) * (r.call?.oi ?? 0) + Math.max(0, r.strike - strike) * (r.put?.oi ?? 0), 0);
      if (paid < least) { least = paid; maxPain = strike; }
    }
  }
  return { putCall: calls > 0 ? puts / calls : null, maxPain, iv: ivs.length ? ivs.reduce((a, v) => a + v, 0) / ivs.length : null };
}

/** What an option's price consists of. Null where a part is not known. */
export function madeOf(c: { strike: number; type: 'CE' | 'PE' }, price: number | null, spot: number | null) {
  const intrinsic = spot == null ? null : Math.max(0, c.type === 'CE' ? spot - c.strike : c.strike - spot);
  return {
    intrinsic,
    // An old last trade can lie under the intrinsic value: then there is no time value to state.
    time: price == null || intrinsic == null || price < intrinsic ? null : price - intrinsic,
    breakEven: price == null ? null : c.type === 'CE' ? c.strike + price : c.strike - price,
  };
}

/** What the figures of one contract say, in plain sentences. Never what to do with it. */
export function contractNotes(name: string, under: string, leg: ChainLeg, chainIv: number | null): string[] {
  const notes: string[] = [];
  if (leg.iv != null && chainIv != null) {
    const gap = leg.iv - chainIv;
    notes.push(Math.abs(gap) <= 1.5 ? `Implied volatility is ${leg.iv.toFixed(1)}%, close to the average of this expiry.` : `Implied volatility is ${leg.iv.toFixed(1)}%, ${gap > 0 ? 'above' : 'below'} the average of this expiry, ${chainIv.toFixed(1)}%.`);
  }
  if (leg.oiChangePct != null) {
    const n = Math.abs(leg.oiChangePct).toFixed(1);
    notes.push(leg.oiChangePct > 20 ? `Open interest is ${n}% higher than yesterday: contracts were added.` : leg.oiChangePct < -20 ? `Open interest is ${n}% lower than yesterday: contracts were closed.` : 'Open interest is near the level of yesterday.');
  }
  if (leg.delta != null) notes.push(`Delta is ${leg.delta.toFixed(2)}: when ${under} moves by ₹1, ${name} moves by about ₹${Math.abs(leg.delta).toFixed(2)}${leg.delta < 0 ? ' the other way' : ''}.`);
  return notes;
}
