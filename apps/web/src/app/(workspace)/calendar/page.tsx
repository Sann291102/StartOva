import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Calendar } from '@/components/calendar/Calendar';

export const metadata: Metadata = { title: 'Calendar — StartOva' };

export default function CalendarPage() {
  return <Suspense><Calendar /></Suspense>;
}
