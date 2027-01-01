'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button, StartOvaLogo, TextInput, cn } from '@startova/ui';
import { fetchRules, type TradingRules } from '@/lib/discipline';
import { FULL_DAY, START, hoursText, minutesFrom, rupees, summary, wholeFrom } from '@/lib/rules';
import { useDisciplineStore } from '@/lib/store/disciplineStore';
import { useSessionStore } from '@/lib/store/sessionStore';

const HOURS = [60, 120, 240, FULL_DAY];
const TRADES = [3, 5, 10, 20];
const LOSSES = [10_000, 25_000, 50_000, 100_000];
const hoursIn = (minutes: number) => String(Math.round(minutes / 30) / 2);
const grouped = (n: number) => n.toLocaleString('en-IN');

/**
 * The trading rules (board "Limits-Gate", on a phone "Phone-Limits"). It opens by
 * itself once: for a person without rules, on a trading day after the market
 * opened, when the server says so. After that only "Change" opens it.
 *
 * Looking around without rules is allowed; the first order asks again. Tara stays
 * reachable, she cannot place an order.
 */
export function DisciplinePanel() {
  const gate = useDisciplineStore((s) => s.gate());
  const changing = useDisciplineStore((s) => s.changing);
  // Not over "Your session ended": there is nothing to save to.
  const here = useSessionStore((s) => s.status === 'authenticated' || s.offline);
  return here && (gate === 'blocked' || changing) ? <RulesWindow first={!changing} /> : null;
}

function RulesWindow({ first }: { first: boolean }) {
  const save = useDisciplineStore((s) => s.saveRules);
  const saving = useDisciplineStore((s) => s.submitting);
  const saveError = useDisciplineStore((s) => s.submitError);
  const close = useDisciplineStore((s) => s.closeRules);
  const box = useRef<HTMLDivElement>(null);
  const [hours, setHours] = useState(hoursIn(START.maxMinutes));
  const [trades, setTrades] = useState(String(START.maxTrades));
  const [loss, setLoss] = useState(grouped(START.maxLoss));
  const [withTarget, setWithTarget] = useState(false);
  const [target, setTarget] = useState('');
  const touched = useRef(false);
  /** Minutes from before that are no half hours; they stay until the hours are changed. */
  const [exact, setExact] = useState<number | null>(null);
  const [hasRules, setHasRules] = useState(false);

  // Start from the rules that hold, or from the limits the person set last.
  useEffect(() => {
    let gone = false;
    fetchRules().then(({ rules, next, last }) => {
      if (!gone) setHasRules(Boolean(rules));
      const from = rules ? { ...rules, ...next } : last;
      if (gone || touched.current || !from) return;
      setHours(hoursIn(from.maxMinutes));
      setExact(from.maxMinutes);
      setTrades(String(from.maxTrades));
      setLoss(grouped(from.maxLoss));
      setWithTarget(from.targetProfit != null);
      setTarget(from.targetProfit == null ? '' : grouped(from.targetProfit));
    }).catch(() => undefined);
    box.current?.focus();
    return () => { gone = true; };
  }, []);

  const maxMinutes = exact ?? minutesFrom(hours);
  const maxTrades = wholeFrom(trades, 500);
  const maxLoss = wholeFrom(loss, 100_000_000);
  const targetProfit = withTarget ? wholeFrom(target, 100_000_000) : null;
  const rules: TradingRules | null = maxMinutes && maxTrades && maxLoss && (!withTarget || targetProfit) ? { maxMinutes, maxTrades, maxLoss, targetProfit } : null;
  const edit = (set: (v: string) => void) => (v: string) => { touched.current = true; set(v); };

  /** Tab stays inside the window; Escape closes it only when there are rules already. */
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape' && !first) close();
    if (e.key !== 'Tab') return;
    const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input'));
    const [start, end] = [all[0], all[all.length - 1]];
    const at = document.activeElement;
    if (e.shiftKey ? at === start || at === box.current : at === end) { e.preventDefault(); (e.shiftKey ? end : start)?.focus(); }
  }

  const sentence = rules ? <>Every trading day: <b className="text-text">{summary(rules)}</b>.</> : 'Fill in all three to save.';
  return (
    <div className="fixed inset-0 z-[110] grid place-items-center overflow-y-auto bg-black/60 p-4 max-[760px]:block max-[760px]:bg-bg max-[760px]:p-0">
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby="rules-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="flex w-full max-w-[560px] flex-col gap-[18px] rounded-[14px] border border-border2 bg-card p-[26px] text-[14px] text-text shadow-elev3 outline-none max-[760px]:min-h-dvh max-[760px]:max-w-none max-[760px]:rounded-none max-[760px]:border-0 max-[760px]:bg-bg max-[760px]:px-4 max-[760px]:pb-0 max-[760px]:pt-5"
      >
        <header className="flex items-center gap-[18px]">
          <StartOvaLogo variant="symbol" height={38} title="" className="shrink-0" />
          <div>
            <h2 id="rules-title" className="text-[21px] font-bold leading-7">Your trading rules</h2>
            <p className="text-muted">Set them once. They hold every trading day until you change them.</p>
          </div>
        </header>

        <Rule title="How long may you trade in a day?" own="Or type your own hours" value={hours} onChange={edit((v) => { setExact(null); setHours(v); })} wrong={maxMinutes ? null : 'Between half an hour and 24 hours.'} choices={HOURS.map((m) => ({ label: hoursText(m), on: maxMinutes === m, pick: hoursIn(m) }))} mode="decimal" />
        <Rule title="How many trades at most?" own="Or type your own number" value={trades} onChange={edit(setTrades)} wrong={maxTrades ? null : 'Between 1 and 500.'} choices={TRADES.map((n) => ({ label: String(n), on: maxTrades === n, pick: String(n) }))} />
        <Rule title="How much may you lose in a day?" own="Or type any amount" value={loss} onChange={edit(setLoss)} wrong={maxLoss ? null : 'Between ₹1 and ₹10 crore.'} choices={LOSSES.map((n) => ({ label: rupees(n), on: maxLoss === n, pick: grouped(n) }))} />

        <div className="flex flex-col gap-2 border-b border-border pb-2.5">
          <label className="flex items-center gap-3">
            <span className="flex-1">Also set a profit target<span className="block text-[12px] text-muted">Optional. StartOva tells you once when you reach it.</span></span>
            <input type="checkbox" checked={withTarget} onChange={(e) => { touched.current = true; setWithTarget(e.target.checked); }} className="h-5 w-5 accent-[var(--fill)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" />
          </label>
          {withTarget && <Own label="Tell me at this gain" value={target} onChange={edit(setTarget)} wrong={targetProfit ? null : 'Between ₹1 and ₹10 crore.'} />}
        </div>

        <div className="flex flex-col gap-3 max-[760px]:sticky max-[760px]:bottom-0 max-[760px]:-mx-4 max-[760px]:mt-auto max-[760px]:gap-2 max-[760px]:border-t max-[760px]:border-border max-[760px]:bg-card max-[760px]:px-4 max-[760px]:pb-[max(12px,env(safe-area-inset-bottom))] max-[760px]:pt-2.5">
          <p className="text-[13px] max-[760px]:text-center max-[760px]:text-[12px]">
            {sentence} <span className="max-[760px]:hidden">Going past a rule asks for your reason.</span>
            {hasRules && <span className="block text-muted">A stricter rule starts at once. A looser one starts on the next trading day.</span>}
          </p>
          {saveError && <p role="alert" className="text-down-text">{saveError}</p>}
          <div className="flex flex-wrap items-center gap-2 max-[760px]:flex-col max-[760px]:items-stretch">
            <Button disabled={!rules || saving} onClick={() => rules && void save(rules)} className="max-[760px]:min-h-[48px]">{saving ? 'Saving…' : 'Save my rules'}</Button>
            <Button variant="outline" disabled={saving} onClick={close} className="max-[760px]:min-h-[44px] max-[760px]:border-transparent max-[760px]:bg-transparent">{first ? 'Look around without trading' : hasRules ? 'Keep my rules' : 'Not now'}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** One question with its choices and a field of one's own. */
export function Rule({ title, choices, own, ...field }: { title: string; own: string; choices: { label: string; on: boolean; pick: string }[]; value: string; onChange: (v: string) => void; wrong: string | null; mode?: 'decimal' }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-[13px] font-semibold">{title}</legend>
      <div className="grid grid-cols-4 gap-2">
        {choices.map((c) => (
          <button key={c.label} type="button" aria-pressed={c.on} onClick={() => field.onChange(c.pick)} className={cn('min-h-[44px] rounded-lg border px-1 text-center text-[13px] font-semibold tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent', c.on ? 'border-accent bg-accent-bg text-accent' : 'border-border2 hover:bg-hover')}>{c.label}</button>
        ))}
      </div>
      <Own label={own} {...field} />
    </fieldset>
  );
}

function Own({ label, value, onChange, wrong, mode }: { label: ReactNode; value: string; onChange: (v: string) => void; wrong: string | null; mode?: 'decimal' }) {
  return (
    <label className="flex items-center justify-between gap-3 text-[13px] text-muted">
      <span>{label}{wrong && <span role="alert" className="block text-[12px] text-down-text">{wrong}</span>}</span>
      <TextInput value={value} inputMode={mode ?? 'numeric'} autoComplete="off" maxLength={14} aria-invalid={wrong ? true : undefined} onChange={(e) => onChange(e.target.value)} className="!w-[124px] shrink-0 text-right tabular-nums" />
    </label>
  );
}
