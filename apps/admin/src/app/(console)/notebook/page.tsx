import { Suspense } from 'react';
import { Notebook } from '@/console/pages/Notebook';

export const metadata = { title: 'Notebook' };

export default function Page() {
  return <Suspense><Notebook /></Suspense>;
}
