import type { ReactNode } from 'react';
import { cn } from '@startova/ui';
import type { Candle4 } from '@/lib/intelligence/offer/sample';

/** Candles as two paths, the rising and the falling ones. */
export function candles(list: readonly Candle4[], x: (i: number) => number, y: (v: number) => number, width: number): { up: string; down: string } {
  let up = '';
  let down = '';
  list.forEach(([open, high, low, close], i) => {
    const top = y(Math.max(open, close));
    const d = `M${x(i).toFixed(1)} ${y(high).toFixed(1)}V${y(low).toFixed(1)}M${(x(i) - width / 2).toFixed(1)} ${top.toFixed(1)}h${width}v${Math.max(1, y(Math.min(open, close)) - top).toFixed(1)}h-${width}z`;
    if (close >= open) up += d; else down += d;
  });
  return { up, down };
}

export function Candles({ d }: { d: { up: string; down: string } }) {
  return (
    <>
      <path d={d.up} fill="var(--green)" stroke="var(--green)" vectorEffect="non-scaling-stroke" />
      <path d={d.down} fill="var(--red)" stroke="var(--red)" vectorEffect="non-scaling-stroke" />
    </>
  );
}

/** A picture that takes any width while the words on it keep their size. */
export function Plot({ w, h, label, className, children, words }: { w: number; h: number; label: string; className?: string; children: ReactNode; words?: ReactNode }) {
  return (
    <div className={cn('relative overflow-hidden border-b border-border2', className)}>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={label} className="absolute inset-0 h-full w-full">{children}</svg>
      {words}
    </div>
  );
}

/** A part of the page on the light ground of the stage, as wide as the page. */
export function Band({ id, title, lead, children }: { id: string; title: string; lead: string; children: ReactNode }) {
  return (
    <section id={id} aria-label={title} data-stage="light" className="stage scroll-mt-24 px-7 py-8 max-[760px]:px-4">
      <h2 className={BIG}>{title}</h2>
      <p className="max-w-[74ch] pb-4 pt-2 text-[16px]">{lead}</p>
      {children}
    </section>
  );
}
export const BIG = 'text-balance text-[28px] font-bold leading-[1.15] tracking-[-.01em] max-[760px]:text-[25px]';
export const PAD = 'px-7 max-[760px]:px-4';
