'use client';

import { useState } from 'react';
import { KeyValue, Section, SegmentedControl, Skeleton, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { useLearningAnalytics, usePaths } from '@/lib/learning-v2/api';
import { TOPICS, allLessons, daysInARow, topicOf, type TopicName } from '@/lib/learning-v2/home';
import type { PathLesson } from '@/lib/learning-v2/types';
import { LearningPage, Picture, Tile, Week, grid, useReading } from './Parts';

const percent = (x: number | null) => (x === null ? 'No answers yet' : `${Math.round(x * 100)}%`);

/** `/learning` (board "Learning"). What was passed and answered is the server's; where somebody stopped reading is this browser's. */
export function Home() {
  const paths = usePaths();
  const analytics = useLearningAnalytics();
  const { reading } = useReading();
  const [topic, setTopic] = useState<TopicName | 'All'>('All');

  // Both together, so that nothing moves when the second one comes.
  if (!paths.data || analytics.isPending) return <LearningPage at="/learning">{paths.isError ? <Unavailable className="py-6" reason="The lessons cannot be loaded right now." onRetry={() => void paths.refetch()} busy={paths.isFetching} /> : <Skeleton className="mt-5 h-[520px] w-full" />}</LearningPage>;
  const lessons = allLessons(paths.data);
  const a = analytics.data ?? null;
  const by = new Map(lessons.map((l) => [l.id, l]));
  const part = (l: PathLesson) => reading?.parts[l.id];
  const open = lessons.filter((l) => !l.locked);
  // The lesson last read, unless it is passed; else what the answers point to; else the first one.
  const last = reading?.last ? by.get(reading.last) : undefined;
  const recommended = (a?.recommendations ?? []).filter((r) => by.has(r.lessonId));
  const now = (last && !last.status?.passed && !last.locked ? last : undefined) ?? by.get(recommended.find((r) => !r.locked)?.lessonId ?? '') ?? open.find((l) => !l.status?.passed) ?? open[0];
  const others = recommended.filter((r) => r.lessonId !== now?.id);
  const started = !!now && (!!part(now) || !!now.status?.read || (now.status?.attempts ?? 0) > 0);
  const under = (l: PathLesson) => [topicOf(l.topic), `${l.minutes} minutes`, l.locked ? 'needs a plan' : l.status?.passed ? 'passed' : l.status?.bestScorePct != null ? `best quiz ${l.status.bestScorePct}%` : l.status?.read ? 'read' : part(l) ? `${part(l)!.at + 1} of ${part(l)!.of} parts` : null].filter(Boolean).join(', ');
  const shown = lessons.filter((l) => topic === 'All' || topicOf(l.topic) === topic);
  const names = TOPICS.filter((t) => lessons.some((l) => topicOf(l.topic) === t));

  return (
    <LearningPage at="/learning">
      {now && (
        <div className="flex flex-wrap items-center gap-6 border-b border-border py-[18px]" data-testid="learning-now" data-lesson={now.id}>
          <div className="max-w-full flex-[0_1_330px] max-[760px]:hidden"><Picture name={now.title} lesson={now.id} /></div>
          <div className="min-w-0 flex-[1_1_320px]">
            <span className="text-[12px] text-muted">{started ? 'Continue where you left off' : 'Start here'}</span>
            <h2 className="text-[24px] font-bold leading-8">{now.title}</h2>
            <p className="text-[14px] text-muted">{part(now) ? `Part ${part(now)!.at + 1} of ${part(now)!.of}.` : now.summary}</p>
            <div className="flex flex-wrap gap-2 pt-2.5">
              <UiLink href={`/learning/lessons/${now.id}${part(now)?.at ? `?part=${part(now)!.at + 1}` : ''}`} className={buttonClasses()}>{started ? 'Continue' : 'Start the lesson'}</UiLink>
              <UiLink href={`/learning/lessons/${now.id}/quiz`} className={buttonClasses({ variant: 'outline' })}>Take the quiz</UiLink>
            </div>
          </div>
          <div className="min-w-[180px] max-[760px]:w-full" data-testid="learning-progress-strip">
            <KeyValue items={[
              { label: 'Lessons passed', value: `${paths.data.progress.lessonsPassed} of ${paths.data.progress.lessonsTotal}` },
              ...(a ? [{ label: 'Accuracy', value: percent(a.accuracy) }] : []),
              ...(a?.activeDays ? [{ label: 'Days in a row', value: daysInARow(a.activeDays, Date.now()) }] : []),
            ]} />
          </div>
        </div>
      )}

      {a?.activeDays && <Section title="This week" meta="Days you read a lesson or took a quiz" divider={false} className="py-4"><Week days={a.activeDays} /></Section>}

      {others.length > 0 && (
        <Section title="Recommended next" meta="From what you have read and answered" className="pb-4" data-testid="learning-recommendations">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(230px,100%),1fr))] gap-[18px]">
            {others.map((r) => <Tile key={r.lessonId} href={`/learning/lessons/${r.lessonId}`} name={r.title} lesson={r.lessonId} under={<>{under(by.get(r.lessonId)!)}<span className="block">{r.reason}</span></>} locked={r.locked} />)}
          </div>
        </Section>
      )}

      <Section title={`All ${lessons.length} lessons`} className="pb-4" actions={<SegmentedControl label="Topic" value={topic} onChange={setTopic} options={[{ value: 'All', label: 'All' }, ...names.map((t) => ({ value: t, label: t }))]} />}>
        <div className={grid}>
          {shown.map((l) => <Tile key={l.id} small href={`/learning/lessons/${l.id}`} name={l.title} lesson={l.id} under={under(l)} locked={l.locked} data-testid={`learning-lesson-${l.id}`} />)}
        </div>
        <p className="pt-1 text-[12px] text-muted">The pictures are drawings, not market data.{lessons.some((l) => l.locked) && <> Lessons with a lock need Learning Pro or StartOva Intelligence. <UiLink href="/intelligence/plans" className="text-accent hover:underline">See the plans</UiLink></>}</p>
      </Section>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(320px,100%),1fr))] gap-x-8 gap-y-5">
        <Section title="Older courses"><p className="text-[13px] text-muted">Beginner, Intermediate and Advanced paths from the first version. Your progress there is kept.</p><UiLink href="/learning/library" className="inline-block py-1 text-[12px] text-accent hover:underline">Open the library</UiLink></Section>
        <Section title="Practise what you learned"><p className="text-[13px] text-muted">Open a chart and look for it yourself. Paper money only.</p><UiLink href="/trade" className="inline-block py-1 text-[12px] text-accent hover:underline">Open Trade</UiLink></Section>
      </div>
    </LearningPage>
  );
}
