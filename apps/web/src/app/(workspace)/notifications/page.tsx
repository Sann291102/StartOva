import { Suspense } from 'react';
import { Alerts } from '@/components/alerts/Alerts';

export const metadata = { title: 'Alerts — StartOva' };

export default function NotificationsPage() {
  return <Suspense><Alerts /></Suspense>;
}
