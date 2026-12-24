import { CourseLesson } from '@/components/learning/new/Courses';

export const metadata = { title: 'Lesson, StartOva Learning' };

export default async function CourseLessonPage({ params }: { params: Promise<{ courseId: string; conceptId: string }> }) {
  const { courseId, conceptId } = await params;
  return <CourseLesson courseId={decodeURIComponent(courseId)} conceptId={decodeURIComponent(conceptId)} />;
}
