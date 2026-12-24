import { Suspense } from 'react';
import { Skeleton } from '@startova/ui';
import { Strategies } from '@/components/learning/new/Strategies';
import { getLessons, getStrategies } from '@/lib/learning/catalog';

export const metadata = { title: 'Strategies, StartOva Learning' };

/** The names and shapes; the text of an article stays on its own page. */
export default function LearningStrategiesPage() {
  const strategies = getStrategies().map(({ id, name, category, tier, summary, legs }) => ({ id, name, category, tier, summary, legs }));
  const articles = getLessons().map(({ id, name, tier, summary }) => ({ id, name, tier, summary }));
  return (
    <Suspense fallback={<Skeleton className="m-5 h-[420px]" />}>
      <Strategies strategies={strategies} articles={articles} />
    </Suspense>
  );
}
