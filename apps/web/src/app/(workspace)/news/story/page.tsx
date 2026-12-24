import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Story } from '@/components/news/Story';

export const metadata: Metadata = { title: 'News story — StartOva' };

export default function StoryPage() {
  return <Suspense><Story /></Suspense>;
}
