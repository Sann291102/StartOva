import { Suspense } from 'react';
import { CheckoutClient } from './CheckoutClient';

export const metadata = {
  title: 'Checkout · StartOva',
  description: 'Buy Learning Pro or a StartOva Intelligence pass.',
};

export default function CheckoutPage() {
  return (
    <Suspense fallback={null}>
      <CheckoutClient />
    </Suspense>
  );
}
