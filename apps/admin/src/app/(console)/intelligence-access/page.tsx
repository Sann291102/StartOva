import { Suspense } from 'react';
import { Access } from '@/console/pages/Access';

export const metadata = { title: 'Intelligence access' };

export default function Page() {
  return <Suspense><Access /></Suspense>;
}
