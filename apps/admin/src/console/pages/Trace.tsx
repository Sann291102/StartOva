'use client';

import { SidePanel } from '@startova/ui';
import { admin, type ExecutionTrace } from '@/lib/api';
import { Orb, Wait, useRead } from '../parts';
import { clock, plain } from '../words';

export interface TraceOf { intent?: string; order?: string; name: string }

const shown = (v: unknown): string | null => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : null);

/** One paper trade from the decision to its end, as it was recorded. A step without a record says so. */
export function Trace({ of, onClose }: { of: TraceOf | null; onClose: () => void }) {
  const key = of?.intent ?? of?.order ?? '';
  const read = useRead<ExecutionTrace>(of ? () => (of.intent ? admin.execution.trace(of.intent) : admin.execution.traceByOrder(of.order!)) : null, `trace${key}`, 30_000);
  return (
    <SidePanel open={of !== null} title="Trade trace" onClose={onClose} className="w-[min(100vw,560px)]">
      {of && <p className="pb-3 text-[13px] text-muted">{of.name}. Paper only: nothing here ever reached a broker.</p>}
      {of && <Wait read={read} what="This trace">{(t) => (
        <ol className="flex flex-col">
          {t.stages.map((s) => (
            <li key={s.id} data-testid="trace-stage" data-present={s.present} className="grid grid-cols-[14px_minmax(0,1fr)_auto] gap-x-2.5 border-b border-border py-2.5">
              <Orb tone={s.present ? 'good' : 'none'} className="mt-1.5" />
              <span className="min-w-0"><b className="font-semibold">{s.label}</b><span className="block break-words text-[13px] text-muted">{s.present ? s.summary : 'Nothing recorded.'}</span>
                {s.present && s.detail && Object.values(s.detail).some((v) => shown(v) !== null) && <details className="pt-1 text-[12px]"><summary className="cursor-pointer text-accent">Details</summary><dl className="pt-1">{Object.entries(s.detail).map(([k, v]) => shown(v) !== null && <div key={k} className="flex justify-between gap-3 py-0.5"><dt className="text-muted">{plain(k.replace(/([a-z])([A-Z])/g, '$1 $2'))}</dt><dd className="break-all text-right">{shown(v)}</dd></div>)}</dl></details>}
              </span>
              <time className="text-[12px] text-muted">{s.at ? clock(s.at, true) : ''}</time>
            </li>
          ))}
        </ol>
      )}</Wait>}
    </SidePanel>
  );
}
