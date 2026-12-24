import { Suspense } from 'react';
import { Health } from '@/console/pages/Health';

export const metadata = { title: 'Health' };

export default function Page() {
  return <Suspense><Health /></Suspense>;
}
