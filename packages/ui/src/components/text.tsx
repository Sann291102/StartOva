'use client';

import { createContext, useContext, type ComponentType, type HTMLAttributes, type ReactNode, type SVGProps } from 'react';
import { cn } from '../lib/cn';
import { buttonClasses } from './Button';

/*
 * Page and text parts (board "States" and the head of every board): PageHeader,
 * KeyValue, Tag, Change, FreshnessStamp, EvidenceChip, Unavailable, Locked.
 */

export type LinkLike = ComponentType<{ href: string; className?: string; children?: ReactNode; 'aria-current'?: 'page' }>;
const LinkContext = createContext<LinkLike | null>(null);

/** The app passes its own link (next/link) once; without it a plain anchor is used. */
export const LinkProvider = LinkContext.Provider;

export function UiLink({ href, className, children, current }: { href: string; className?: string; children: ReactNode; current?: boolean }) {
  const Link = useContext(LinkContext) ?? 'a';
  return (
    <Link href={href} aria-current={current ? 'page' : undefined} className={cn('focus-visible:rounded-tag focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent', className)}>
      {children}
    </Link>
  );
}

const ICONS = { close: 'M6 6l12 12M18 6L6 18', lock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7' };
/** The line icons the shared parts draw themselves. */
export function LineIcon({ name, size = 16, ...props }: { name: keyof typeof ICONS; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d={ICONS[name]} />
    </svg>
  );
}

export interface PageHeaderProps {
  title: ReactNode;
  /** One quiet line beside the title. */
  context?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** The head of a page: title, one line, actions. One per page, and it holds the only `h1`. */
export function PageHeader({ title, context, actions, className }: PageHeaderProps) {
  return (
    <header className={cn('flex flex-wrap items-center gap-x-3.5 gap-y-2 pb-3.5 pt-[18px]', className)}>
      <h1 className="text-[20px] font-bold leading-7 text-text">{title}</h1>
      {context != null && <p className="text-[13px] text-muted">{context}</p>}
      {actions != null && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export interface KeyValueProps {
  items: ReadonlyArray<{ label: ReactNode; value: ReactNode }>;
  /** Fit as many columns of this width as there is room for. Omit for one column. */
  columnWidth?: number;
  className?: string;
}

/** Label and value rows. A value the server does not have is written out by the caller, never left as 0. */
export function KeyValue({ items, columnWidth, className }: KeyValueProps) {
  return (
    <dl className={cn('grid gap-x-7', className)} style={{ gridTemplateColumns: columnWidth ? `repeat(auto-fit, minmax(min(${columnWidth}px, 100%), 1fr))` : '1fr' }}>
      {items.map((item, i) => (
        <div key={i} className="flex min-h-[32px] items-center justify-between gap-3 border-b border-border text-[13px]">
          <dt className="text-muted">{item.label}</dt>
          <dd className="text-right font-semibold tabular-nums text-text">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export type TagTone = 'plain' | 'amber' | 'accent';
const TAG: Record<TagTone, string> = {
  plain: 'border-border2 text-muted',
  amber: 'border-transparent bg-amber-bg text-amber',
  accent: 'border-transparent bg-accent-bg text-accent',
};

/** A small word in a frame: Paper, You, Agent. Never a direction, so never green or red. */
export function Tag({ tone = 'plain', className, ...props }: HTMLAttributes<HTMLSpanElement> & { tone?: TagTone }) {
  return <span className={cn('inline-block whitespace-nowrap rounded-tag border px-[7px] py-px text-[12px]', TAG[tone], className)} {...props} />;
}

/** A move in percent: arrow, sign and colour, so colour is never the only sign. Null reads as "no price". */
/** `quiet` writes the change without its colour: a price that is not of now. */
export function Change({ value, digits = 2, missing = '–', quiet = false, className }: { value: number | null | undefined; digits?: number; missing?: string; quiet?: boolean; className?: string }) {
  if (value == null || !Number.isFinite(value)) return <span className={cn('text-muted', className)} title="No price">{missing}</span>;
  const n = Math.abs(value).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return (
    <span className={cn('whitespace-nowrap tabular-nums', quiet ? 'text-muted' : value > 0 ? 'text-up-text' : value < 0 ? 'text-down-text' : 'text-muted', className)}>
      {value > 0 ? '▲ +' : value < 0 ? '▼ −' : ''}{n}%
    </span>
  );
}

export type FreshnessState = 'live' | 'closed' | 'delayed' | 'late' | 'none';

/** "Live", "15:30, closed", "14:32, not live". `at` is the server's time of the figure, never the browser's clock. */
export function FreshnessStamp({ state, at, delayMinutes, className }: { state: FreshnessState; at?: Date | null; delayMinutes?: number; className?: string }) {
  const time = at ? at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : null;
  const words: Record<FreshnessState, string> = {
    live: 'Live',
    closed: time ? `${time}, closed` : 'Market closed',
    delayed: delayMinutes ? `Delayed by ${delayMinutes} min` : 'Delayed',
    late: time ? `${time}, not live` : 'Not live',
    none: 'No live price',
  };
  const text = <time dateTime={at?.toISOString()}>{words[state]}</time>;
  return state === 'late' || state === 'none' ? <Tag tone="amber" className={className}>{text}</Tag> : <span className={cn('text-[12px] text-muted', className)}>{text}</span>;
}

export type EvidenceChipKind = 'verified' | 'calculated' | 'historical' | 'ai' | 'unavailable';
const EVIDENCE: Record<EvidenceChipKind, [string, TagTone, string]> = {
  verified: ['Verified', 'plain', 'As reported by the market-data source.'],
  calculated: ['Calculated', 'accent', 'A stated formula applied to that data.'],
  historical: ['Historical', 'plain', 'What the price history shows. Not a forecast.'],
  ai: ['Written by AI', 'amber', 'Written by a language model from the data shown. Check it against the data.'],
  unavailable: ['Unavailable', 'plain', 'Could not be measured. Nothing is filled in.'],
};

/** What kind of statement a figure is, in words. */
export function EvidenceChip({ kind, className }: { kind: EvidenceChipKind; className?: string }) {
  const [label, tone, meaning] = EVIDENCE[kind];
  return <Tag tone={tone} title={meaning} data-evidence={kind} className={className}>{label}</Tag>;
}

export interface UnavailableProps {
  /** Which thing is missing and, if known, since when. Never the name of a setting. */
  reason: ReactNode;
  detail?: ReactNode;
  onRetry?: () => void;
  busy?: boolean;
  className?: string;
}

/** Says what is missing and why. It has no default text on purpose: absence always has a reason. */
export function Unavailable({ reason, detail, onRetry, busy, className }: UnavailableProps) {
  return (
    <div role="status" className={cn('flex flex-col items-start gap-2.5 text-[14px] text-text', className)}>
      <p>{reason}</p>
      {detail != null && <p className="text-[12px] text-muted">{detail}</p>}
      {onRetry && (
        <button type="button" onClick={onRetry} disabled={busy} className={buttonClasses({ variant: 'outline' })}>
          {busy ? 'Trying…' : 'Try again'}
        </button>
      )}
    </div>
  );
}

/** Part of a plan the person does not have. The server decides that; this only explains it, then links. */
export function Locked({ reason, href, action = 'See plans', preview, className }: { reason: ReactNode; href: string; action?: string; preview?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2.5 text-[14px] text-text', className)}>
      <div className="grid min-h-[70px] place-items-center rounded-control bg-hover text-text">{preview ?? <LineIcon name="lock" size={20} />}</div>
      <p>{reason}</p>
      <UiLink href={href} className={buttonClasses()}>{action}</UiLink>
    </div>
  );
}
