import { useEffect, useMemo, useState } from 'react';
import { usePrices } from '../hooks/usePrices';
import { STALL_MS, newestOf, type Moment } from './tone';

/**
 * The state of the feed that decides colours. Whether the feed has stalled is
 * measured without the visitor's clock: at first by the clock of the bridge
 * (`servedAt`), and from then on by how long the newest price has not changed.
 */
export function useMoment(lastSession = false): Moment {
  const { stocks, status, phase, servedAt } = usePrices();
  const { session, newest } = useMemo(() => newestOf(stocks ?? []), [stocks]);
  const open = status === 'live';
  const [stuckAt, setStuckAt] = useState<number | null>(null);
  useEffect(() => {
    if (!open || newest === null) return;
    const timer = setTimeout(() => setStuckAt(newest), STALL_MS);
    return () => clearTimeout(timer);
  }, [open, newest]);
  const behind = newest !== null && servedAt ? Date.parse(servedAt) - newest > STALL_MS : false;
  const stalled = open && newest !== null && (stuckAt === newest || behind);
  const preOpen = !open && phase === 'PRE_OPEN';
  return useMemo(() => ({ open, preOpen, stalled, session, newest, lastSession }), [open, preOpen, stalled, session, newest, lastSession]);
}
