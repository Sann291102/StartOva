import { Suspense } from 'react';
import { Agents } from '@/console/pages/Agents';

export const metadata = { title: 'Agents' };

export default function Page() {
  return <Suspense><Agents /></Suspense>;
}
