import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MarketsFlow } from '@/components/markets/MarketsFlow';

export const metadata: Metadata = { title: 'Institutional flow — StartOva' };

export default function Page() {
  return <Suspense><MarketsFlow /></Suspense>;
}
