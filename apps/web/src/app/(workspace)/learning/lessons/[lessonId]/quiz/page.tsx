import { Suspense } from 'react';
import { Skeleton } from '@startova/ui';
import { Quiz } from '@/components/learning/new/Quiz';

export const metadata = { title: 'Quiz, StartOva Learning' };

/** The quiz of one lesson; `?attempt=` goes on with one after a reload. */
export default async function QuizPage({ params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = await params;
  return (
    <Suspense fallback={<Skeleton className="m-5 h-[420px]" />}>
      <Quiz lessonId={lessonId} />
    </Suspense>
  );
}
