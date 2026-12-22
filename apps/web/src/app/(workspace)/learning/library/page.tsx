import { LearningClient } from '@/components/learning/LearningClient';

export const metadata = { title: 'Knowledge library — StartOva Learning' };

/**
 * The generated course hub (services/api LearningController proxying the
 * learning-platform generator), unchanged. It was the Learning homepage until
 * Task 4C made the structured lesson tracks the home; it lives here now.
 */
export default function LearningLibraryPage() {
  return <LearningClient />;
}
