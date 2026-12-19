'use client';

import type { ReactNode } from 'react';

/**
 * Shared pieces of the StartOva Intelligence screen.
 *
 * Colour is semantic, never decorative (design artifact, System board):
 * violet = AI and agents, cyan = live or running, emerald / crimson = side,
 * amber = caution (stale, simulated, waiting), orange = invalidation.
 * Every state also carries a text label, so nothing depends on hue alone.
 */
export const INTEL = {
  page: 'bg-[#060A14] text-slate-200',
  panel: 'rounded-2xl border border-white/[0.07] bg-[#0A1022]',
  mono: 'font-mono tabular-nums',
  heading: 'font-semibold tracking-tight text-slate-100',
  label: 'text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500',
} as const;

export function Panel({
  title,
  aside,
  children,
  className = '',
  testId,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section className={`${INTEL.panel} p-4 ${className}`} data-testid={testId}>
      {(title || aside) && (
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className={`text-[13px] uppercase tracking-[0.1em] ${INTEL.heading}`}>{title}</h2>}
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

type Tone = 'violet' | 'cyan' | 'bull' | 'bear' | 'amber' | 'muted' | 'orange';

const TONE: Record<Tone, string> = {
  violet: 'border-[#9A86FF]/40 bg-[#9A86FF]/10 text-[#C9BEFF]',
  cyan: 'border-[#39DCEB]/40 bg-[#39DCEB]/10 text-[#9EF2F9]',
  bull: 'border-[#2FD68B]/40 bg-[#2FD68B]/10 text-[#7CF0B8]',
  bear: 'border-[#FF5470]/40 bg-[#FF5470]/10 text-[#FF9AAB]',
  amber: 'border-amber-400/40 bg-amber-400/10 text-amber-200',
  orange: 'border-orange-400/40 bg-orange-400/10 text-orange-200',
  muted: 'border-white/10 bg-white/[0.03] text-slate-400',
};

export function Badge({ tone = 'muted', children, testId }: { tone?: Tone; children: ReactNode; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] ${TONE[tone]}`}
    >
      {children}
    </span>
  );
}

/**
 * The honest placeholder for a panel whose backend does not exist yet.
 * It names what is missing and which milestone builds it, so the screen
 * never fills a gap with sample data.
 */
export function NotBuiltYet({ what, needs, milestone }: { what: string; needs: string; milestone: string }) {
  return (
    <div
      data-testid="not-built-yet"
      className="flex h-full min-h-[120px] flex-col justify-center gap-1.5 rounded-xl border border-dashed border-white/10 bg-white/[0.015] p-4"
    >
      <div className="flex items-center gap-2">
        <Badge tone="muted">Not built yet</Badge>
        <span className="text-[11px] text-slate-500">{milestone}</span>
      </div>
      <p className="text-[13px] text-slate-300">{what}</p>
      <p className="text-[12px] text-slate-500">Needs: {needs}</p>
    </div>
  );
}

export function Unavailable({ what }: { what: string }) {
  return (
    <div data-testid="unavailable" className="rounded-xl border border-[#FF5470]/25 bg-[#FF5470]/[0.04] p-3 text-[12px] text-[#FF9AAB]">
      {what} is unavailable right now. Nothing is shown in its place.
    </div>
  );
}

// ---------------------------------------------------------------- formatting

const IST = 'Asia/Kolkata';

export function fmtPrice(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtPct(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  return `${sign}${Math.abs(n).toFixed(2)}%`;
}

export function fmtTimeIst(iso: string | Date | null | undefined, withSeconds = true): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-GB', {
    timeZone: IST,
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
    hour12: false,
  });
}

export function fmtDateIst(d: Date): string {
  return d.toLocaleDateString('en-GB', { timeZone: IST, weekday: 'short', day: '2-digit', month: 'short' });
}

/** "4 s", "3 min", "2 h", "5 d" — for freshness and last-seen labels. */
export function fmtAge(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '—';
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}
