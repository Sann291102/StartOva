'use client';

import { useCatalog } from '@/lib/query/useBilling';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { LineIcon, PageHeader, Tabs, UiLink, buttonClasses, cn } from '@startova/ui';
import { pictureOf, readReading, weekOf, withPart, type Reading } from '@/lib/learning-v2/home';
import { useSessionStore } from '@/lib/store/sessionStore';
import { LESSON_ART } from './LessonArt';

const TABS = [{ href: '/learning', label: 'Learning' }, { href: '/learning/library', label: 'Library' }, { href: '/learning/strategies', label: 'Strategies' }, { href: '/learning/progress', label: 'Progress' }];

/** The head of the four Learning pages. */
export function LearningPage({ at, children }: { at: string; children: ReactNode }) {
  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24">
      <PageHeader title="Learning" context="Learn. Practise. Grow." />
      <Tabs label="Sections" items={TABS} current={at} />
      {children}
    </div>
  );
}

/** One lesson, course or strategy as a picture with its name. The picture is a drawing and says nothing about a market. */
export function Tile({ href, name, lesson, under, locked, small, picture, ...rest }: { href: string; name: string; lesson?: string; under: ReactNode; locked?: boolean; small?: boolean; picture?: ReactNode; 'data-testid'?: string }) {
  return (
    <UiLinkBox href={href} data-locked={locked ? 'true' : 'false'} {...rest}>
      {picture ?? <Picture name={name} lesson={lesson} tall={!small} />}
      <b className="flex items-start gap-1.5 text-[14px] font-semibold group-hover:underline">{name}{locked && <LineIcon name="lock" size={14} className="mt-[3px] shrink-0 text-muted" />}</b>
      <span className="text-[12px] text-muted">{under}</span>
    </UiLinkBox>
  );
}

function UiLinkBox({ href, children, ...rest }: { href: string; children: ReactNode }) {
  return <div className="group relative flex flex-col gap-[7px] pb-2.5" {...rest}>{children}<UiLink href={href} className="absolute inset-0 rounded-control"><span className="sr-only">Open</span></UiLink></div>;
}

/** The drawing of a lesson that has one; candles made from the name for everything else. */
export function Picture({ name, lesson, tall }: { name: string; lesson?: string; tall?: boolean }) {
  const look = cn('w-full rounded-control bg-hover', tall && 'max-h-[166px]');
  const Art = lesson ? LESSON_ART[lesson] : undefined;
  if (Art) return <svg viewBox="0 0 220 84" aria-hidden="true" className={look}><Art /></svg>;
  const bars = pictureOf(name);
  const high = Math.max(...bars.map((b) => b.h));
  const low = Math.min(...bars.map((b) => b.l));
  const y = (v: number) => 14 + ((high - v) / (high - low)) * 56;
  return (
    <svg viewBox="0 0 220 84" aria-hidden="true" className={look}>
      {bars.map((b, i) => {
        const x = 16 + i * 17;
        const colour = b.c >= b.o ? 'var(--green)' : 'var(--red)';
        return <g key={i} stroke={colour} fill={colour}><path d={`M${x} ${y(b.h).toFixed(1)}V${y(b.l).toFixed(1)}`} /><rect x={x - 5} y={y(Math.max(b.o, b.c)).toFixed(1)} width="10" height={Math.max(2, Math.abs(y(b.o) - y(b.c))).toFixed(1)} stroke="none" /></g>;
      })}
    </svg>
  );
}

export const grid = 'grid grid-cols-[repeat(auto-fill,minmax(min(230px,100%),1fr))] gap-[18px]';

/** Days with a finished lesson or an answered quiz. */
export function Week({ days }: { days: readonly string[] }) {
  // The day is the reader's; it is drawn after the page has come alive, so that it is the same on both sides.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => setNow(Date.now()), []);
  if (now === null) return <div className="h-[54px]" />;
  return (
    <ol className="flex flex-wrap gap-2" data-testid="learning-week">
      {weekOf(days, now).map((d) => (
        <li key={d.name} data-state={d.state} className={cn('w-[62px] rounded-control border py-2 text-center text-[13px]', d.state === 'done' ? 'border-accent' : 'border-border2')}>
          {d.name}<b className="block">{d.state === 'done' ? 'Done' : d.state === 'next' ? 'Next' : <><span aria-hidden="true">–</span><span className="sr-only">Nothing</span></>}</b>
        </li>
      ))}
    </ol>
  );
}

const KEY = 'startova.reading';
/** Where this person stopped in each lesson, in this browser. */
export function useReading() {
  const person = useSessionStore((s) => s.user?.id ?? null);
  const [reading, setReading] = useState<Reading | null>(null);
  useEffect(() => {
    if (!person) return;
    let raw: string | null = null;
    try { raw = localStorage.getItem(KEY); } catch { /* nothing is kept then */ }
    setReading(readReading(raw, person));
  }, [person]);
  const keep = useCallback((lesson: string, at: number, of: number) => {
    if (!person) return;
    try { localStorage.setItem(KEY, JSON.stringify(withPart(readReading(localStorage.getItem(KEY), person), lesson, at, of))); } catch { /* nothing is kept then */ }
  }, [person]);
  return { reading, keep };
}

/** What a person without the plan sees. The server decided it; this names the two ways in. */
export function NeedsPlan({ title, text, back, testId }: { title: string; text: ReactNode; back: { href: string; label: string }; testId: string }) {
  // Learning alone is not sold once the three plans are, and each of them includes it.
  const alone = !useCatalog().data?.intelligencePlans?.length;
  return (
    <div className="max-w-[560px] py-6" data-testid={testId}>
      <h1 className="flex items-center gap-2 text-[20px] font-bold"><LineIcon name="lock" size={20} />{title}</h1>
      <p className="py-3 text-[14px]">{text}</p>
      <p className="flex flex-wrap gap-2">
        <UiLink href="/intelligence/plans" className={buttonClasses()}>See StartOva Intelligence</UiLink>
        {alone && <UiLink href="/checkout?item=learning_monthly" className={buttonClasses({ variant: 'outline' })}>See Learning Pro</UiLink>}
        <UiLink href={back.href} className={buttonClasses({ variant: 'ghost' })}>{back.label}</UiLink>
      </p>
    </div>
  );
}

/** Cards that turn over, one at a time. */
export function FlashCards({ cards }: { cards: ReadonlyArray<{ front: string; back: string }> }) {
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(false);
  const card = cards[Math.min(at, cards.length - 1)];
  if (!card) return <p className="text-[13px] text-muted">There are no cards for this lesson.</p>;
  const go = (n: number) => { setAt((at + n + cards.length) % cards.length); setOpen(false); };
  return (
    <div data-testid="flash-cards">
      <div className="rounded-card border border-border bg-card p-[18px] text-center text-[14px]" aria-live="polite">
        <p>{card.front}</p>
        {open && <p className="pt-2 text-muted" data-testid="flash-answer">{card.back}</p>}
        <button type="button" onClick={() => setOpen(!open)} className="mt-1 min-h-[34px] px-2 text-[12px] text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">{open ? 'Hide answer' : 'Show answer'}</button>
      </div>
      <p className="flex items-center gap-1 pt-1.5 text-[12px] text-muted">Card {Math.min(at, cards.length - 1) + 1} of {cards.length}
        {cards.length > 1 && <span className="ml-auto flex">{([['Card before', -1, 'left'], ['Next card', 1, 'right']] as const).map(([label, n, icon]) => <button key={label} type="button" aria-label={label} onClick={() => go(n)} className="grid h-8 w-8 place-items-center rounded-control text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:h-11 max-[760px]:w-11"><LineIcon name={icon} /></button>)}</span>}
      </p>
    </div>
  );
}
