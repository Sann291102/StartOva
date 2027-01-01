'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Field, Section, Skeleton, Tag, TextInput, UiLink, Unavailable, buttonClasses, cn } from '@startova/ui';
import { FilterText } from '@/components/markets/FilterText';
import { ApiError } from '@/lib/api';
import { useAddress } from '@/lib/hooks/useAddress';
import { learningApi, lessonIdOf } from '@/lib/learning-platform/api';
import type { CourseCard, Lesson, TeacherAnswer } from '@/lib/learning-platform/types';
import { qk } from '@/lib/query/keys';
import { useCompleteLesson, useCourses, useRecordQuiz, useRefreshKnowledge } from '@/lib/query/useLearning';
import { usePaths } from '@/lib/learning-v2/api';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { FlashCards, LearningPage, NeedsPlan, Picture, Tile, grid } from './Parts';

const page = 'px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24';
const up = (t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
const back = (href: string, label: string) => <div className="pb-1.5 pt-3.5"><UiLink href={href} className="inline-block py-1 text-[12px] text-accent hover:underline">{label}</UiLink></div>;
/** The first lesson that is not done yet, in a course somebody has begun. */
const openLesson = (c: CourseCard, done: readonly string[]) => c.lessons.find((l) => !done.includes(l.id));
const lessonHref = (course: string, concept: string) => `/learning/${encodeURIComponent(course)}/${encodeURIComponent(concept)}`;

/** `/learning/library` (board "Learning-Library"): the courses of the first version, with the progress a person has there. */
export function Library() {
  const q = useCourses();
  const paths = usePaths();
  const [params, set] = useAddress();
  const query = params.get('q') ?? '';
  const data = q.data;
  if (!data) return <LearningPage at="/learning/library">{q.isError ? <Unavailable className="py-6" reason="The older courses cannot be loaded right now. Your progress there is kept." onRetry={() => void q.refetch()} busy={q.isFetching} /> : <Skeleton className="mt-5 h-[420px] w-full" />}</LearningPage>;
  const find = query.trim().toLowerCase();
  const has = (t: string) => t.toLowerCase().includes(find);
  const courses = data.courses.filter((c) => !find || has(c.name) || has(c.summary) || c.lessons.some((l) => has(l.title)));
  const lessons = find ? data.courses.filter((c) => !c.locked).flatMap((c) => c.lessons.filter((l) => has(l.title)).map((l) => ({ c, l }))).slice(0, 12) : [];
  const empty = data.courses.every((c) => c.lessonCount === 0);
  const v2 = paths.data?.tracks.flatMap((t) => t.lessons.map((l) => ({ ...l, track: t.title, locked: l.locked || t.locked }))) ?? [];
  const v2Shown = v2.filter((l) => !find || has(l.title) || has(l.summary) || has(l.track));
  const go = data.progress.continueLearning;
  const course = go && data.courses.find((c) => c.id === go.courseId);
  const lesson = course && !course.locked ? openLesson(course, data.progress.completedLessons ?? []) : undefined;
  return (
    <LearningPage at="/learning/library">
      <div className="max-w-[440px] pt-3.5"><FilterText aria-label="Search the library" placeholder="Search courses and lessons" value={query} onChange={(v) => set({ q: v || null })} /></div>
      {empty && v2.length === 0 && <p className="mt-4 max-w-[70ch] rounded-control bg-amber-bg px-3.5 py-2.5 text-[13px] text-amber" data-testid="library-empty">The older courses hold no lessons at the moment. What you finished there is kept. The <UiLink href="/learning" className="font-semibold underline">new lessons</UiLink> are all open to read.</p>}
      {empty && v2Shown.length > 0 && (
        <Section title="Lessons" divider={false} className="py-4" data-testid="library-v2">
          <p className="pb-3 text-[13px] text-muted">The older courses hold no lessons at the moment. These are the lessons that are here now.</p>
          <div className={grid}>{v2Shown.map((l) => <Tile key={l.id} small href={`/learning/lessons/${l.id}`} name={l.title} lesson={l.id} locked={l.locked} under={`${l.track}. ${l.minutes} minutes`} />)}</div>
        </Section>
      )}
      {!find && course && lesson && (
        <Section title="Continue" divider={false} className="py-4">
          <UiLink href={lessonHref(course.id, lesson.conceptId)} className="flex items-center gap-4 hover:underline"><span className="w-[130px] shrink-0"><Picture name={course.name} /></span><span><b className="text-[14px]">{course.name}</b><span className="block text-[12px] text-muted">Lesson {lesson.order} of {course.progress.total || course.lessonCount}, {lesson.title}. {course.free ? 'Free.' : ''}</span></span></UiLink>
        </Section>
      )}
      <Section title={find ? `${courses.length} ${courses.length === 1 ? 'course' : 'courses'}` : 'Explore by topic'} divider={false} className="py-4">
        {courses.length === 0 ? <p className="text-[14px] text-muted">No course has this word. Try a shorter one.</p> : (
          <div className={grid}>{courses.map((c) => <Tile key={c.id} small href={`/learning/${encodeURIComponent(c.id)}`} name={c.name} locked={c.locked} data-testid={`course-${c.id}`} under={`${up(c.tier)}. ${c.locked ? 'Needs Learning Pro or Intelligence' : `${c.free ? 'Free. ' : ''}${c.lessonCount === 0 ? 'No lessons yet' : `${c.progress.completed} of ${c.progress.total} lessons`}`}`} />)}</div>
        )}
      </Section>
      {lessons.length > 0 && <Section title="Lessons"><ul className="text-[14px]">{lessons.map(({ c, l }) => <li key={l.id} className="border-b border-border py-2"><UiLink href={lessonHref(c.id, l.conceptId)} className="hover:underline">{l.title}</UiLink><span className="text-[12px] text-muted"> {c.name}</span></li>)}</ul></Section>}
    </LearningPage>
  );
}

const locked = (name: string) => <div className={page}><NeedsPlan testId="course-locked" title={`${name} needs a plan`} text="It comes with Learning Pro or StartOva Intelligence. The free courses and the beginner lessons stay open to everybody." back={{ href: '/learning/library', label: 'Back to the library' }} /></div>;

/** `/learning/[courseId]` (board "Course"). */
export function Course({ courseId }: { courseId: string }) {
  const q = useCourses();
  const refresh = useRefreshKnowledge();
  if (!q.data) return <div className={cn(page, 'pt-5')}>{q.isError ? <Unavailable reason="This course cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : <Skeleton className="h-[420px] w-full" />}</div>;
  const course = q.data.courses.find((c) => c.id === courseId);
  if (!course) return <div className={page}>{back('/learning/library', 'Library')}<h1 className="text-[20px] font-bold">There is no such course</h1></div>;
  if (course.locked) return locked(course.name);
  const done = q.data.progress.completedLessons ?? [];
  const at = openLesson(course, done);
  const begun = course.progress.completed > 0;
  const others = q.data.courses.filter((c) => c.id !== course.id && !c.locked && c.lessonCount > 0 && c.progress.completed < c.progress.total).slice(0, 3);
  return (
    <div className={page} data-testid="course">
      {back('/learning/library', 'Library')}
      <div className="flex flex-wrap gap-x-8 gap-y-6">
        <div className="min-w-0 max-w-full flex-[999_1_560px]">
          <h1 className="text-[24px] font-bold leading-8">{course.name}</h1>
          <p className="py-1.5 text-[14px] text-muted">{course.lessonCount} {course.lessonCount === 1 ? 'lesson' : 'lessons'}. You have finished {course.progress.completed}.</p>
          {course.lessons.length === 0 ? <p className="pt-2 text-[14px]" data-testid="course-empty">This course holds no lessons at the moment. <UiLink href="/learning" className="text-accent hover:underline">Read the new lessons</UiLink></p> : (
            <ol className="border-t border-border">
              {course.lessons.map((l) => <li key={l.id} className="flex min-h-[44px] items-center gap-3.5 border-b border-border text-[14px]"><span className="w-5 text-right text-muted">{l.order}</span><UiLink href={lessonHref(course.id, l.conceptId)} className={cn('flex-1 py-2 hover:underline', l.id === at?.id && 'font-semibold')}>{l.title}</UiLink><span className={cn('text-[12px]', done.includes(l.id) ? 'text-up-text' : 'text-muted')}>{done.includes(l.id) ? 'Done' : begun && l.id === at?.id ? 'Continue' : ''}</span></li>)}
            </ol>
          )}
        </div>
        <aside className="flex min-w-0 max-w-full flex-[1_1_300px] flex-col gap-5">
          <Section title="What it is about" divider={false}><p className="text-[14px]">{course.summary}</p>{at && <UiLink href={lessonHref(course.id, at.conceptId)} className={buttonClasses({ className: 'mt-3' })}>{begun ? `Continue lesson ${at.order}` : 'Start the first lesson'}</UiLink>}</Section>
          {others.length > 0 && <Section title="What to do next">{others.map((c) => <UiLink key={c.id} href={`/learning/${encodeURIComponent(c.id)}`} className="block py-1 text-[13px] text-accent hover:underline">{c.name}</UiLink>)}</Section>}
          {q.data.isAdmin && <Section title="For the team"><p className="pb-2 text-[13px] text-muted">Reads the course texts again.</p><Button variant="outline" disabled={refresh.isPending} onClick={() => refresh.mutate()}>{refresh.isPending ? 'Reading' : 'Read the courses again'}</Button>{refresh.isError && <p role="alert" className="pt-2 text-[13px] text-down-text">It did not work.</p>}</Section>}
        </aside>
      </div>
    </div>
  );
}

/** `/learning/[courseId]/[conceptId]` (board "Course-Lesson"): the older lessons keep their text and their place; only the look changed. */
export function CourseLesson({ courseId, conceptId }: { courseId: string; conceptId: string }) {
  const id = lessonIdOf(courseId, conceptId);
  const q = useQuery({ queryKey: [...qk.learning.all, 'course-lesson', id], queryFn: () => learningApi.lesson(id), retry: (n, e) => n < 1 && !(e instanceof ApiError && e.status < 500) });
  const course = useCourses().data?.courses.find((c) => c.id === courseId);
  if (q.error instanceof ApiError && q.error.status === 403) return locked(course?.name ?? 'This course');
  const missing = q.data ? !q.data.found || !q.data.lesson : q.error instanceof ApiError && q.error.status === 404;
  if (missing) return <div className={page}>{back(`/learning/${encodeURIComponent(courseId)}`, course?.name ?? 'The course')}<h1 className="pb-2 text-[20px] font-bold">This lesson is not here</h1><p className="text-[14px]">Its text is missing at the moment. If you finished it, that is kept.</p></div>;
  if (!q.data?.lesson) return <div className={cn(page, 'pt-5')}>{q.isError ? <Unavailable reason="This lesson cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : <Skeleton className="h-[520px] w-full max-w-[72ch]" />}</div>;
  return <CourseReader key={id} id={id} lesson={q.data.lesson} course={course} courseId={courseId} conceptId={conceptId} />;
}

function CourseReader({ id, lesson: l, course, courseId, conceptId }: { id: string; lesson: Lesson; course: CourseCard | undefined; courseId: string; conceptId: string }) {
  const complete = useCompleteLesson();
  const ask = useWorkspaceStore((s) => s.askAssistant);
  const [tool, setTool] = useState<'cards' | 'quiz' | null>(null);
  const at = course?.lessons.findIndex((x) => x.conceptId === conceptId) ?? -1;
  const before = at > 0 ? course!.lessons[at - 1]! : null;
  const after = (at >= 0 ? course!.lessons[at + 1] : undefined) ?? l.nextLesson ?? null;
  const list = (title: string, items: string[]) => items.length > 0 && <section><h2 className="pb-1 text-[18px] font-semibold">{title}</h2><ul className="list-disc pl-5">{items.map((t) => <li key={t} className="py-0.5">{t}</li>)}</ul></section>;
  const nav = (x: { conceptId: string } | null, word: string) => (x ? <UiLink href={lessonHref(courseId, x.conceptId)} className={buttonClasses({ variant: 'outline' })}>{word}</UiLink> : null);
  return (
    <div className={page} data-testid="course-lesson">
      {back(`/learning/${encodeURIComponent(courseId)}`, course?.name ?? 'The course')}
      <div className="flex flex-wrap gap-x-8 gap-y-6">
        <div className="min-w-0 max-w-full flex-[999_1_560px]">
          <article className="flex max-w-[72ch] flex-col gap-4 text-[16px] leading-[1.6]">
            <h1 className="text-[28px] font-bold leading-9 max-[760px]:text-[22px] max-[760px]:leading-8">{l.title}</h1>
            <p>{l.introduction}</p>
            {list('After this lesson you can', l.learningObjectives)}
            <section><h2 className="pb-1 text-[18px] font-semibold">The idea</h2><p className="whitespace-pre-line">{l.aiExplanation}</p></section>
            {list('How to see it', l.visualConcepts)}
            {l.tradingExamples.length > 0 && <section><h2 className="pb-1 text-[18px] font-semibold">Examples</h2>{l.tradingExamples.map((e) => <div key={e.title} className="my-2 border-l-[3px] border-accent px-3.5 py-1"><b>{e.title}{e.date ? `, ${e.date}` : ''}.</b> {e.context} {e.outcome}</div>)}</section>}
            {list('From the market', l.realMarketExamples)}
            {list('Common mistakes', l.commonMistakes)}
            {list('Worth knowing', l.practicalTips)}
            <section><h2 className="pb-1 text-[18px] font-semibold">In short</h2><p>{l.summary}</p></section>
            {list('To remember', l.keyTakeaways)}
            {l.practice && <section><h2 className="pb-1 text-[18px] font-semibold">{l.practice.title}</h2><p>{l.practice.task}</p><ul className="list-disc pl-5">{l.practice.successCriteria.map((t) => <li key={t}>{t}</li>)}</ul><p className="flex flex-wrap gap-2 pt-2">{l.practice.suggestedSymbols.map((s) => <UiLink key={s} href={`/trade?symbol=${encodeURIComponent(s)}`} className={buttonClasses({ variant: 'outline' })}>Look at {s}</UiLink>)}</p><p className="pt-2 text-[12px] text-muted">{l.practice.disclaimer}</p></section>}
            <div className="flex flex-wrap gap-2 pt-1.5">{nav(before, 'Previous')}<Button disabled={complete.isPending || complete.isSuccess} onClick={() => complete.mutate(id)}>{complete.isSuccess ? 'Done' : complete.isPending ? 'Saving' : 'Mark as done'}</Button>{nav(after, 'Next')}</div>
            {complete.isError && <p role="alert" className="text-[13px] text-down-text">It could not be saved. Try again.</p>}
          </article>
        </div>
        <aside className="flex min-w-0 max-w-full flex-[1_1_330px] flex-col gap-5">
          <Section title="Lesson tools" divider={false}>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" aria-expanded={tool === 'cards'} onClick={() => setTool(tool === 'cards' ? null : 'cards')}>Flash cards</Button>
              <Button variant="outline" aria-expanded={tool === 'quiz'} onClick={() => setTool(tool === 'quiz' ? null : 'quiz')}>Quiz</Button>
              <Button variant="outline" onClick={() => ask(`Explain "${l.title}".`)}>Ask Tara</Button>
            </div>
          </Section>
          {tool === 'cards' && <Cards id={id} />}
          {tool === 'quiz' && <OldQuiz id={id} />}
          <Helper id={id} />
        </aside>
      </div>
    </div>
  );
}

function Cards({ id }: { id: string }) {
  const q = useQuery({ queryKey: [...qk.learning.all, 'cards', id], queryFn: () => learningApi.flashcards(id), retry: 1 });
  return <Section title="Flash cards">{q.data ? <FlashCards cards={q.data.deck?.cards ?? []} /> : q.isError ? <Unavailable reason="The cards cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : <Skeleton className="h-24 w-full" />}</Section>;
}

/** The quiz of the first version. It is marked in this browser, as it always was, and only the score is kept. */
function OldQuiz({ id }: { id: string }) {
  const q = useQuery({ queryKey: [...qk.learning.all, 'old-quiz', id], queryFn: () => learningApi.quiz(id), retry: 1 });
  const record = useRecordQuiz();
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [done, setDone] = useState(false);
  const list = q.data?.quiz?.questions ?? [];
  const right = list.filter((x) => picks[x.id] === x.answerIndex).length;
  return (
    <Section title="Quiz" data-testid="course-quiz">
      {q.isPending ? <Skeleton className="h-40 w-full" /> : q.isError ? <Unavailable reason="The quiz cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : list.length === 0 ? <p className="text-[13px] text-muted">There is no quiz for this lesson.</p> : (
        <form onSubmit={(e) => { e.preventDefault(); setDone(true); record.mutate({ lessonId: id, score: right, total: list.length }); }} className="flex flex-col gap-4 text-[14px]">
          {list.map((x, n) => (
            <fieldset key={x.id} disabled={done}><legend className="pb-1 font-semibold">{n + 1}. {x.prompt}</legend>
              {x.options.map((o, i) => <label key={o} className="flex min-h-[32px] items-center gap-2 max-[760px]:min-h-[44px]"><input type="radio" name={x.id} checked={picks[x.id] === i} onChange={() => setPicks({ ...picks, [x.id]: i })} className="h-4 w-4 accent-[var(--accent)]" />{o}{done && i === x.answerIndex && <Tag tone="accent">Right</Tag>}</label>)}
              {done && <p className="pt-1 text-[13px] text-muted">{x.explanation}</p>}
            </fieldset>
          ))}
          {done ? <p role="status"><b>{right} of {list.length}</b>{record.isError && ' The score could not be saved.'}</p> : <Button type="submit" className="self-start" disabled={Object.keys(picks).length < list.length}>Finish the quiz</Button>}
        </form>
      )}
    </Section>
  );
}

/** Finds the answer in the text of the course. It is no language model, so it is not called one. */
function Helper({ id }: { id: string }) {
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<TeacherAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true); setFailed(false);
    try { setAnswer(await learningApi.ask(id, text.trim())); } catch { setAnswer(null); setFailed(true); } finally { setBusy(false); }
  };
  return (
    <Section title="Lesson helper" data-testid="lesson-helper">
      <form onSubmit={(e) => { e.preventDefault(); void send(); }}><Field label="A question about this lesson" hint="It looks for the answer in the text of the courses.">{(c) => <span className="flex gap-2"><TextInput {...c} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} /><Button type="submit" variant="outline" disabled={busy || !text.trim()}>{busy ? 'Looking' : 'Ask'}</Button></span>}</Field></form>
      <div aria-live="polite" className="text-[14px]">{failed && <p className="pt-2 text-down-text">The helper cannot answer right now.</p>}{answer && <p className="whitespace-pre-line pt-2.5">{answer.answer}{answer.sources.length > 0 && <span className="block pt-1 text-[12px] text-muted">From {answer.sources.length} {answer.sources.length === 1 ? 'place' : 'places'} in the courses.</span>}</p>}</div>
    </Section>
  );
}
