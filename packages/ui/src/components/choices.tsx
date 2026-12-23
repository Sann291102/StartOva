'use client';

import { type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { UiLink } from './text';

/*
 * Choosing one of a few: Tabs (parts of a page, each with its own address),
 * SegmentedControl (view, time, side) and DayPicker (days with counts).
 */

export interface TabsProps {
  label: string;
  items: ReadonlyArray<{ href: string; label: ReactNode }>;
  /** The address of the open tab. */
  current: string;
  className?: string;
}

/** A line of tabs. Each is a link, so Back, reload and "open in new tab" work. */
export function Tabs({ label, items, current, className }: TabsProps) {
  return (
    <nav aria-label={label} className={cn('flex gap-5 overflow-x-auto border-b border-border2', className)}>
      {items.map((t) => (
        <UiLink key={t.href} href={t.href} current={t.href === current} className={cn('-mb-px whitespace-nowrap border-b-2 py-[9px] text-[14px]', t.href === current ? 'border-accent font-semibold text-text' : 'border-transparent text-muted hover:text-text')}>
          {t.label}
        </UiLink>
      ))}
    </nav>
  );
}

/** Left and right (and Home, End) move the focus and the choice inside a group. */
export function moveInGroup(e: KeyboardEvent<HTMLElement>, selector = 'button:not([disabled])') {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step && e.key !== 'Home' && e.key !== 'End') return;
  const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(selector));
  const at = all.indexOf(e.target as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (at + step! + all.length) % all.length;
  all[next]?.focus();
}

export interface SegmentedControlProps<T extends string> {
  label: string;
  options: ReadonlyArray<{ value: T; label: ReactNode; disabled?: boolean }>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

/** A few choices in one frame, one of them on. */
export function SegmentedControl<T extends string>({ label, options, value, onChange, className }: SegmentedControlProps<T>) {
  return (
    <div role="group" aria-label={label} onKeyDown={moveInGroup} className={cn('inline-flex max-w-full overflow-x-auto rounded-control border border-border2', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            'whitespace-nowrap border-r border-border2 px-3 py-1.5 text-[13px] last:border-r-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-55',
            'max-[760px]:min-h-[44px]',
            o.value === value ? 'bg-accent-bg font-semibold text-accent' : 'text-text hover:bg-hover',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export interface DayPickerProps {
  label: string;
  /** `date` is `YYYY-MM-DD`; `closed` says why the exchange is shut that day. */
  days: ReadonlyArray<{ date: string; count?: number; closed?: string }>;
  value: string;
  onChange: (date: string) => void;
  className?: string;
}

const day = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });

/** Day cards with the number of entries. Arrow keys move between days. */
export function DayPicker({ label, days, value, onChange, className }: DayPickerProps) {
  return (
    <div role="group" aria-label={label} onKeyDown={moveInGroup} className={cn('grid auto-cols-[minmax(92px,1fr)] grid-flow-col gap-2 overflow-x-auto', className)}>
      {days.map((d) => (
        <button
          key={d.date}
          type="button"
          aria-pressed={d.date === value}
          onClick={() => onChange(d.date)}
          className={cn(
            'flex min-h-[64px] flex-col gap-0.5 rounded-control border px-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
            d.date === value ? 'border-accent bg-accent-bg text-accent' : 'border-border2 text-text hover:bg-hover',
          )}
        >
          <span className="text-[12px]">{day(d.date, { weekday: 'long' })}</span>
          <span className="text-[14px] font-semibold">{day(d.date, { day: 'numeric', month: 'short' })}</span>
          <span className="text-[12px] text-muted">{d.closed ?? (d.count == null ? '' : d.count === 1 ? '1 entry' : `${d.count} entries`)}</span>
        </button>
      ))}
    </div>
  );
}
