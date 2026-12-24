import { Suspense } from 'react';
import { PriceDisplay } from '@/console/pages/Health';

export const metadata = { title: 'Price display' };

export default function Page() {
  return <Suspense><PriceDisplay /></Suspense>;
}
