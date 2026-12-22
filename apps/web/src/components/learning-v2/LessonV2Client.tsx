'use client';

import Link from 'next/link';
import { Badge, Card } from '@startova/ui';
import { isLockedError, isNotFoundError, useCompleteLessonV2, useLessonV2 } from '@/lib/learning-v2/api';
import { HistoricalExamples } from './HistoricalExamples';
import { IllustrationChart } from './IllustrationChart';

/**
 * One Learning v2 lesson: objectives first, then sections with illustrated
 * examples (synthetic charts, always labelled), real historical examples
 * (labelled with instrument, dates and source), key terms, common mistakes,
 * and the way into the adaptive quiz.
 */
export function LessonV2Client({ lessonId }: { lessonId: string }) {
  const q = useLessonV2(lessonId);
  const complete = useCompleteLessonV2();

  if (q.isError && isLockedError(q.error)) return <LockedLesson />;
  if (q.isError && isNotFoundError(q.error)) {
    return (
      <Shell>
        <p className="text-[13px] text-muted">
          Lesson not found. <Link className="text-accent" href="/learning">Back to Learning</Link>
        </p>
      </Shell>
    );
  }
  if (q.isError) {
    return (
      <Shell>
        <p className="text-[13px] text-muted">
          Could not load this lesson.{' '}
          <button type="button" onClick={() => void q.refetch()} className="font-semibold text-accent underline underline-offset-2">
            Try again
          </button>
        </p>
      </Shell>
    );
  }
  if (!q.data) return <Shell><p className="text-[13px] text-muted">Loading…</p></Shell>;

  const { lesson, status, illustrationNote } = q.data;
  const read = status?.read || complete.isSuccess;

  return (
    <Shell>
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <Link href="/learning" className="text-accent hover:underline">← Learning</Link>
        <Badge tone="neutral" className="px-1.5 py-0 text-[9px] capitalize">{lesson.track}</Badge>
        <span className="text-faint">{lesson.minutes} min</span>
      </div>
      <header>
        <h1 className="text-xl font-bold text-text" data-testid="lesson-title">{lesson.title}</h1>
        <p className="mt-1 max-w-3xl text-[13px] text-muted">{lesson.summary}</p>
        {lesson.prerequisites.length > 0 && (
          <p className="mt-1 text-[12px] text-faint">
            Builds on:{' '}
            {lesson.prerequisites.map((p, i) => (
              <span key={p.id}>
                {i > 0 && ', '}
                <Link href={`/learning/lessons/${p.id}`} className="text-accent hover:underline">{p.title}</Link>
              </span>
            ))}
          </p>
        )}
      </header>

      <Card title="After this lesson you will be able to" data-testid="lesson-objectives">
        <ul className="list-disc space-y-1 pl-5 text-[13px] text-text">
          {lesson.objectives.map((o) => (
            <li key={o.id}>{o.text}</li>
          ))}
        </ul>
      </Card>

      {lesson.sections.map((s) => (
        <section key={s.heading} className="space-y-2" data-testid="lesson-section">
          <h2 className="text-[15px] font-bold text-text">{s.heading}</h2>
          {s.paragraphs.map((p, i) => (
            <p key={i} className="max-w-3xl text-[13.5px] leading-relaxed text-text">{p}</p>
          ))}
          {s.points && s.points.length > 0 && (
            <ul className="max-w-3xl list-disc space-y-0.5 pl-5 text-[13px] text-text">
              {s.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {s.chart && <IllustrationChart chart={s.chart} note={illustrationNote} />}
        </section>
      ))}

      <HistoricalExamples lessonId={lesson.id} />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Card title="Key terms">
          <dl className="space-y-1.5 text-[12.5px]">
            {lesson.keyTerms.map((k) => (
              <div key={k.term}>
                <dt className="font-semibold text-text">{k.term}</dt>
                <dd className="text-muted">{k.meaning}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card title="Common mistakes">
          <ul className="list-disc space-y-1 pl-5 text-[12.5px] text-text">
            {lesson.commonMistakes.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-card p-4">
        <Link
          href={`/learning/lessons/${lesson.id}/quiz`}
          className="rounded-lg bg-accent px-5 py-2 text-[13px] font-semibold text-accent-on hover:opacity-90"
          data-testid="lesson-start-quiz"
        >
          {status && status.attempts > 0 ? 'Take a new quiz' : 'Take the quiz'}
        </Link>
        <button
          type="button"
          onClick={() => complete.mutate(lesson.id)}
          disabled={read || complete.isPending}
          className="rounded-lg border border-border px-4 py-2 text-[13px] font-semibold text-text hover:bg-hover disabled:opacity-60"
          data-testid="lesson-mark-read"
        >
          {read ? 'Marked as read' : complete.isPending ? 'Saving…' : 'Mark as read'}
        </button>
        {status && status.bestScorePct != null && (
          <span className="text-[12px] text-muted">
            Best quiz score {status.bestScorePct}% over {status.attempts} attempt{status.attempts > 1 ? 's' : ''}
            {status.passed ? ' · passed' : ' · 70% passes'}
          </span>
        )}
        <span className="w-full text-[11.5px] text-faint">Each quiz is generated fresh: different questions, scenarios and order every time, at a difficulty that follows your answers.</span>
      </div>
    </Shell>
  );
}

function LockedLesson() {
  return (
    <Shell>
      <Link href="/learning" className="text-[12px] text-accent hover:underline">← Learning</Link>
      <div className="mx-auto mt-4 max-w-lg rounded-card border border-amber/40 bg-amber/5 p-6 text-center" data-testid="lesson-locked">
        <div className="mb-2 text-2xl">🔒</div>
        <h1 className="text-base font-bold text-text">Requires Learning Pro</h1>
        <p className="mt-1 text-[12.5px] text-muted">
          The beginner track is open to everyone. Intermediate and advanced lessons, their quizzes and their analytics come with Learning Pro.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link href="/checkout?item=learning_monthly" className="inline-block rounded-lg bg-accent px-5 py-2 text-[13px] font-semibold text-accent-on hover:opacity-90">
            Unlock Learning Pro
          </Link>
          <Link href="/learning" className="inline-block rounded-lg border border-border px-4 py-2 text-[13px] font-semibold text-text hover:bg-hover">
            Back to the beginner track
          </Link>
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-[900px] space-y-4 p-4">{children}</div>;
}
