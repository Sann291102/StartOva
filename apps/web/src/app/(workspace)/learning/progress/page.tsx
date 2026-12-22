import { ProgressClient } from '@/components/learning-v2/ProgressClient';

export const metadata = { title: 'Your progress — StartOva Learning' };

/** Attempts, accuracy, strong and weak concepts, and recommendations from real answers. */
export default function LearningProgressPage() {
  return <ProgressClient />;
}
