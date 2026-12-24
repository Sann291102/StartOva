import { Suspense } from 'react';
import { Operations } from '@/console/pages/Intelligence';

export const metadata = { title: 'Intelligence operations' };

export default function Page() {
  return <Suspense><Operations /></Suspense>;
}
