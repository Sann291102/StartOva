'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { usePaperAutopilot, usePaperAutopilotAction, type AutopilotMandate, type AutopilotStatus } from '@/lib/intelligence/api';
import { Panel, fmtTimeIst } from './ui';

/**
 * Paper autopilot (M5 phase 4, owner decision O-C). Renders nothing while the
 * platform switch PAPER_AUTOPILOT is off (the API answers 404).
 *
 * Three steps: agree to the terms, set limits, start. Pause and withdraw are
 * always one click. The panel shows the autopilot's state in fixed words and
 * two counts. It never shows a stock, a price, a level or a paper result:
 * the customer's own paper portfolio is where their account is shown.
 */

const FIELDS: Array<{ key: keyof AutopilotMandate; label: string; unit: string; help: string }> = [
  { key: 'capitalAllocationPct', label: 'Paper money per position', unit: '% of your paper balance', help: 'The most one paper trade may use.' },
  { key: 'riskPerTradePct', label: 'Paper risk per trade', unit: '% of your paper balance', help: 'The most one paper trade may lose before the agent closes it.' },
  { key: 'maxOpenPositions', label: 'Open paper trades at once', unit: 'at most', help: '' },
  { key: 'maxOrdersPerDay', label: 'New paper trades per day', unit: 'at most', help: '' },
  { key: 'maxLossPerDay', label: 'Daily paper loss limit', unit: 'virtual ₹', help: 'No new paper trades for the rest of the day once this is lost.' },
];

export function PaperAutopilotPanel() {
  const q = usePaperAutopilot();
  if (q.isLoading || q.data === null || q.data === undefined) {
    // Hidden while the platform switch is off; a failed read shows nothing rather than a wrong state.
    return null;
  }
  return <AutopilotBody s={q.data} />;
}

function AutopilotBody({ s }: { s: AutopilotStatus }) {
  const act = usePaperAutopilotAction();
  const [agreed, setAgreed] = useState(false);
  const [form, setForm] = useState<AutopilotMandate>(s.mandate ?? s.defaults);
  useEffect(() => setForm(s.mandate ?? s.defaults), [s.mandate, s.defaults]);
  // A withdrawn consent asks again from a clear box, never a pre-ticked one.
  useEffect(() => setAgreed(false), [s.consent.current]);
  const error = act.error ? (act.error as Error).message : null;

  const saveLimits = (e: FormEvent) => {
    e.preventDefault();
    act.mutate({ kind: 'limits', mandate: form });
  };

  return (
    <Panel
      title="Paper autopilot"
      testId="intel-autopilot"
      aside={<span className="rounded-full border border-sky-400/30 px-2 py-0.5 text-[11px] text-sky-200">Paper only · virtual money</span>}
    >
      {!s.access.allowed ? (
        <p className="text-[12.5px] text-slate-400" data-testid="intel-autopilot-no-access">{s.access.text}</p>
      ) : s.addon?.held === false ? (
        <p className="text-[12.5px] text-slate-400" data-testid="intel-autopilot-no-addon">{s.addon.text ?? 'Autonomous Paper Trading is an add-on to StartOva Intelligence. Add it from the Intelligence plans to let the agent trade your paper account.'}</p>
      ) : !s.consent.current ? (
        <div data-testid="intel-autopilot-terms" className="space-y-3 text-[12.5px]">
          <ul className="list-disc space-y-1.5 pl-5 text-slate-300">
            {s.terms.text.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5" />
            <span>I have read this and agree. I understand it is paper trading only.</span>
          </label>
          <button
            type="button"
            disabled={!agreed || act.isPending}
            onClick={() => act.mutate({ kind: 'consent', termsVersion: s.terms.version })}
            className="rounded-md border border-sky-400/40 px-3 py-1.5 text-[12px] text-sky-100 hover:bg-sky-400/10 disabled:opacity-40"
          >
            Agree
          </button>
        </div>
      ) : (
        <div className="space-y-4 text-[12.5px]">
          <div className="flex flex-wrap items-center gap-3" data-testid="intel-autopilot-status" data-running={s.running ? 'yes' : 'no'} data-word={s.pass.word}>
            <span className={`rounded-full px-2 py-0.5 text-[11px] ${s.running ? 'bg-emerald-400/15 text-emerald-200' : 'bg-slate-400/15 text-slate-300'}`}>
              {s.running ? 'Running' : 'Paused'}
            </span>
            <span className="text-slate-300">{s.pass.text}</span>
            {s.pass.at && <span className="text-slate-400">Last check {fmtTimeIst(s.pass.at)} IST</span>}
          </div>
          {!s.platformOpen && s.running && (
            <p className="text-amber-200/90">StartOva&apos;s agents are not taking new paper trades right now. Anything already open is still managed.</p>
          )}
          <p className="text-slate-400" data-testid="intel-autopilot-today">
            Today: {s.today.paperTradesOpened} paper trade{s.today.paperTradesOpened === 1 ? '' : 's'} opened, {s.today.openPaperTrades} open now. See them in your paper portfolio.
          </p>

          <form onSubmit={saveLimits} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="intel-autopilot-limits">
            {FIELDS.map((f) => {
              const b = s.bounds[f.key];
              return (
                <label key={f.key} className="space-y-1">
                  <span className="block text-slate-200">{f.label}</span>
                  <span className="flex items-center gap-2">
                    <input
                      type="number"
                      aria-label={f.label}
                      min={b.min}
                      max={b.max}
                      step={b.step}
                      value={form[f.key]}
                      onChange={(e) => setForm({ ...form, [f.key]: Number(e.target.value) })}
                      className="w-28 rounded-md border border-white/10 bg-black/30 px-2 py-1"
                    />
                    <span className="text-slate-400">{f.unit}</span>
                  </span>
                  <span className="block text-[11px] text-slate-400">
                    {b.min}–{b.max}
                    {f.help ? `. ${f.help}` : ''}
                  </span>
                </label>
              );
            })}
            <div className="flex items-end">
              <button type="submit" disabled={act.isPending} className="rounded-md border border-white/15 px-3 py-1.5 text-[12px] hover:bg-white/5 disabled:opacity-40">
                Save limits
              </button>
            </div>
          </form>

          <div className="flex flex-wrap gap-2">
            {s.running ? (
              <button type="button" disabled={act.isPending} onClick={() => act.mutate({ kind: 'pause' })} className="rounded-md border border-amber-400/40 px-3 py-1.5 text-[12px] text-amber-100 hover:bg-amber-400/10 disabled:opacity-40">
                Pause autopilot
              </button>
            ) : (
              <button
                type="button"
                disabled={act.isPending || !s.mandate}
                title={s.mandate ? undefined : 'Save your limits first'}
                onClick={() => act.mutate({ kind: 'start' })}
                className="rounded-md border border-emerald-400/40 px-3 py-1.5 text-[12px] text-emerald-100 hover:bg-emerald-400/10 disabled:opacity-40"
              >
                Start autopilot
              </button>
            )}
            <button type="button" disabled={act.isPending} onClick={() => act.mutate({ kind: 'withdraw' })} className={`rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-slate-400 hover:text-white disabled:opacity-40`}>
              Withdraw consent
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-[12px] text-rose-300">
          {error}
        </p>
      )}
    </Panel>
  );
}
