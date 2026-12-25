import { useEffect, useRef, useState } from 'react';

/** One look at the price of the stock whose line is lit. */
export interface PriceLook { symbol: string | null; ltp: number | null; live: boolean }

/**
 * Whether a new price has come in between two looks. The light on the line says exactly
 * this, so everything else is no: the first look at a stock, another stock, a closed
 * market, a feed that is late, and the same price read again.
 */
export function arrived(before: PriceLook | null, now: PriceLook): boolean {
  return !!before && before.live && now.live && now.symbol !== null && before.symbol === now.symbol && before.ltp !== null && now.ltp !== null && before.ltp !== now.ltp;
}

/** Rises by one with every new price of this stock. */
export function useArrival(symbol: string | null, ltp: number | null, live: boolean): number {
  const [count, setCount] = useState(0);
  const before = useRef<PriceLook | null>(null);
  useEffect(() => {
    const now = { symbol, ltp, live };
    if (arrived(before.current, now)) setCount((n) => n + 1);
    before.current = now;
  }, [symbol, ltp, live]);
  return count;
}
