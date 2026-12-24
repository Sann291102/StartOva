import { Suspense } from 'react';
import { Questions } from '@/console/pages/Learning';

export const metadata = { title: 'Question quality' };

export default function Page() {
  return <Suspense><Questions /></Suspense>;
}
