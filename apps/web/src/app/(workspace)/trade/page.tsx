import { Suspense } from 'react';
import { Skeleton } from '@startova/ui';
import { Trade } from '@/components/trade/new/Trade';
import { getStrategies } from '@/lib/learning/catalog';

export const metadata = { title: 'Trade — StartOva Terminal' };

/**
 * The structures of Learning are read from the lessons when the site is built and
 * passed on, so `?strategy=<id>` opens without asking for anything.
 */
export default function TradePage() {
  return (
    <Suspense fallback={<Skeleton className="m-5 h-[520px]" />}>
      <Trade strategies={getStrategies()} />
    </Suspense>
  );
}
