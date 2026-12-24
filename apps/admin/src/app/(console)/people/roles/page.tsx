import { Suspense } from 'react';
import { Roles } from '@/console/pages/People';

export const metadata = { title: 'Roles' };

export default function Page() {
  return <Suspense><Roles /></Suspense>;
}
