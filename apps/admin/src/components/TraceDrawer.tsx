'use client';

import { useCallback, useEffect, useState } from 'react';
import { admin, type ExecutionTrace } from '@/lib/api';
import { Pill, fmtTime } from '@/components/ui';

/** The execution trace for one zone trade: evidence record → decision → order → position → outcome. */
export function TraceDrawer({ intentId, onClose }: { intentId: string; onClose: () => void }) {
  const [trace, setTrace] = useState<ExecutionTrace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>('evidence-record');

  const load = useCallback(async () => {
    try {
      setTrace(await admin.execution.trace(intentId));
    } catch (err) {
      setError((err as Error).message);
    }
  }, [intentId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <aside onClick={(e) => e.stopPropagation()} className="h-full w-full max-w-[720px] overflow-y-auto border-l border-white/10 bg-[#0b0e11] shadow-2xl">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-white/10 bg-[#0b0e11] px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold">Trade trace</h2>
            {trace && (
              <p className="mt-0.5 text-[11.5px] text-muted">
                {trace.contractSymbol} · {trace.profileName} · {trace.agent} · <Pill tone="info">{trace.environment}</Pill> <Pill tone="neutral">{trace.status}</Pill>
              </p>
            )}
          </div>
          <button onClick={onClose} className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-muted hover:text-white">Close</button>
        </header>
        {error && <p className="px-5 py-6 text-[12px] text-down">{error}</p>}
        {!trace && !error && <p className="px-5 py-6 text-[12px] text-muted">Loading…</p>}
        {trace && (
          <ol className="px-5 py-4">
            {trace.stages.map((stage) => {
              const hasDetail = stage.detail != null && Object.keys(stage.detail).length > 0;
              const isOpen = open === stage.id;
              return (
                <li key={stage.id} className={`border-l border-white/10 pb-4 pl-4 ${stage.present ? '' : 'opacity-55'}`}>
                  <button type="button" disabled={!hasDetail} onClick={() => setOpen(isOpen ? null : stage.id)} className="w-full text-left disabled:cursor-default">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[12.5px] font-medium">{stage.label}</span>
                      <span className="shrink-0 text-[10.5px] text-faint">{stage.at ? fmtTime(stage.at) : ''}</span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-muted">{stage.summary}</p>
                    {hasDetail && <span className="mt-1 inline-block text-[10.5px] text-faint">{isOpen ? '▾ hide detail' : '▸ show detail'}</span>}
                  </button>
                  {isOpen && hasDetail && (
                    <pre className="mt-2 max-h-[320px] overflow-auto rounded-md border border-white/[0.07] bg-black/40 p-3 text-[10.5px] leading-relaxed text-muted">
                      {JSON.stringify(stage.detail, null, 2)}
                    </pre>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </aside>
    </div>
  );
}
