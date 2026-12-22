'use client';

import Link from 'next/link';
import { Badge, Card, cn } from '@startova/ui';
import { useLearningAnalytics, usePaths } from '@/lib/learning-v2/api';
import type { PathLesson, PathsResponse, Recommendation } from '@/lib/learning-v2/types';

/**
 * Learning home (Task 4C): three tracks of structured lessons, each with
 * stated objectives, a lesson page with illustrated examples and an adaptive
 * quiz. Progress and recommendations come from the learner's real answers
 * (`/learning/v2/analytics`). The generated course library stays available
 * at /learning/library.
 */
export function PathsClient() {
  const paths = usePaths();
  const analytics = useLearningAnalytics();

  if (paths.isError && !paths.data) {
    return (
      <Shell>
        <p className="text-[13px] text-muted">
          Could not load Learning.{' '}
          <button type="button" onClick={() => void paths.refetch()} className="font-semibold text-accent underline underline-offset-2">
            Try again
          </button>
        </p>
      </Shell>
    );
  }
  if (!paths.data) return <Shell><p className="text-[13px] text-muted">Loading…</p></Shell>;
  const data = paths.data;

  return (
    <Shell>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-text">Learning</h1>
          <p className="mt-0.5 max-w-2xl text-[12.5px] text-muted">
            Structured lessons from candlesticks to Smart Money Concepts. Every lesson states what you will be able to do, shows illustrated examples, and ends with a quiz that changes each time you take it.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-[12px]">
          <Link href="/learning/progress" className="rounded-lg border border-border px-3 py-1.5 font-semibold text-text hover:bg-hover" data-testid="learning-progress-link">
            Your progress
          </Link>
          <Link href="/learning/library" className="rounded-lg border border-border px-3 py-1.5 font-semibold text-text hover:bg-hover">
            Knowledge library
          </Link>
          <Link href="/learning/strategies" className="rounded-lg border border-border px-3 py-1.5 font-semibold text-text hover:bg-hover">
            Strategies
          </Link>
        </div>
      </header>

      <ProgressStrip data={data} />

      <Recommendations items={analytics.data?.recommendations} loading={analytics.isLoading} />

      {data.tracks.map((t) => (
        <section key={t.id} className="space-y-2" data-testid={`learning-track-${t.id}`}>
          <div className="flex items-baseline gap-2">
            <h2 className="text-[14px] font-bold text-text">{t.title}</h2>
            <span className="text-[12px] text-muted">{t.summary}</span>
            {t.id === 'beginner' ? <Badge tone="brand" className="px-1.5 py-0 text-[9px]">Free</Badge> : t.locked ? <Badge tone="warning" className="px-1.5 py-0 text-[9px]">Learning Pro</Badge> : null}
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {t.lessons.map((l) => (
              <LessonCard key={l.id} lesson={l} />
            ))}
          </div>
        </section>
      ))}
    </Shell>
  );
}

function ProgressStrip({ data }: { data: PathsResponse }) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-card border border-border bg-card px-4 py-3 text-[12px]" data-testid="learning-progress-strip">
      <span className="text-muted">
        Lessons passed <span className="font-semibold text-text">{data.progress.lessonsPassed}</span> of {data.progress.lessonsTotal}
      </span>
      <div className="h-1.5 w-48 overflow-hidden rounded-full bg-border2">
        <div className="h-full rounded-full bg-accent" style={{ width: `${data.progress.pct}%` }} />
      </div>
      <span className="font-semibold text-text">{data.progress.pct}%</span>
      <span className="text-faint">A lesson counts as passed at 70% or better on its quiz.</span>
    </div>
  );
}

const KIND_LABEL: Record<Recommendation['kind'], string> = {
  review: 'Review',
  continue: 'Continue',
  next: 'Next',
  start: 'Start here',
};

function Recommendations({ items, loading }: { items?: Recommendation[]; loading: boolean }) {
  if (loading) return null;
  if (!items || items.length === 0) return null;
  return (
    <Card title="Recommended next" subtitle="from your quiz answers" data-testid="learning-recommendations">
      <ul className="space-y-1.5">
        {items.map((r) => (
          <li key={r.lessonId}>
            <Link href={`/learning/lessons/${r.lessonId}`} className="flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-hover">
              <Badge tone={r.kind === 'review' ? 'warning' : 'brand'} className="px-1.5 py-0 text-[9px]">{KIND_LABEL[r.kind]}</Badge>
              <span className="text-[13px] font-semibold text-text">{r.title}</span>
              {r.locked && <span className="text-[11px] text-amber">Learning Pro</span>}
              <span className="w-full pl-1 text-[11.5px] text-muted md:ml-auto md:w-auto">{r.reason}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function LessonCard({ lesson }: { lesson: PathLesson }) {
  const s = lesson.status;
  return (
    <Link
      href={`/learning/lessons/${lesson.id}`}
      data-testid={`learning-lesson-${lesson.id}`}
      data-locked={lesson.locked ? 'true' : 'false'}
      className={cn('block rounded-card border border-border bg-card p-3.5 shadow-card transition-colors duration-micro hover:border-accent', lesson.locked && 'opacity-80')}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13.5px] font-semibold text-text">{lesson.title}</span>
        {lesson.locked ? (
          <span className="shrink-0 text-[11px] text-amber">🔒 Learning Pro</span>
        ) : s?.passed ? (
          <Badge tone="positive" className="shrink-0 px-1.5 py-0 text-[9px]">Passed {s.bestScorePct}%</Badge>
        ) : s?.bestScorePct != null ? (
          <Badge tone="neutral" className="shrink-0 px-1.5 py-0 text-[9px]">Best {s.bestScorePct}%</Badge>
        ) : s?.read ? (
          <Badge tone="neutral" className="shrink-0 px-1.5 py-0 text-[9px]">Read</Badge>
        ) : null}
      </div>
      <p className="mt-1 text-[12px] text-muted">{lesson.summary}</p>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-faint">
        <span>{lesson.minutes} min</span>
        <span>{lesson.objectives} objectives</span>
        {s && s.attempts > 0 && <span>{s.attempts} quiz attempt{s.attempts > 1 ? 's' : ''}</span>}
        {lesson.prerequisites.length > 0 && <span>After: {lesson.prerequisites.map((p) => p.title).join(', ')}</span>}
      </div>
    </Link>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-[1100px] space-y-4 p-4">{children}</div>;
}
