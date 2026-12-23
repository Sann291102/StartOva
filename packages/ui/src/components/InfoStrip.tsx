import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface InfoStripProps extends HTMLAttributes<HTMLDivElement> {
  /** Accessible name for the strip, e.g. "Index overview". */
  label: string;
  children: ReactNode;
}

/**
 * InfoStrip: one full-width row of streaming readings (indices, commodities),
 * divided by hairlines instead of one card per number (audit 2026-12-22,
 * §9.2 "strips, not cards"). On a narrow screen it scrolls sideways rather
 * than wrapping into a grid of boxes.
 *
 * A `region` landmark with the given label, so a test or a screen reader can
 * find the whole strip by name.
 */
export function InfoStrip({ label, className, children, ...props }: InfoStripProps) {
  return (
    <div
      role="region"
      aria-label={label}
      className={cn('overflow-x-auto border-y border-border', className)}
      {...props}
    >
      <div className="flex min-w-max divide-x divide-border lg:min-w-0">{children}</div>
    </div>
  );
}

export interface StripItemProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

/** One reading in an InfoStrip. Takes an equal share of the width on a wide screen. */
export function StripItem({ className, children, ...props }: StripItemProps) {
  return (
    <div className={cn('min-w-[150px] flex-1 px-4 py-3 first:pl-0 lg:min-w-0', className)} {...props}>
      {children}
    </div>
  );
}
