import { Suspense } from 'react';
import { Announcement } from '@/console/pages/Messages';

export const metadata = { title: 'Messages' };

export default function Page() {
  return <Suspense><Announcement /></Suspense>;
}
