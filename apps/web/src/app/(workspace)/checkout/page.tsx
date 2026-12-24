import { Suspense } from 'react';
import { Checkout } from '@/components/billing/new/Checkout';

export const metadata = { title: 'Checkout — StartOva' };

export default function CheckoutPage() {
  return <Suspense><Checkout /></Suspense>;
}
