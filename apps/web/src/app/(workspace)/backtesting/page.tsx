import { Suspense } from 'react';
import { Backtesting } from '@/components/backtesting';

export const metadata = { title: 'Backtesting — StartOva' };

export default function BacktestingPage() {
  return <Suspense><Backtesting /></Suspense>;
}
