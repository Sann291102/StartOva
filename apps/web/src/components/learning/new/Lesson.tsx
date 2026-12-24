'use client';

import { useEffect, useMemo, useRef } from 'react';
import { Button, LineIcon, Section, Skeleton, UiLink, Unavailable, buttonClasses, cn } from '@startova/ui';
import { IllustrationChart } from '@/components/learning-v2/IllustrationChart';
import { useAddress } from '@/lib/hooks/useAddress';
import { isLockedError, isNotFoundError, useCompleteLessonV2, useLessonExamples, useLessonV2, usePaths } from '@/lib/learning-v2/api';
import { allLessons } from '@/lib/learning-v2/home';
import { exampleProvenance } from '@/lib/learning-v2/history-format';
import type { LessonResponse, LessonSection } from '@/lib/learning-v2/types';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { FlashCards, NeedsPlan, useReading } from './Parts';

const page = 'px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-40';

/** `/learning/lessons/[lessonId]` (boards "Lesson" and "Phone-Lesson"): one part at a time, and the part stands in the address. */
export function Lesson({ lessonId }: { lessonId: string }) {
  const q = useLessonV2(lessonId);
  if (q.data) return <Reader key={lessonId} data={q.data} />;
  if (isLockedError(q.error)) return <div className={page}><NeedsPlan testId="lesson-locked" title="This lesson needs a plan" text="The beginner lessons are open to everybody. The others, their quizzes and what they add to your progress come with Learning Pro or StartOva Intelligence." back={{ href: '/learning', label: 'Back to the open lessons' }} /></div>;
  if (isNotFoundError(q.error)) return <div className={cn(page, 'pt-5')}><h1 className="pb-2 text-[20px] font-bold">There is no such lesson</h1><UiLink href="/learning" className="text-accent hover:underline">All lessons</UiLink></div>;
  return <div className={cn(page, 'pt-5')}>{q.isError ? <Unavailable reason="This lesson cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : <Skeleton className="h-[520px] w-full max-w-[72ch]" />}</div>;
}

function Reader({ data }: { data: LessonResponse }) {
  const { lesson, status, illustrationNote } = data;
  const [params, set] = useAddress();
  const { keep } = useReading();
  const complete = useCompleteLessonV2();
  const ask = useWorkspaceStore((s) => s.askAssistant);
  const paths = usePaths().data;
  const parts: LessonSection[] = useMemo(() => [...lesson.sections, ...(lesson.commonMistakes.length ? [{ heading: 'Common mistakes', paragraphs: [], points: lesson.commonMistakes, chart: null }] : [])], [lesson]);
  const asked = Number(params.get('part'));
  const at = Number.isInteger(asked) && asked >= 1 && asked <= parts.length ? asked - 1 : 0;
  const part = parts[at]!;
  const last = at === parts.length - 1;
  const read = !!status?.read || complete.isSuccess;
  useEffect(() => keep(lesson.id, at, parts.length), [keep, lesson.id, at, parts.length]);

  const heading = useRef<HTMLHeadingElement>(null);
  const go = (n: number) => {
    set({ part: n ? String(n + 1) : null }, true);
    requestAnimationFrame(() => { heading.current?.focus({ preventScroll: true }); document.querySelector('main')?.scrollTo({ top: 0 }); });
  };
  // What builds on this lesson and is not passed yet.
  const after = paths ? allLessons(paths).filter((l) => l.prerequisites.some((p) => p.id === lesson.id) && !l.status?.passed).slice(0, 3) : [];
  const steps = (
    <>
      <Button variant="outline" disabled={at === 0} onClick={() => go(at - 1)} className="max-[760px]:min-w-[116px]">Back</Button>
      {!last ? <Button onClick={() => go(at + 1)} className="max-[760px]:flex-1">Next part</Button> : <Button data-testid="lesson-mark-read" disabled={read || complete.isPending} onClick={() => complete.mutate(lesson.id)} className="max-[760px]:flex-1">{read ? 'Marked as read' : complete.isPending ? 'Saving' : 'Mark as read'}</Button>}
    </>
  );
  const quiz = <UiLink href={`/learning/lessons/${lesson.id}/quiz`} className={buttonClasses({ variant: last && read ? 'primary' : 'outline' })}>{status && status.attempts > 0 ? 'Take a new quiz' : 'Take the quiz'}</UiLink>;

  return (
    <div className={page}>
      <div className="pb-1.5 pt-3.5 max-[760px]:hidden"><UiLink href="/learning" className="inline-block py-1 text-[12px] text-accent hover:underline">Learning</UiLink></div>
      <div className="flex flex-wrap gap-x-8">
        <div className="min-w-0 max-w-full flex-[999_1_560px]">
          <article className="flex max-w-[72ch] flex-col gap-3.5 text-[16px] leading-[1.6]">
            <header>
              <div className="flex items-center gap-1 max-[760px]:py-2">
                <UiLink href="/learning" className="-ml-3 grid h-11 w-11 shrink-0 place-items-center min-[761px]:hidden"><LineIcon name="left" size={20} /><span className="sr-only">Learning</span></UiLink>
                <h1 className="text-[28px] font-bold leading-9 max-[760px]:text-[18px] max-[760px]:leading-6" data-testid="lesson-title">{lesson.title}</h1>
              </div>
              <div role="img" aria-label={`Part ${at + 1} of ${parts.length}`} className="flex gap-1 pb-3 min-[761px]:hidden">{parts.map((p, i) => <span key={p.heading} className={cn('h-[5px] flex-1 rounded-full', i <= at ? 'bg-accent' : 'bg-border2')} />)}</div>
              <p className="pt-3.5 text-[14px] text-muted max-[760px]:pt-0">{lesson.minutes} minutes. {lesson.prerequisites.length === 0 ? 'No lessons needed before this one.' : <>Builds on {lesson.prerequisites.map((p, i) => <span key={p.id}>{i > 0 && ', '}<UiLink href={`/learning/lessons/${p.id}`} className="text-accent hover:underline">{p.title}</UiLink></span>)}.</>}</p>
            </header>
            {at === 0 && <div data-testid="lesson-objectives"><p>{lesson.summary}</p><p className="pt-2 text-[14px] font-semibold">After this lesson you can</p><ul className="list-disc pl-5 text-[14px]">{lesson.objectives.map((o) => <li key={o.id}>{o.text}</li>)}</ul></div>}
            <section data-testid="lesson-section" data-part={at + 1} className="flex flex-col gap-3.5">
              <h2 ref={heading} tabIndex={-1} className="text-[18px] font-semibold outline-none">{part.heading}</h2>
              {part.paragraphs.slice(0, 1).map((p) => <p key={p}>{p}</p>)}
              {part.chart && <IllustrationChart chart={part.chart} note={illustrationNote} />}
              {part.paragraphs.slice(1).map((p) => <p key={p}>{p}</p>)}
              {part.points && part.points.length > 0 && <ul className="list-disc pl-5">{part.points.map((p) => <li key={p} className="py-0.5">{p}</li>)}</ul>}
            </section>
            <div className="flex flex-wrap items-center gap-2 pt-1.5 max-[760px]:fixed max-[760px]:inset-x-0 max-[760px]:bottom-[60px] max-[760px]:z-30 max-[760px]:border-t max-[760px]:border-border max-[760px]:bg-bg max-[760px]:px-4 max-[760px]:py-2.5">{steps}<span className="max-[760px]:hidden">{quiz}</span></div>
            {complete.isError && <p role="alert" className="text-[13px] text-down-text">It could not be saved. Try again.</p>}
            <div className="min-[761px]:hidden">{quiz}</div>
            {status && status.bestScorePct !== null && <p className="text-[13px] text-muted">Best quiz {status.bestScorePct}%{status.passed ? ', passed.' : '. 70% passes the lesson.'}</p>}
            <History lessonId={lesson.id} />
          </article>
        </div>
        <aside className="min-w-0 max-w-full flex-[1_1_330px] pt-4">
          <div className="flex flex-col gap-5">
            <Section title="Parts of this lesson" divider={false}>
              <ol className="list-decimal pl-5 text-[14px]">{parts.map((p, i) => <li key={p.heading}><button type="button" aria-current={i === at ? 'step' : undefined} onClick={() => go(i)} className={cn('min-h-[30px] text-left hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]', i === at && 'font-bold')}>{p.heading}</button></li>)}</ol>
            </Section>
            <Section title="Ask Tara"><p className="pb-2.5 text-[13px]">She explains what the lesson says, and can draw it on a chart.</p><Button variant="outline" className="w-full" onClick={() => ask(`Explain "${part.heading}" from the lesson "${lesson.title}".`)}>Ask about this part</Button></Section>
            {lesson.keyTerms.length > 0 && <Section title="Flash cards"><FlashCards cards={lesson.keyTerms.map((k) => ({ front: `What is “${k.term}”?`, back: k.meaning }))} /></Section>}
            {after.length > 0 && <Section title="After this">{after.map((l) => <UiLink key={l.id} href={`/learning/lessons/${l.id}`} className="block py-1 text-[13px] text-accent hover:underline">{l.title}</UiLink>)}</Section>}
          </div>
        </aside>
      </div>
    </div>
  );
}

/** The lesson's idea on past candles that were stored, each with its instrument, its days and how it was found. */
function History({ lessonId }: { lessonId: string }) {
  const q = useLessonExamples(lessonId, true);
  if (q.isPending) return null;
  if (!q.data) return <div data-testid="lesson-history-error"><Unavailable reason="The examples from market history cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /></div>;
  if (q.data.unavailable?.reason === 'not_applicable') return null;
  return (
    <section data-testid="lesson-history" className="flex flex-col gap-3.5 border-t border-border pt-4">
      <h2 className="text-[18px] font-semibold">From real market history</h2>
      <p className="text-[14px] text-muted">{q.data.note}</p>
      {q.data.unavailable && <p data-testid="lesson-history-unavailable" className="text-[14px]">{q.data.unavailable.message}</p>}
      {q.data.examples.map((e) => (
        <div key={`${e.symbol}${e.timeframe}${e.from}`} data-testid="history-example" data-symbol={e.symbol} data-timeframe={e.timeframe} className="flex flex-col gap-1.5">
          <h3 className="text-[14px] font-semibold">{e.title}</h3>
          <p className="text-[12px] text-muted" data-testid="history-provenance">{exampleProvenance(e)}</p>
          <IllustrationChart chart={e} variant="historical" testId="history-chart" />
          <details open={e.kind === 'candle-anatomy'} className="text-[13px]"><summary className="cursor-pointer font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">How this was found</summary><ul className="list-disc pl-5 text-muted" data-testid="history-working">{e.working.map((w) => <li key={w}>{w}</li>)}</ul></details>
        </div>
      ))}
    </section>
  );
}
