import { Suspense } from 'react';
import { IntelligenceChart } from '@/console/pages/Intelligence';

export const metadata = { title: 'Intelligence chart' };

export default function Page() {
  return <Suspense><IntelligenceChart /></Suspense>;
}
