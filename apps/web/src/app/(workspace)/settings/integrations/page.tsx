import { Suspense } from 'react';
import { Integrations } from '@/components/settings/new/Trust';

export const metadata = { title: 'Integrations — StartOva Settings' };

export default function Page() {
  return <Suspense><Integrations /></Suspense>;
}
