import { Suspense } from 'react';
import { Overview } from '@/console/pages/Overview';

export const metadata = { title: 'Overview' };

export default function Page() {
  return <Suspense><Overview /></Suspense>;
}
