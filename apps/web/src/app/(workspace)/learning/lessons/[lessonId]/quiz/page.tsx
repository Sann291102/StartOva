import { Suspense } from 'react';
import { QuizClient } from '@/components/learning-v2/QuizClient';

export const metadata = { title: 'Quiz — StartOva Learning' };

/** The adaptive quiz for one lesson. `?attempt=` resumes an attempt after a reload. */
export default async function QuizPage({ params: paramsPromise }: { params: Promise<{ lessonId: string }> }) {
  const params = await paramsPromise;
  return (
    <Suspense fallback={<p className="p-4 text-[13px] text-muted">Loading…</p>}>
      <QuizClient lessonId={params.lessonId} />
    </Suspense>
  );
}
