import { Suspense } from 'react';
import { Customer } from '@/console/pages/People';

export const metadata = { title: 'Customer' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Suspense><Customer id={id} /></Suspense>;
}
