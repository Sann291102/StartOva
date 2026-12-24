import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MarketsPerformance } from '@/components/markets/MarketsPerformance';

export const metadata: Metadata = { title: 'Performance — StartOva' };

export default function Page() {
  return <Suspense><MarketsPerformance /></Suspense>;
}
