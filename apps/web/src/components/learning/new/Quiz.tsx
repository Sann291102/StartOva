'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Button, DataTable, Section, Skeleton, Tag, TextInput, UiLink, buttonClasses, cn } from '@startova/ui';
import { IllustrationChart } from '@/components/learning-v2/IllustrationChart';
import { ApiError } from '@/lib/api';
import { isLockedError, learningV2Api, useInvalidateLearningV2, useLessonV2 } from '@/lib/learning-v2/api';
import { moveItem, parseNumberInput } from '@/lib/learning-v2/quiz-input';
import type { AnswerInput, AttemptResponse, Feedback, FinishResponse, PublicQuestion } from '@/lib/learning-v2/types';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { NeedsPlan } from './Parts';

/**
 * `/learning/lessons/[lessonId]/quiz` (board "Quiz"). The server makes the questions
 * and marks every answer once; this collects answers and shows what it said. The
 * attempt stands in the address, so that a reload goes on where it was.
 */
export function Quiz({ lessonId }: { lessonId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const asked = useSearchParams().get('attempt');
  const invalidate = useInvalidateLearningV2();
  const lesson = useLessonV2(lessonId).data?.lesson;
  const ask = useWorkspaceStore((s) => s.askAssistant);

  const [attempt, setAttempt] = useState<AttemptResponse | null>(null);
  const [feedback, setFeedback] = useState<Record<number, Feedback>>({});
  const [current, setCurrent] = useState(0);
  const [summary, setSummary] = useState<FinishResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  /** The attempt a new quiz took the place of: the address still names it for a moment. */
  const replaced = useRef<string | null>(null);

  const adopt = useCallback((a: AttemptResponse) => {
    const told: Record<number, Feedback> = {};
    for (const f of a.answered) told[f.position] = f;
    setAttempt(a);
    setFeedback(told);
    setSummary(null);
    setCurrent(Math.max(0, a.questions.findIndex((q) => !told[q.position])));
  }, []);
  const fail = useCallback((e: unknown) => {
    if (isLockedError(e)) setLocked(true);
    else if (e instanceof ApiError && e.status === 429) setError('Too many quizzes in the last minute. Wait a moment and try again.');
    else setError(e instanceof Error ? e.message : 'It did not work. Try again.');
  }, []);
  const doing = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (e) { fail(e); } finally { setBusy(false); }
  };

  useEffect(() => {
    if (!asked || attempt?.attemptId === asked || replaced.current === asked) return undefined;
    let gone = false;
    setBusy(true);
    learningV2Api.attempt(asked)
      .then((a) => { if (gone) return; if (a.lessonId !== lessonId || (a.status && a.status !== 'open')) router.replace(pathname); else adopt(a); })
      .catch((e) => { if (gone) return; if (e instanceof ApiError && (e.status === 404 || e.status === 400)) router.replace(pathname); else fail(e); })
      .finally(() => { if (!gone) setBusy(false); });
    return () => { gone = true; setBusy(false); };
  }, [asked, attempt?.attemptId, lessonId, adopt, fail, pathname, router]);

  const start = () => doing(async () => {
    const a = await learningV2Api.startQuiz(lessonId);
    replaced.current = asked;
    adopt(a);
    router.replace(`${pathname}?attempt=${a.attemptId}`);
  });
  const answer = (q: PublicQuestion, input: AnswerInput) => doing(async () => {
    const told = await learningV2Api.answer(attempt!.attemptId, q.position, input);
    setFeedback((all) => ({ ...all, [q.position]: told }));
  });
  const finish = () => doing(async () => { setSummary(await learningV2Api.finish(attempt!.attemptId)); invalidate(); });

  const title = lesson ? `${lesson.title}, quiz` : 'Quiz';
  const wrong = error && <p role="alert" className="pt-3 text-[13px] text-down-text">{error}</p>;
  const back = <UiLink href={`/learning/lessons/${lessonId}`} className="inline-block py-1 text-[12px] text-accent hover:underline">Back to lesson</UiLink>;
  const rule = <p className="pt-3.5 text-[12px] text-muted">70% passes the lesson. Answers are marked by the server. A new set of questions is made each time.</p>;

  if (locked) return <Frame><NeedsPlan testId="quiz-locked" title="This quiz needs a plan" text="The quizzes of the beginner lessons are open to everybody. The others come with Learning Pro or StartOva Intelligence." back={{ href: '/learning', label: 'Back to the open lessons' }} /></Frame>;
  if (summary) return <Result lessonId={lessonId} title={title} summary={summary} busy={busy} onAgain={start} error={wrong} />;
  if (!attempt) {
    return (
      <Frame>
        {back}
        <h1 className="py-2 text-[20px] font-bold">{title}</h1>
        {asked && busy ? <Skeleton className="h-[320px] w-full" /> : (
          <div data-testid="quiz-intro">
            <p className="text-[16px]">Five or six questions about everything this lesson teaches. After each answer you see the right one and why.</p>
            {wrong}
            <Button className="mt-4" onClick={start} disabled={busy} data-testid="quiz-start">{busy ? 'Preparing' : 'Start the quiz'}</Button>
            {rule}
          </div>
        )}
      </Frame>
    );
  }

  const q = attempt.questions[current]!;
  const told = feedback[q.position];
  const done = Object.keys(feedback).length;
  const all = done === attempt.questions.length;
  const next = () => {
    const n = attempt.questions.findIndex((x, i) => i > current && !feedback[x.position]);
    setCurrent(n >= 0 ? n : attempt.questions.findIndex((x) => !feedback[x.position]));
  };
  return (
    <Frame>
      {back}
      <div className="flex flex-wrap items-center justify-between gap-2 py-2"><h1 className="text-[20px] font-bold">{title}</h1><span className="text-[14px] text-muted">Question {current + 1} of {attempt.questions.length}</span></div>
      <div className="flex gap-1 pb-3" data-testid="quiz-progress" role="group" aria-label="Questions">
        {attempt.questions.map((x, i) => {
          const f = feedback[x.position];
          return <button key={x.position} type="button" aria-label={`Question ${i + 1}${f ? (f.correct ? ', right' : ', not right') : ''}`} aria-current={i === current ? 'step' : undefined} onClick={() => setCurrent(i)} className="flex-1 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:py-5"><span className={cn('block rounded-full', i === current ? 'h-[7px]' : 'h-[5px]', f || i === current ? 'bg-accent' : 'bg-border2')} /></button>;
        })}
      </div>
      <Question key={`${attempt.attemptId}${q.position}`} question={q} told={told} busy={busy} onAnswer={(a) => void answer(q, a)}>
        {told && !all && <Button onClick={next} data-testid="quiz-next">Next question</Button>}
        {done > 0 && <Button variant={all ? 'primary' : 'outline'} onClick={finish} disabled={busy} data-testid="quiz-finish">{all ? 'See the result' : 'Finish early'}</Button>}
        {told && <Button variant="outline" onClick={() => ask(`Show me on a chart: ${q.prompt}`)}>Show me on a chart</Button>}
      </Question>
      {wrong}
      {rule}
    </Frame>
  );
}

const Frame = ({ children }: { children: React.ReactNode }) => <div className="mx-auto max-w-[800px] px-5 py-5 max-[760px]:px-4 max-[760px]:pb-24">{children}</div>;

function Question({ question: q, told, busy, onAnswer, children }: { question: PublicQuestion; told: Feedback | undefined; busy: boolean; onAnswer: (a: AnswerInput) => void; children: React.ReactNode }) {
  const [choice, setChoice] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [order, setOrder] = useState<string[]>(() => (q.items ?? []).map((i) => i.id));
  const value = parseNumberInput(text);
  const ready = q.options ? choice !== null : q.format === 'numeric' ? value !== null : order.length > 0;
  const name = new Map((q.items ?? []).map((i) => [i.id, i.text]));
  const box = 'flex min-h-[48px] items-center gap-3 rounded-control border px-4 py-3 text-[14px]';
  const moved = useRef<HTMLOListElement>(null);
  const move = (i: number, by: -1 | 1) => {
    setOrder((o) => moveItem(o, i, by));
    // The keyboard stays on the item that was moved.
    requestAnimationFrame(() => { const row = moved.current?.children[i + by]; (row?.querySelector<HTMLButtonElement>(`[data-by="${by}"]:not([disabled])`) ?? row?.querySelector<HTMLButtonElement>('button:not([disabled])'))?.focus(); });
  };
  return (
    <form data-testid="quiz-question" data-format={q.format} onSubmit={(e) => { e.preventDefault(); if (told || busy || !ready) return; onAnswer(q.options ? { choice: choice! } : q.format === 'numeric' ? { value: value! } : { order }); }}>
      <p className="text-[18px] leading-7" id="quiz-question-text" data-testid="quiz-prompt">{q.prompt}</p>
      {q.scenario && <p className="mt-3 rounded-control bg-hover px-3.5 py-2.5 text-[14px]">{q.scenario}</p>}
      {q.chart && <div className="pt-4"><IllustrationChart chart={q.chart} height={230} testId="quiz-chart" /></div>}
      <div className="py-[18px]">
        {q.options && (
          <div role="radiogroup" aria-labelledby="quiz-question-text" className="flex flex-col gap-2.5">
            {q.options.map((o) => (
              <label key={o.letter} data-testid="quiz-option" data-letter={o.letter} className={cn(box, 'cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-accent', choice === o.letter ? 'border-accent bg-accent-bg' : 'border-border2 bg-card hover:bg-hover', told && 'cursor-default')}>
                <input type="radio" name={`q${q.position}`} value={o.letter} checked={choice === o.letter} disabled={!!told || busy} onChange={() => setChoice(o.letter)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" /><span>{q.format === 'chart-pick' && o.text.trim() !== o.letter && <b>{o.letter}. </b>}{o.text}</span>
              </label>
            ))}
          </div>
        )}
        {q.format === 'numeric' && (
          <label className="flex flex-wrap items-center gap-2.5 text-[14px]"><span className="text-muted">Your answer</span><TextInput inputMode="decimal" autoComplete="off" value={text} disabled={!!told || busy} onChange={(e) => setText(e.target.value)} className="!w-[180px]" data-testid="quiz-number" />{q.unit && <span className="text-muted">{q.unit}</span>}{text && value === null && <span className="text-[13px] text-down-text">Type a number</span>}</label>
        )}
        {q.items && (
          <ol ref={moved} className="flex flex-col gap-2.5" data-testid="quiz-ordering">
            {order.map((id, i) => (
              <li key={id} data-item={id} className={cn(box, 'border-border2 bg-card')}><span className="text-muted">{i + 1}</span><span className="flex-1">{name.get(id)}</span>
                {([[-1, 'up', i === 0], [1, 'down', i === order.length - 1]] as const).map(([by, word, end]) => <button key={word} type="button" data-by={by} aria-label={`Move ${word}: ${name.get(id)}`} disabled={!!told || busy || end} onClick={() => move(i, by)} className="grid h-8 w-8 place-items-center rounded-control border border-border2 hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 max-[760px]:h-11 max-[760px]:w-11">{by < 0 ? '↑' : '↓'}</button>)}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div aria-live="polite">
        {told && (
          <div className="mb-3.5 rounded-card border border-border bg-card p-[18px] text-[14px]" data-testid="quiz-feedback" data-correct={told.correct ? 'true' : 'false'}>
            <b className={told.correct ? 'text-up-text' : 'text-down-text'}>{told.correct ? 'Right' : 'Not quite'}</b>
            {!told.correct && <p className="pt-1.5">The answer is {told.correctAnswer}.</p>}
            {told.mistake && <p className="pt-1.5" data-testid="quiz-mistake">{told.mistake}</p>}
            <p className="pt-1.5">{told.explanation}</p>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">{!told && <Button type="submit" disabled={!ready || busy} data-testid="quiz-submit">{busy ? 'Checking' : 'Check answer'}</Button>}{children}</div>
    </form>
  );
}

function Result({ lessonId, title, summary: s, busy, onAgain, error }: { lessonId: string; title: string; summary: FinishResponse; busy: boolean; onAgain: () => void; error: React.ReactNode }) {
  const passed = s.scorePct >= 70;
  const next = s.recommendations.find((r) => r.lessonId !== lessonId && !r.locked);
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus(); }, []);
  return (
    <div className="px-5 pb-10 pt-5 max-[760px]:px-4 max-[760px]:pb-24" data-testid="quiz-summary">
      <UiLink href={`/learning/lessons/${lessonId}`} className="inline-block py-1 text-[12px] text-accent hover:underline">Back to lesson</UiLink>
      <h1 ref={head} tabIndex={-1} className="py-2 text-[20px] font-bold outline-none">{title}</h1>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-x-8 gap-y-5">
        <Section title="Your result">
          <p className="text-[26px] font-bold" data-testid="quiz-score">{s.correct} of {s.total} <span className="text-[14px] font-normal text-muted">{s.scorePct}%</span></p>
          <p className="text-[14px]">{passed ? <Tag tone="accent">Passed</Tag> : '70% passes the lesson.'}{next && <> <UiLink href={`/learning/lessons/${next.lessonId}`} className="text-accent hover:underline">{next.title}</UiLink> is next.</>}</p>
          {s.answered < s.total && <p className="pt-1 text-[12px] text-muted">{s.total - s.answered} left open. An open question counts as not right.</p>}
          {error}
          <p className="flex flex-wrap gap-2 pt-4"><Button onClick={onAgain} disabled={busy} data-testid="quiz-again">{busy ? 'Preparing' : 'New quiz, new questions'}</Button><UiLink href="/learning/progress" className={buttonClasses({ variant: 'outline' })}>Your progress</UiLink></p>
        </Section>
        <Section title="By skill">
          <DataTable caption="Result by skill" rows={s.objectives} rowKey={(o) => o.id} columns={[
            { key: 's', label: 'Skill', align: 'left', cell: (o) => <span className="whitespace-normal">{o.text}</span> },
            { key: 'n', label: 'Right', cell: (o) => (o.answered ? `${o.correct} of ${o.answered}` : '–') },
            { key: 'r', label: 'Result', cell: (o) => (!o.answered ? 'Not answered' : o.correct === o.answered ? 'Strong' : 'Practise again') },
          ]} />
        </Section>
      </div>
    </div>
  );
}
