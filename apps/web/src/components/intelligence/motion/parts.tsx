'use client';

import type { ReactNode } from 'react';
import { Change, cn } from '@startova/ui';
import type { MotionOk } from '@/lib/intelligence/motion/model';

/** What every picture of "In motion" is given. */
export interface PictureProps {
  data: MotionOk;
  /** Live price of a stock of this session; undefined when the feed has none. */
  priceOf: (symbol: string) => number | undefined;
  /** Prices are arriving now. Without that nothing on a picture moves by itself. */
  live: boolean;
  phone: boolean;
  /** The words of the stage are dark or light; a canvas reads its colours again when this changes. */
  dark: boolean;
  onOpen: (symbol: string) => void;
}

/** A colour and its words, for what a picture cannot label in place. */
export function Key({ colour, hollow, children }: { colour: string; hollow?: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 text-[13px]">
      <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-[3px]" style={hollow ? { border: `2px solid ${colour}`, borderRadius: 9 } : { background: colour }} />
      {children}
    </span>
  );
}

export function Part({ title, side, children, className }: { title: ReactNode; side?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('min-w-0', className)}>
      <div className="flex items-baseline justify-between gap-4 border-b border-border2 pb-1.5"><h3 className="text-[14px] font-semibold">{title}</h3>{side && <span className="text-[13px] text-muted">{side}</span>}</div>
      <div className="pt-2.5 text-[13px]">{children}</div>
    </section>
  );
}

export const Words = ({ children }: { children: ReactNode }) => <p className="max-w-[96ch] text-[13px] text-muted">{children}</p>;

/** A name that opens the record of the stock. */
export function Symbol({ symbol, name, onOpen, className }: { symbol: string; name?: string; onOpen: (s: string) => void; className?: string }) {
  return <button type="button" title={name} onClick={() => onOpen(symbol)} className={cn('text-left font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]', className)}>{symbol}</button>;
}

export const Move = ({ value }: { value: number }) => <Change value={value} />;
export const STREAM_UP = 'var(--green)';
export const STREAM_DOWN = 'var(--red)';
