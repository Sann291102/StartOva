import { Suspense } from 'react';
import { Skeleton } from '@startova/ui';
import { Intelligence } from '@/components/intelligence/new/Intelligence';

export const metadata = { title: 'StartOva Intelligence' };

/** The market stage, the list, one stock and the agents; the address says which. */
export default function IntelligencePage() {
  return (
    <Suspense fallback={<Skeleton className="m-5 h-[520px]" />}>
      <Intelligence />
    </Suspense>
  );
}
