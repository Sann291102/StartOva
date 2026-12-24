import { Suspense } from 'react';
import { Lab } from '@/console/pages/Learning';

export const metadata = { title: 'Lab' };

export default function Page() {
  return <Suspense><Lab /></Suspense>;
}
