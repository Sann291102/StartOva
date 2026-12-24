import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MarketsMap } from '@/components/markets/MarketsMap';

export const metadata: Metadata = { title: 'Market map — StartOva' };

export default function Page() {
  return <Suspense><MarketsMap /></Suspense>;
}
