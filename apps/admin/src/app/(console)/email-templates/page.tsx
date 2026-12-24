import { Suspense } from 'react';
import { EmailTemplates } from '@/console/pages/Messages';

export const metadata = { title: 'Email templates' };

export default function Page() {
  return <Suspense><EmailTemplates /></Suspense>;
}
