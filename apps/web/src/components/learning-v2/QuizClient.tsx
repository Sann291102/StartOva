'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Badge, Card, cn } from '@startova/ui';
import { ApiError } from '@/lib/api';
import { isLockedError, learningV2Api, useInvalidateLearningV2 } from '@/lib/learning-v2/api';
import type { AnswerInput, AttemptResponse, Feedback, FinishResponse, PublicQuestion } from '@/lib/learning-v2/types';
import { moveItem, parseNumberInput } from '@/lib/learning-v2/quiz-input';
import { IllustrationChart } from './IllustrationChart';

/**
 * The adaptive quiz player. The server builds each attempt (fresh questions,
 * order and difficulty), grades every answer once and explains mistakes; this
 * screen only collects answers and shows what the server said. The attempt id
 * sits in the URL (`?attempt=`) so a reload resumes instead of starting over.
 */

const FORMAT_LABEL: Record<PublicQuestion['format'], string> = {
  'multiple-choice': 'Multiple choice',
  'true-false': 'True or false',
  numeric: 'Enter a number',
  ordering: 'Put in order',
  'chart-pick': 'Pick on the chart',
};

const DIFFICULTY_LABEL = ['', 'Foundation', 'Applied', 'Challenging'];

export function QuizClient({ lessonId }: { lessonId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const attemptParam = params.get('attempt');
  const invalidate = useInvalidateLearningV2();

  const [attempt, setAttempt] = useState<AttemptResponse | null>(null);
  const [feedback, setFeedback] = useState<Record<number, Feedback>>({});
  const [current, setCurrent] = useState(0);
  const [summary, setSummary] = useState<FinishResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);

  const adopt = useCallback((a: AttemptResponse) => {
    const fb: Record<number, Feedback> = {};
    for (const f of a.answered) fb[f.position] = f;
    setAttempt(a);
    setFeedback(fb);
    setSummary(null);
    const firstOpen = a.questions.find((q) => !fb[q.position]);
    setCurrent(firstOpen ? firstOpen.position : a.questions.length - 1);
  }, []);

  const fail = useCallback((e: unknown) => {
    if (isLockedError(e)) setLocked(true);
    else if (e instanceof ApiError && e.status === 429) setError('Too many quizzes started in the last minute. Wait a moment and try again.');
    else setError(e instanceof Error ? e.message : 'Something went wrong.');
  }, []);

  // The attempt a new quiz has just replaced. The URL still names it for a
  // moment, and it must not be loaded again over the new one.
  const replaced = useRef<string | null>(null);

  // Resume an attempt named in the URL.
  useEffect(() => {
    if (!attemptParam || attempt?.attemptId === attemptParam || replaced.current === attemptParam) return;
    let cancelled = false;
    setBusy(true);
    learningV2Api
      .attempt(attemptParam)
      .then((a) => {
        if (cancelled) return;
        if (a.lessonId !== lessonId) {
          router.replace(pathname);
          return;
        }
        adopt(a);
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof ApiError && (e.status === 404 || e.status === 400)) router.replace(pathname);
        else fail(e);
      })
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
      // The cancelled load no longer clears this, and a busy quiz takes no answer.
      setBusy(false);
    };
  }, [attemptParam, attempt?.attemptId, lessonId, adopt, fail, pathname, router]);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const a = await learningV2Api.startQuiz(lessonId);
      replaced.current = attemptParam;
      adopt(a);
      router.replace(`${pathname}?attempt=${a.attemptId}`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function submit(q: PublicQuestion, input: AnswerInput) {
    if (!attempt) return;
    setBusy(true);
    setError(null);
    try {
      const fb = await learningV2Api.answer(attempt.attemptId, q.position, input);
      setFeedback((prev) => ({ ...prev, [q.position]: fb }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (!attempt) return;
    setBusy(true);
    setError(null);
    try {
      setSummary(await learningV2Api.finish(attempt.attemptId));
      invalidate();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const answeredCount = useMemo(() => Object.keys(feedback).length, [feedback]);

  if (locked) {
    return (
      <Shell lessonId={lessonId}>
        <div className="rounded-card border border-amber/40 bg-amber/5 p-6 text-center" data-testid="quiz-locked">
          <h1 className="text-base font-bold text-text">Requires Learning Pro</h1>
          <p className="mt-1 text-[12.5px] text-muted">Quizzes on intermediate and advanced lessons come with Learning Pro. The beginner track is open to everyone.</p>
          <Link href="/checkout?item=learning_monthly" className="mt-4 inline-block rounded-lg bg-accent px-5 py-2 text-[13px] font-semibold text-accent-on">
            Unlock Learning Pro
          </Link>
        </div>
      </Shell>
    );
  }

  if (summary) return <Summary lessonId={lessonId} summary={summary} onAgain={start} busy={busy} />;

  if (!attempt) {
    return (
      <Shell lessonId={lessonId}>
        <Card title="Lesson quiz" data-testid="quiz-intro">
          <p className="text-[13px] text-text">
            Five or six questions covering every objective of the lesson, in mixed formats. You get the right answer and an explanation after each one. Taking the quiz again gives you different questions, and the difficulty follows how you answered before.
          </p>
          {error && <p className="mt-2 text-[12.5px] text-down">{error}</p>}
          <button type="button" onClick={start} disabled={busy || !!attemptParam} className="mt-3 rounded-lg bg-accent px-5 py-2 text-[13px] font-semibold text-accent-on hover:opacity-90 disabled:opacity-60" data-testid="quiz-start">
            {busy ? 'Preparing…' : 'Start the quiz'}
          </button>
        </Card>
      </Shell>
    );
  }

  const q = attempt.questions[current];
  const fb = feedback[q.position];
  const allAnswered = answeredCount === attempt.questions.length;

  return (
    <Shell lessonId={lessonId}>
      <div className="flex flex-wrap items-center gap-2" data-testid="quiz-progress">
        {attempt.questions.map((x) => (
          <button
            key={x.position}
            type="button"
            onClick={() => setCurrent(x.position)}
            aria-label={`Question ${x.position + 1}`}
            className={cn(
              'h-7 w-7 rounded-full border text-[11px] font-semibold',
              x.position === current ? 'border-accent text-accent' : 'border-border text-muted',
              feedback[x.position] && (feedback[x.position].correct ? 'bg-up-bg' : 'bg-down-bg'),
            )}
          >
            {x.position + 1}
          </button>
        ))}
        <span className="ml-auto text-[12px] text-muted">
          {answeredCount} of {attempt.questions.length} answered
        </span>
      </div>

      <QuestionCard key={`${attempt.attemptId}-${q.position}`} question={q} feedback={fb} busy={busy} onSubmit={(input) => submit(q, input)} />

      {error && <p className="text-[12.5px] text-down">{error}</p>}

      <div className="flex flex-wrap gap-2">
        {fb && !allAnswered && (
          <button
            type="button"
            onClick={() => {
              const next = attempt.questions.find((x) => x.position > q.position && !feedback[x.position]) ?? attempt.questions.find((x) => !feedback[x.position]);
              if (next) setCurrent(next.position);
            }}
            className="rounded-lg bg-accent px-5 py-2 text-[13px] font-semibold text-accent-on hover:opacity-90"
            data-testid="quiz-next"
          >
            Next question
          </button>
        )}
        {answeredCount > 0 && (
          <button
            type="button"
            onClick={finish}
            disabled={busy}
            className={cn('rounded-lg px-5 py-2 text-[13px] font-semibold disabled:opacity-60', allAnswered ? 'bg-accent text-accent-on' : 'border border-border text-text hover:bg-hover')}
            data-testid="quiz-finish"
          >
            {allAnswered ? 'See results' : 'Finish early'}
          </button>
        )}
      </div>
    </Shell>
  );
}

function QuestionCard({ question: q, feedback, busy, onSubmit }: { question: PublicQuestion; feedback?: Feedback; busy: boolean; onSubmit: (a: AnswerInput) => void }) {
  const [choice, setChoice] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [order, setOrder] = useState<string[]>(() => (q.items ?? []).map((i) => i.id));
  const answered = !!feedback;
  const value = parseNumberInput(text);
  const ready = q.options ? !!choice : q.format === 'numeric' ? value !== null : order.length > 0;

  function send() {
    if (q.options && choice) onSubmit({ choice });
    else if (q.format === 'numeric' && value !== null) onSubmit({ value });
    else if (q.items) onSubmit({ order });
  }

  const itemText = new Map((q.items ?? []).map((i) => [i.id, i.text]));

  return (
    <div className="space-y-3 rounded-card border border-border bg-card p-4" data-testid="quiz-question" data-format={q.format}>
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <Badge tone="neutral" className="px-1.5 py-0 text-[9px]">{FORMAT_LABEL[q.format]}</Badge>
        <Badge tone="neutral" className="px-1.5 py-0 text-[9px]">{DIFFICULTY_LABEL[q.difficulty]}</Badge>
        <span className="text-faint">Objective: {q.objective.text}</span>
      </div>
      <p className="text-[14px] font-semibold text-text" data-testid="quiz-prompt">{q.prompt}</p>
      {q.scenario && <p className="rounded-lg bg-bg px-3 py-2 font-mono text-[12px] text-text">{q.scenario}</p>}
      {q.chart && <IllustrationChart chart={q.chart} height={230} testId="quiz-chart" />}

      {q.options && (
        <div role="radiogroup" aria-label="Answer options" className="grid grid-cols-1 gap-1.5">
          {q.options.map((o) => {
            const picked = choice === o.letter;
            return (
              <button
                key={o.letter}
                type="button"
                role="radio"
                aria-checked={picked}
                disabled={answered || busy}
                onClick={() => setChoice(o.letter)}
                data-testid="quiz-option"
                data-letter={o.letter}
                className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-left text-[13px] transition-colors', picked ? 'border-accent bg-accent-bg text-text' : 'border-border text-text hover:bg-hover', answered && 'cursor-default')}
              >
                <span className="font-mono font-semibold text-muted">{o.letter}.</span>
                <span>{o.text}</span>
              </button>
            );
          })}
        </div>
      )}

      {q.format === 'numeric' && (
        <label className="flex items-center gap-2 text-[13px]">
          <span className="text-muted">Your answer</span>
          <input
            type="text"
            inputMode="decimal"
            value={text}
            disabled={answered || busy}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ready && !answered && send()}
            className="w-40 rounded-lg border border-border bg-bg px-2 py-1.5 font-mono text-text"
            data-testid="quiz-number"
            aria-label="Your answer"
          />
          {q.unit && <span className="text-muted">{q.unit}</span>}
          {text && value === null && <span className="text-[11.5px] text-down">Enter a number</span>}
        </label>
      )}

      {q.items && (
        <ol className="space-y-1.5" data-testid="quiz-ordering">
          {order.map((id, i) => (
            <li key={id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-[13px] text-text" data-item={id}>
              <span className="font-mono text-muted">{i + 1}.</span>
              <span className="flex-1">{itemText.get(id)}</span>
              <button type="button" aria-label="Move up" disabled={answered || busy || i === 0} onClick={() => setOrder((o) => moveItem(o, i, -1))} className="rounded border border-border px-1.5 text-muted disabled:opacity-40">↑</button>
              <button type="button" aria-label="Move down" disabled={answered || busy || i === order.length - 1} onClick={() => setOrder((o) => moveItem(o, i, 1))} className="rounded border border-border px-1.5 text-muted disabled:opacity-40">↓</button>
            </li>
          ))}
        </ol>
      )}

      {!answered && (
        <button type="button" onClick={send} disabled={!ready || busy} className="rounded-lg bg-accent px-5 py-2 text-[13px] font-semibold text-accent-on hover:opacity-90 disabled:opacity-50" data-testid="quiz-submit">
          {busy ? 'Checking…' : 'Check answer'}
        </button>
      )}

      {feedback && (
        <div className={cn('rounded-lg border p-3 text-[12.5px]', feedback.correct ? 'border-up bg-up-bg' : 'border-down bg-down-bg')} data-testid="quiz-feedback" data-correct={feedback.correct ? 'true' : 'false'}>
          <p className="font-bold text-text">{feedback.correct ? 'Correct' : 'Not quite'}</p>
          {!feedback.correct && (
            <p className="mt-1 text-text">
              <span className="font-semibold">Answer:</span> {feedback.correctAnswer}
            </p>
          )}
          {feedback.mistake && <p className="mt-1 text-text" data-testid="quiz-mistake">{feedback.mistake}</p>}
          <p className="mt-1 text-muted">{feedback.explanation}</p>
        </div>
      )}
    </div>
  );
}

function Summary({ lessonId, summary, onAgain, busy }: { lessonId: string; summary: FinishResponse; onAgain: () => void; busy: boolean }) {
  const passed = summary.scorePct >= 70;
  return (
    <Shell lessonId={lessonId}>
      <div className="rounded-card border border-border bg-card p-5" data-testid="quiz-summary">
        <p className="text-[12px] uppercase tracking-wide text-faint">Quiz result</p>
        <p className="mt-1 text-2xl font-bold text-text" data-testid="quiz-score">
          {summary.correct} / {summary.total} · {summary.scorePct}%
        </p>
        <p className={cn('mt-1 text-[13px] font-semibold', passed ? 'text-up' : 'text-muted')}>{passed ? 'Lesson passed' : '70% passes this lesson'}</p>
        {summary.answered < summary.total && <p className="mt-1 text-[12px] text-faint">{summary.total - summary.answered} question{summary.total - summary.answered > 1 ? 's' : ''} left unanswered count as not correct.</p>}
        <table className="mt-4 w-full text-[12.5px]">
          <thead>
            <tr className="text-left text-faint">
              <th className="py-1 font-medium">Objective</th>
              <th className="py-1 text-right font-medium">Correct</th>
            </tr>
          </thead>
          <tbody>
            {summary.objectives.map((o) => (
              <tr key={o.id} className="border-t border-border">
                <td className="py-1.5 pr-2 text-text">{o.text}</td>
                <td className="py-1.5 text-right font-mono text-text">{o.answered ? `${o.correct}/${o.answered}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={onAgain} disabled={busy} className="rounded-lg bg-accent px-5 py-2 text-[13px] font-semibold text-accent-on hover:opacity-90 disabled:opacity-60" data-testid="quiz-again">
            {busy ? 'Preparing…' : 'New quiz, new questions'}
          </button>
          <Link href={`/learning/lessons/${lessonId}`} className="rounded-lg border border-border px-4 py-2 text-[13px] font-semibold text-text hover:bg-hover">
            Back to the lesson
          </Link>
          <Link href="/learning/progress" className="rounded-lg border border-border px-4 py-2 text-[13px] font-semibold text-text hover:bg-hover">
            Your progress
          </Link>
        </div>
      </div>
      {summary.recommendations.length > 0 && (
        <Card title="Recommended next" subtitle="from your answers so far" data-testid="quiz-recommendations">
          <ul className="space-y-1">
            {summary.recommendations.map((r) => (
              <li key={r.lessonId} className="text-[12.5px]">
                <Link href={`/learning/lessons/${r.lessonId}`} className="font-semibold text-accent hover:underline">{r.title}</Link>
                {r.locked && <span className="ml-1 text-amber">(Learning Pro)</span>}
                <span className="text-muted"> · {r.reason}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Shell>
  );
}

function Shell({ lessonId, children }: { lessonId: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[820px] space-y-4 p-4">
      <Link href={`/learning/lessons/${lessonId}`} className="text-[12px] text-accent hover:underline">← Back to the lesson</Link>
      {children}
    </div>
  );
}
