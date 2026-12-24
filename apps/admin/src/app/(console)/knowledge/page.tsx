import { Suspense } from 'react';
import { Knowledge } from '@/console/pages/Graph';

export const metadata = { title: 'Knowledge' };

export default function Page() {
  return <Suspense><Knowledge /></Suspense>;
}
