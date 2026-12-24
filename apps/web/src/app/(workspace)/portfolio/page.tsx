import { Suspense } from 'react';
import { Portfolio } from '@/components/portfolio/new/Portfolio';

export const metadata = { title: 'Portfolio — StartOva' };

/** The paper account. `/orders` and `/positions` open their view of it. */
export default function PortfolioPage() {
  return <Suspense><Portfolio /></Suspense>;
}
