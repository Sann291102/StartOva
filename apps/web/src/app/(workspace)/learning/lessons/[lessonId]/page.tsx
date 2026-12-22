import { LessonV2Client } from '@/components/learning-v2/LessonV2Client';

export const metadata = { title: 'Lesson — StartOva Learning' };

/** One structured lesson: objectives, illustrated sections, key terms, quiz entry. */
export default async function LessonPage({ params: paramsPromise }: { params: Promise<{ lessonId: string }> }) {
  const params = await paramsPromise;
  return <LessonV2Client lessonId={params.lessonId} />;
}
