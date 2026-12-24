import type { Metadata } from 'next';
import { Suspense } from 'react';
import { News } from '@/components/news/News';

export const metadata: Metadata = { title: 'News — StartOva' };

export default function NewsPage() {
  return <Suspense><News /></Suspense>;
}
