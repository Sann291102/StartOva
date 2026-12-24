import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MarketsWatchlists } from '@/components/markets/MarketsWatchlists';

export const metadata: Metadata = { title: 'Watchlists — StartOva' };

export default function Page() {
  return <Suspense><MarketsWatchlists /></Suspense>;
}
