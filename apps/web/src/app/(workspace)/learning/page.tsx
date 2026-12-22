import { PathsClient } from '@/components/learning-v2/PathsClient';

export const metadata = { title: 'Learning — StartOva' };

/**
 * Learning home (Task 4C, 2026-12-22): beginner, intermediate and advanced
 * tracks of structured lessons with adaptive quizzes (services/api
 * `/learning/v2`). The generated course hub that was here moved, unchanged,
 * to /learning/library.
 */
export default function LearningPage() {
  return <PathsClient />;
}
