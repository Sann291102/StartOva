import { Suspense } from 'react';
import { Skeleton } from '@startova/ui';
import { Lesson } from '@/components/learning/new/Lesson';

export const metadata = { title: 'Lesson, StartOva Learning' };

/** One lesson; `?part=` names the open part. */
export default async function LessonPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = await params;
  return (
    <Suspense fallback={<Skeleton className="m-5 h-[520px]" />}>
      <Lesson lessonId={lessonId} />
    </Suspense>
  );
}
