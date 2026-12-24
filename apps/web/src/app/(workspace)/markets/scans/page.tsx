import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MarketsScans } from '@/components/markets/MarketsScans';

export const metadata: Metadata = { title: 'Scans — StartOva' };

export default function Page() {
  return <Suspense><MarketsScans /></Suspense>;
}
