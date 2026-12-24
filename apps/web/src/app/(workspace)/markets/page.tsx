import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MarketsList } from '@/components/markets/MarketsList';

export const metadata: Metadata = { title: 'Markets — StartOva' };

/** Suspense: the list reads its filter from the address. */
export default function MarketsPage() {
  return <Suspense><MarketsList /></Suspense>;
}
