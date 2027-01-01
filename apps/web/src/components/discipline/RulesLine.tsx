'use client';

import { useEffect } from 'react';
import { cn } from '@startova/ui';
import { rulesLine } from '@/lib/rules';
import { useDisciplineStore } from '@/lib/store/disciplineStore';
import { ShieldIcon } from '../shell/icons';

/**
 * The person's rules and what is used of them, above the chart (board
 * "Limits-Every-Day"). Amber when a rule is close or reached. The counts are the
 * server's, the same that decide whether an order asks for a reason.
 */
export function RulesLine({ className }: { className?: string }) {
  const session = useDisciplineStore((s) => s.today?.session ?? null);
  const asks = useDisciplineStore((s) => s.today?.needsPanel ?? false);
  const change = useDisciplineStore((s) => s.openRules);
  const refresh = useDisciplineStore((s) => s.refresh);
  // The time runs on while the page is open.
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, 60_000);
    return () => clearInterval(t);
  }, [refresh]);
  // The line of the pause goes when the pause does.
  const until = session?.pausedUntil;
  useEffect(() => {
    if (!until) return;
    const t = setTimeout(() => void refresh(), Math.max(0, Date.parse(until) - Date.now()) + 1000);
    return () => clearTimeout(t);
  }, [until, refresh]);

  const button = 'ml-auto shrink-0 text-[12px] text-accent hover:underline focus-visible:rounded-tag focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
  const frame = 'flex flex-wrap items-center gap-x-7 gap-y-2.5 rounded-lg border bg-card px-4 py-2.5 text-[13px] text-text';
  if (!session) {
    if (!asks) return null;
    return (
      <section aria-label="Your trading rules" className={cn(frame, 'border-border2', className)}>
        <span className="flex items-center gap-2.5 font-semibold"><ShieldIcon className="h-4 w-4 text-accent" aria-hidden="true" />You are looking around. Orders need your rules.</span>
        <button type="button" onClick={change} className={button}>Set my rules</button>
      </section>
    );
  }
  const { title, amber, meters } = rulesLine(session);
  return (
    <section aria-label="Your trading rules" className={cn(frame, amber ? 'border-amber' : 'border-border2', className)}>
      <span role="status" className={cn('flex items-center gap-2.5 font-semibold', amber && 'text-amber')}>
        <ShieldIcon className={cn('h-4 w-4', !amber && 'text-accent')} aria-hidden="true" />
        {title}
      </span>
      <dl className="flex min-w-0 flex-[1_1_420px] gap-x-7 gap-y-2 max-[760px]:order-last max-[760px]:basis-full max-[760px]:flex-col">
        {meters.map((m) => (
          // A group in a <dl> may hold <dt> and <dd> only, so the bar is a <dd> as well.
          <div key={m.label} className="grid min-w-0 flex-1 grid-cols-[1fr_auto] content-start gap-x-2 gap-y-1.5 text-[12px]">
            <dt className="text-muted">{m.label}</dt>
            <dd className="whitespace-nowrap tabular-nums"><b>{m.used}</b> <span className="text-muted">of {m.of}</span></dd>
            <dd aria-hidden="true" className="col-span-2 h-[5px] overflow-hidden rounded-full bg-border2">
              <span className={cn('block h-full rounded-full', m.amber ? 'bg-amber' : 'bg-accent')} style={{ width: `${m.share * 100}%` }} />
            </dd>
          </div>
        ))}
      </dl>
      <button type="button" onClick={change} className={button}>Change</button>
    </section>
  );
}
