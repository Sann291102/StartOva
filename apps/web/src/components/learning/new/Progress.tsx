'use client';

import { DataTable, Section, Skeleton, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { useLearningAnalytics } from '@/lib/learning-v2/api';
import type { ConceptStat } from '@/lib/learning-v2/types';
import { LearningPage, Week } from './Parts';

const percent = (x: number) => `${Math.round(x * 100)}%`;
const concept = (c: ConceptStat) => { const t = c.concept.replace(/-/g, ' '); return `${t.charAt(0).toUpperCase()}${t.slice(1)}`; };

/** `/learning/progress` (board "Learning-Progress"): what the server counted from real answers. */
export function Progress() {
  const q = useLearningAnalytics();
  const a = q.data;
  if (!a) return <LearningPage at="/learning/progress">{q.isError ? <Unavailable className="py-6" reason="Your progress cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : <Skeleton className="mt-5 h-[480px] w-full" />}</LearningPage>;
  // Where to practise: the lesson of the weakest concept, if the server names one.
  const again = a.recommendations.find((r) => r.kind === 'review' && !r.locked);
  const next = a.recommendations.filter((r) => r !== again);
  const list = (items: ConceptStat[], empty: string) => (items.length === 0 ? <p className="text-[13px] text-muted">{empty}</p> : <ul className="text-[14px]">{items.map((c) => <li key={c.concept} className="flex justify-between gap-3 py-0.5">{concept(c)}<span className="text-muted">{percent(c.accuracy)} of {c.answered}</span></li>)}</ul>);
  const figure = (label: string, value: string, id: string) => <div data-testid={id} className="py-3"><div className="text-[12px] text-muted">{label}</div><b className="text-[20px] tabular-nums">{value}</b></div>;
  return (
    <LearningPage at="/learning/progress">
      <p className="pt-3 text-[12px] text-muted">From your actual quiz answers. Accuracy uses your most recent answers, so improvement shows.</p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(150px,100%),1fr))] gap-x-8" data-testid="progress-stats">
        {figure('Lessons passed', `${a.lessonsPassed} of ${a.lessonsTotal}`, 'stat-passed')}
        {figure('Lessons read', String(a.lessonsRead), 'stat-read')}
        {figure('Quiz attempts', String(a.attempts), 'stat-attempts')}
        {figure('Accuracy', a.accuracy === null ? 'No answers yet' : `${percent(a.accuracy)}, ${a.answered} answers`, 'stat-accuracy')}
        {figure('Overall', `${a.progressPct}%`, 'stat-overall')}
      </div>
      <div className="flex flex-wrap gap-x-8 gap-y-5">
        <Section title="Every lesson" className="max-w-full flex-[999_1_560px]" data-testid="progress-lessons">
          <DataTable caption="Every lesson" rows={a.lessons} rowKey={(l) => l.lessonId} columns={[
            { key: 'l', label: 'Lesson', align: 'left', sortBy: (l) => l.title, cell: (l) => <UiLink href={`/learning/lessons/${l.lessonId}`} className="font-semibold hover:underline">{l.title}</UiLink> },
            { key: 'r', label: 'Read', align: 'left', hideOnPhone: true, sortBy: (l) => (l.read ? 1 : 0), cell: (l) => (l.read ? 'Yes' : 'No') },
            { key: 'q', label: 'Quizzes', hideOnPhone: true, sortBy: (l) => l.attempts, cell: (l) => (l.attempts ? l.attempts : '') },
            { key: 'b', label: 'Best quiz', sortBy: (l) => l.bestScorePct, cell: (l) => (l.bestScorePct === null ? '' : `${l.bestScorePct}%`) },
            { key: 's', label: 'State', align: 'left', sortBy: (l) => (l.passed ? 2 : l.read || l.attempts ? 1 : 0), cell: (l) => (l.passed ? <span className="text-up-text">Passed</span> : l.read || l.attempts > 0 ? 'Started' : 'Open') },
          ]} />
        </Section>
        <div className="flex min-w-0 max-w-full flex-[1_1_330px] flex-col gap-5">
          <Section title="Strong" meta={`${percent(a.thresholds.strong.accuracy)} or more`} data-testid="progress-strong">{list(a.strongConcepts, `Shows after ${a.thresholds.strong.minAnswers} answers on one idea.`)}</Section>
          <Section title="Practise again" meta={`Under ${percent(a.thresholds.weak.accuracy)}`} data-testid="progress-weak">
            {list(a.weakConcepts, 'Nothing below the line.')}
            {again && <UiLink href={`/learning/lessons/${again.lessonId}/quiz`} className={buttonClasses({ className: 'mt-2.5' })}>Practise with a new quiz</UiLink>}
          </Section>
          {a.activeDays && <Section title="This week" meta="Days you read a lesson or took a quiz"><Week days={a.activeDays} /></Section>}
          {next.length > 0 && <Section title="Recommended next" data-testid="progress-recommendations">{next.map((r) => <div key={r.lessonId} className="py-1"><UiLink href={`/learning/lessons/${r.lessonId}`} className="text-[14px] text-accent hover:underline">{r.title}</UiLink><p className="text-[12px] text-muted">{r.reason}{r.locked && ' It needs a plan.'}</p></div>)}</Section>}
        </div>
      </div>
    </LearningPage>
  );
}
