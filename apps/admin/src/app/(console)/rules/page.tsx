import { Suspense } from 'react';
import { Rules } from '@/console/pages/Learning';

export const metadata = { title: 'Rules' };

export default function Page() {
  return <Suspense><Rules /></Suspense>;
}
