import { Suspense } from 'react';
import { Footprints } from '@/console/pages/Footprints';

export const metadata = { title: 'Footprints' };

export default function Page() {
  return <Suspense><Footprints /></Suspense>;
}
