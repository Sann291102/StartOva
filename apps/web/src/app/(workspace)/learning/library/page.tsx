import { Suspense } from 'react';
import { Skeleton } from '@startova/ui';
import { Library } from '@/components/learning/new/Courses';

export const metadata = { title: 'Library, StartOva Learning' };

export default function LearningLibraryPage() {
  return (
    <Suspense fallback={<Skeleton className="m-5 h-[420px]" />}>
      <Library />
    </Suspense>
  );
}
