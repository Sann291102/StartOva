'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Button, Field, Section, Tag, TextInput, UiLink } from '@startova/ui';
import { usePaperAutopilot, usePaperAutopilotAction, type AutopilotMandate, type AutopilotStatus } from '@/lib/intelligence/api';

const FIELDS: ReadonlyArray<{ key: keyof AutopilotMandate; label: string; unit: string; hint?: string }> = [
  { key: 'capitalAllocationPct', label: 'Paper money per position', unit: '% of your paper balance', hint: 'The most one paper trade may use.' },
  { key: 'riskPerTradePct', label: 'Paper risk per trade', unit: '% of your paper balance', hint: 'The most one may lose before it closes.' },
  { key: 'maxOpenPositions', label: 'Open paper trades at once', unit: 'at most' },
  { key: 'maxOrdersPerDay', label: 'New paper trades per day', unit: 'at most' },
  { key: 'maxLossPerDay', label: 'Daily paper loss limit', unit: 'virtual ₹', hint: 'No new paper trades today after this.' },
];
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/**
 * The paper autopilot (board "Intelligence-Activity"), part of Intelligence and turned on
 * only here. Agree, set limits, start; to
 * pause or to withdraw is always one press. It shows fixed words and two counts,
 * never a stock, a price or a result. While it is switched off for everybody the
 * API answers 404 and there is nothing here.
 */
export function Autopilot() {
  const q = usePaperAutopilot();
  return q.data ? <Body s={q.data} /> : null;
}

function Body({ s }: { s: AutopilotStatus }) {
  const act = usePaperAutopilotAction();
  const [agreed, setAgreed] = useState(false);
  const [form, setForm] = useState<Record<keyof AutopilotMandate, string>>(() => texts(s.mandate ?? s.defaults));
  useEffect(() => setForm(texts(s.mandate ?? s.defaults)), [s.mandate, s.defaults]);
  // After a withdrawal the box is empty again, never ticked beforehand.
  useEffect(() => setAgreed(false), [s.consent.current]);

  const wrong = (key: keyof AutopilotMandate) => {
    const n = Number(form[key]);
    const b = s.bounds[key];
    return form[key].trim() === '' || !Number.isFinite(n) || n < b.min || n > b.max ? `From ${b.min.toLocaleString('en-IN')} to ${b.max.toLocaleString('en-IN')}` : null;
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (FIELDS.some((f) => wrong(f.key))) return;
    act.mutate({ kind: 'limits', mandate: Object.fromEntries(FIELDS.map((f) => [f.key, Number(form[f.key])])) as unknown as AutopilotMandate });
  };
  // An agreement is on record, but not the customer's own to the terms as they are now (the terms
  // changed, or an operator recorded it): the agent opens nothing new until they agree here.
  const again = s.consent.given && !s.consent.current;
  const word = !s.access.allowed ? s.access.reason === 'gold_required' ? 'Paused, Gold needed' : 'Paused, Intelligence needed' : again ? 'Paused, please agree again' : !s.consent.current ? 'Off' : s.running ? 'Running' : 'Paused';

  return (
    <Section title="Paper autopilot" meta={<span data-testid="intel-autopilot-word">{word}</span>} data-testid="intel-autopilot">
      <p className="pb-3 text-[12px] text-muted">Lets the agent open and close simulated trades inside your limits. Paper only, virtual money.</p>
      {!s.access.allowed ? (
        <div className="text-[13px]" data-testid="intel-autopilot-no-access">
          <p>{s.access.text} <UiLink href="/intelligence/plans" className="text-accent hover:underline">See the plans</UiLink></p>
          {s.consent.given && <p className="py-2">No new paper trades are opened. Anything already open is still looked after and closed by the agent.</p>}
          {s.consent.given && <Button variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ kind: 'withdraw' })}>Withdraw consent</Button>}
        </div>
      ) : !s.consent.current ? (
        <div className="text-[13px]" data-testid="intel-autopilot-terms">
          {again && <p className="pb-2.5" data-testid="intel-autopilot-again">Please read and agree to the terms as they are now. No new paper trades are opened until you do{s.running && ', and then the autopilot carries on with your limits'}. Anything already open is still looked after.</p>}
          <ul className="list-disc space-y-1.5 pl-5">{s.terms.text.map((t) => <li key={t}>{t}</li>)}</ul>
          <label className="flex min-h-[44px] items-center gap-2.5 py-2"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="h-[18px] w-[18px] shrink-0 accent-[var(--accent)]" /><span>I have read this and agree to it and to the <Link href="/legal/privacy" target="_blank" rel="noopener" className="text-accent hover:underline">Privacy Policy</Link>. I understand it is paper trading only.</span></label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!agreed || act.isPending} onClick={() => act.mutate({ kind: 'consent', termsVersion: s.terms.version })}>Agree</Button>
            {again && <Button variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ kind: 'withdraw' })}>Withdraw consent</Button>}
          </div>
        </div>
      ) : (
        <div className="text-[13px]">
          <p data-testid="intel-autopilot-status" data-running={s.running ? 'yes' : 'no'} data-word={s.pass.word}>{s.pass.text}{s.pass.at && <span className="text-muted"> Last check {time(s.pass.at)} IST.</span>}</p>
          {!s.platformOpen && s.running && <p className="pt-1"><Tag tone="amber">No new paper trades right now</Tag> Anything already open is still looked after.</p>}
          <p className="py-2" data-testid="intel-autopilot-today">Today: {s.today.paperTradesOpened} paper trade{s.today.paperTradesOpened === 1 ? '' : 's'} opened, {s.today.openPaperTrades} open now. <UiLink href="/portfolio" className="text-accent hover:underline">See your paper portfolio</UiLink></p>
          <form onSubmit={save} noValidate data-testid="intel-autopilot-limits">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-x-3.5 gap-y-3">
              {FIELDS.map((f) => (
                <Field key={f.key} label={`${f.label}, ${f.unit}`} hint={f.hint} error={wrong(f.key) ?? undefined}>
                  {(c) => <TextInput {...c} inputMode="decimal" aria-label={f.label} value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />}
                </Field>
              ))}
            </div>
            <div className="flex flex-wrap gap-2 pt-3">
              <Button variant="outline" type="submit" disabled={act.isPending}>Save limits</Button>
              {s.running ? <Button type="button" disabled={act.isPending} onClick={() => act.mutate({ kind: 'pause' })}>Pause autopilot</Button> : <Button type="button" disabled={act.isPending || !s.mandate} onClick={() => act.mutate({ kind: 'start' })}>{s.mandate ? 'Start autopilot' : 'Start, save your limits first'}</Button>}
              <Button type="button" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ kind: 'withdraw' })}>Withdraw consent</Button>
            </div>
          </form>
        </div>
      )}
      {act.error && <p role="alert" className="pt-3 text-[13px] text-down-text">{(act.error as Error).message}</p>}
    </Section>
  );
}

const texts = (m: AutopilotMandate) => Object.fromEntries(FIELDS.map((f) => [f.key, String(m[f.key])])) as Record<keyof AutopilotMandate, string>;
