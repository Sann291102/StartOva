import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Research } from '@/components/research/new/Research';

export const metadata: Metadata = { title: 'Research — StartOva' };

export default function ResearchPage() {
  return <Suspense><Research /></Suspense>;
}
