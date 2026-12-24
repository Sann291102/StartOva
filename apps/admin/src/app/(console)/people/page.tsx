import { Suspense } from 'react';
import { People } from '@/console/pages/People';

export const metadata = { title: 'People' };

export default function Page() {
  return <Suspense><People /></Suspense>;
}
