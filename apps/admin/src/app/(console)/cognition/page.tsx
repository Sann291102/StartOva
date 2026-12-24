import { Suspense } from 'react';
import { Cognition } from '@/console/pages/Graph';

export const metadata = { title: 'Cognition' };

export default function Page() {
  return <Suspense><Cognition /></Suspense>;
}
