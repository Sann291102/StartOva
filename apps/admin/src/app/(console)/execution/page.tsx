import { Suspense } from 'react';
import { Execution } from '@/console/pages/Execution';

export const metadata = { title: 'Execution' };

export default function Page() {
  return <Suspense><Execution /></Suspense>;
}
