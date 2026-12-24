import { Suspense } from 'react';
import { Billing } from '@/console/pages/Billing';

export const metadata = { title: 'Billing' };

export default function Page() {
  return <Suspense><Billing /></Suspense>;
}
