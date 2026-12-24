import { useMemo } from 'react';
import { usePrices } from '../hooks/usePrices';
import { eachOnce, namesIn } from './stocks';

/** `namesIn` for the stocks of the feed. Built when the names change, not with every new price. */
export function useNamesIn() {
  const { stocks } = usePrices();
  const all = eachOnce(stocks);
  const key = all.map((s) => s.symbol).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => namesIn(all), [key]);
}
