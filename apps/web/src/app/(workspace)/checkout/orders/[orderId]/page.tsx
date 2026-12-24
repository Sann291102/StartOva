import { Suspense } from 'react';
import { OrderResult } from '@/components/billing/new/OrderResult';

export const metadata = { title: 'Order status — StartOva' };

export default async function OrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  return <Suspense><OrderResult orderId={orderId} /></Suspense>;
}
