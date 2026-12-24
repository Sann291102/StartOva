import { Suspense } from 'react';
import { AgentTrades } from '@/console/pages/Orders';

export const metadata = { title: 'Agent trades' };

export default function Page() {
  return <Suspense><AgentTrades /></Suspense>;
}
