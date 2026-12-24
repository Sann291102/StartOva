'use client';

import { useState, type PointerEvent, type ReactNode } from 'react';
import { cn } from '@startova/ui';
import { shortDay } from '@/lib/account/words';

export interface Line { name: string; color: string; values: readonly number[] }

/** Which point lies under the pointer; arrow keys move it too, so the figures can be read without a mouse. */
function usePoint(count: number) {
  const [at, setAt] = useState<number | null>(null);
  const move = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width > 0) setAt(Math.min(count - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * count))));
  };
  return {
    at: at !== null && at < count ? at : null,
    handlers: {
      tabIndex: 0,
      onPointerMove: move,
      onPointerDown: move,
      onPointerLeave: () => setAt(null),
      onBlur: () => setAt(null),
      onKeyDown: (e: React.KeyboardEvent) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (!step) return;
        e.preventDefault();
        setAt((a) => Math.min(count - 1, Math.max(0, (a ?? (step > 0 ? -1 : count)) + step)));
      },
    },
  };
}

const frame = 'relative outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
const years = (days: readonly string[]) => days[0]!.slice(0, 4) !== days[days.length - 1]!.slice(0, 4);

function Ends({ days, middle }: { days: readonly string[]; middle: ReactNode }) {
  const year = years(days);
  return <figcaption className="flex min-h-[24px] justify-between gap-3 pt-1.5 text-[12px] text-muted"><span>{shortDay(days[0]!, year)}</span><span aria-live="polite" className="text-center tabular-nums">{middle}</span><span>{shortDay(days[days.length - 1]!, year)}</span></figcaption>;
}

/** Lines over days, as wide as the page. The figures of one day stand under it. */
export function Lines({ days, lines, label, say, height = 200, zero }: { days: readonly string[]; lines: readonly Line[]; label: string; say: (n: number) => string; height?: number; /** Draw where nothing changed. */ zero?: boolean }) {
  const { at, handlers } = usePoint(days.length);
  const all = lines.flatMap((l) => l.values);
  const [low, high] = [Math.min(...all, ...(zero ? [0] : [])), Math.max(...all, ...(zero ? [0] : []))];
  const room = (high - low) * 0.06 || 1;
  const x = (i: number) => (days.length < 2 ? 0 : (i / (days.length - 1)) * 1000);
  const y = (v: number) => height - ((v - low + room) / (high - low + 2 * room)) * height;
  const read = (i: number) => lines.map((l) => `${lines.length > 1 ? `${l.name} ` : ''}${say(l.values[i]!)}`).join(', ');
  return (
    <figure>
      <div role="group" aria-label={`${label}. Left and right arrow keys read the days.`} className={frame} {...handlers}>
        <svg viewBox={`0 0 1000 ${height}`} preserveAspectRatio="none" role="img" aria-label={`From ${shortDay(days[0]!)}: ${read(0)}. To ${shortDay(days[days.length - 1]!)}: ${read(days.length - 1)}`} className="block w-full border-b border-border2" style={{ height }}>
          {zero && <line x1={0} x2={1000} y1={y(0)} y2={y(0)} className="stroke-border2" vectorEffect="non-scaling-stroke" strokeDasharray="4 4" />}
          {lines.map((l) => <polyline key={l.name} points={l.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
          {at !== null && <line x1={x(at)} x2={x(at)} y1={0} y2={height} className="stroke-muted" vectorEffect="non-scaling-stroke" />}
        </svg>
      </div>
      <Ends days={days} middle={at !== null ? <b className="font-semibold text-text">{shortDay(days[at]!, years(days))}: {read(at)}</b> : `${say(low)} to ${say(high)}`} />
    </figure>
  );
}

/** One bar for each day, up or down from the middle line. */
export function Bars({ days, values, label, say, height = 130 }: { days: readonly string[]; values: readonly number[]; label: string; say: (n: number) => string; height?: number }) {
  const { at, handlers } = usePoint(days.length);
  const [low, high] = [Math.min(0, ...values), Math.max(0, ...values)];
  const span = high - low || 1;
  const y = (v: number) => ((high - v) / span) * height;
  const slot = 1000 / days.length;
  const best = values.indexOf(high);
  return (
    <figure>
      <div role="group" aria-label={`${label}. Left and right arrow keys read the days.`} className={frame} {...handlers}>
        <svg viewBox={`0 0 1000 ${height}`} preserveAspectRatio="none" role="img" aria-label={`${days.length} days, best ${say(best < 0 ? 0 : high)}, worst ${say(low)}`} className="block w-full" style={{ height }}>
          {values.map((v, i) => v !== 0 && <rect key={days[i]} x={i * slot + slot * 0.15} width={slot * 0.7} y={y(Math.max(0, v))} height={Math.max(1, Math.abs(y(v) - y(0)))} className={cn(v > 0 ? 'fill-up' : 'fill-down', at !== null && at !== i && 'opacity-50')} />)}
          <line x1={0} x2={1000} y1={y(0)} y2={y(0)} className="stroke-border2" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      <Ends days={days} middle={at !== null ? <b className="font-semibold text-text">{shortDay(days[at]!, years(days))}: {say(values[at]!)}</b> : `${say(low)} to ${say(high)}`} />
    </figure>
  );
}
