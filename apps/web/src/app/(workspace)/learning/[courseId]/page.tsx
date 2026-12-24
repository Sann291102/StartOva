import { Course } from '@/components/learning/new/Courses';

export const metadata = { title: 'Course, StartOva Learning' };

export default async function CoursePage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  return <Course courseId={decodeURIComponent(courseId)} />;
}
