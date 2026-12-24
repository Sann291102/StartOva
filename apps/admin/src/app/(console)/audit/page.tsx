import { Suspense } from 'react';
import { Audit } from '@/console/pages/Audit';

export const metadata = { title: 'Audit' };

export default function Page() {
  return <Suspense><Audit /></Suspense>;
}
