import { Suspense } from 'react';
import { Backtesting } from '@/components/backtesting/Backtesting';

export const metadata = { title: 'Backtesting — StartOva' };

export default function BacktestingPage() {
  return <Suspense><Backtesting /></Suspense>;
}
