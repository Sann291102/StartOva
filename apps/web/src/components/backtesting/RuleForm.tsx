'use client';

import { useId, useState } from 'react';
import { Button, Field, SelectInput, TextInput, UiLink } from '@startova/ui';
import { requestOf, within, type Allowance, type Choices } from '@/lib/backtests';
import { useWatchlists } from '@/lib/query/useWatchlists';

const LIMITS = { risk: [0.1, 5], capital: [10_000, 100_000_000] } as const;

/** What to test. Only stocks, candle sizes and days that are stored can be chosen, so a test never ends for want of data. */
export function RuleForm({ choices, allowance, busy, error, onRun }: { choices: Choices; allowance: Allowance | null; busy: boolean; error: string | null; onRun: (body: object) => void }) {
  const names = choices.names;
  const list = useId();
  const own = useWatchlists().data?.lists[0]?.items.filter((i) => !i.contract).map((i) => i.symbol) ?? [];
  const [symbol, setSymbol] = useState<string | null>(null);
  const [frame, setFrame] = useState<'1d' | '15m'>('1d');
  const [strategy, setStrategy] = useState<string | null>(null);
  const [days, setDays] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [risk, setRisk] = useState('1');
  const [capital, setCapital] = useState('1000000');
  const [charges, setCharges] = useState(true);

  const first = names.find((n) => own.includes(n.symbol) && n.day) ?? names.find((n) => !n.index && n.day) ?? names[0];
  const typed = (symbol ?? first?.symbol ?? '').trim().toUpperCase();
  const name = names.find((n) => n.symbol === typed);
  const timeframe = frame === '15m' && name?.m15 ? '15m' : '1d';
  const span = (timeframe === '15m' ? name?.m15 : name?.day) ?? null;
  const usable = choices.strategies.filter((s) => timeframe === '15m' || !s.intradayOnly);
  const chosen = usable.find((s) => s.id === strategy) ?? usable[0];
  const range = within(span, days.from, days.to);
  const [r, c] = [Number(risk), Number(capital)];
  const wrong = {
    symbol: typed && !name ? 'No candles are stored for this name.' : undefined,
    risk: risk.trim() !== '' && r >= LIMITS.risk[0] && r <= LIMITS.risk[1] ? undefined : `From ${LIMITS.risk[0]} to ${LIMITS.risk[1]} percent.`,
    capital: capital.trim() !== '' && c >= LIMITS.capital[0] && c <= LIMITS.capital[1] ? undefined : 'From ₹10,000 to ₹10 crore.',
  };
  const none = allowance?.remaining === 0;
  const ready = !!name && !!chosen && !!range && !wrong.risk && !wrong.capital && !busy && !none;
  const run = () => { if (ready) onRun(requestOf({ strategyId: chosen.id, symbol: name.symbol, timeframe, ...range, risk: r, capital: c, charges })); };

  if (names.length === 0) return <p className="text-[13px] text-muted">No past candles are stored on this server yet, so nothing can be tested. They are collected after the market closes.</p>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); run(); }} className="flex flex-col gap-3.5">
      <h2 className="text-[14px] font-semibold">The rule</h2>
      <Field label="Strategy">{(p) => <SelectInput {...p} value={chosen?.id ?? ''} onChange={(e) => setStrategy(e.target.value)}>{usable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectInput>}</Field>
      <Field label="Stock or index" error={wrong.symbol} hint={name && name.name !== name.symbol ? name.name : undefined}>
        {(p) => <><TextInput {...p} list={list} autoComplete="off" spellCheck={false} maxLength={40} value={symbol ?? typed} onChange={(e) => setSymbol(e.target.value.toUpperCase())} /><datalist id={list}>{[...names].sort((a, b) => Number(own.includes(b.symbol)) - Number(own.includes(a.symbol))).map((n) => <option key={n.symbol} value={n.symbol}>{n.name}</option>)}</datalist></>}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="From">{(p) => <TextInput {...p} type="date" value={range?.from ?? ''} min={span?.from} max={span?.to} disabled={!span} onChange={(e) => setDays((d) => ({ ...d, from: e.target.value }))} />}</Field>
        <Field label="To">{(p) => <TextInput {...p} type="date" value={range?.to ?? ''} min={range?.from} max={span?.to} disabled={!span} onChange={(e) => setDays((d) => ({ ...d, to: e.target.value }))} />}</Field>
        <Field label="Candles">{(p) => <SelectInput {...p} value={timeframe} onChange={(e) => setFrame(e.target.value as '1d' | '15m')}><option value="1d" disabled={!name?.day}>Daily</option><option value="15m" disabled={!name?.m15}>{name && !name.m15 ? '15 minutes, not stored' : '15 minutes'}</option></SelectInput>}</Field>
        <Field label="Risk per trade, %" error={wrong.risk}>{(p) => <TextInput {...p} inputMode="decimal" value={risk} onChange={(e) => setRisk(e.target.value)} />}</Field>
      </div>
      <Field label="Paper money to start with, ₹" error={wrong.capital}>{(p) => <TextInput {...p} inputMode="numeric" value={capital} onChange={(e) => setCapital(e.target.value.replace(/[^\d]/g, ''))} />}</Field>
      <label className="flex min-h-[44px] items-center justify-between border-b border-border">Include charges<input type="checkbox" checked={charges} onChange={(e) => setCharges(e.target.checked)} className="h-5 w-5 accent-[var(--fill)]" /></label>
      <Button type="submit" disabled={!ready} className="w-full">{busy ? 'Starting…' : 'Run the test'}</Button>
      {error && <p role="alert" className="text-[13px] text-down-text">{error}</p>}
      <p className="text-[12px] text-muted" role="status">{allowance && (none ? <>Today&apos;s {allowance.limit} tests are used. There are new ones after midnight. <UiLink href="/intelligence/plans" className="text-accent hover:underline">See the plans</UiLink></> : `${allowance.used} of ${allowance.limit} tests used today.`)}</p>
      <p className="text-[12px] leading-5 text-muted">
        {timeframe === '1d' ? 'A signal is known when a day has ended, so the test buys at the next open. It leaves at the stop, at twice the risk, or after 20 sessions. It never sells first.' : 'A signal is filled at the next candle. Everything is closed by the end of the day.'} The stop is the far end of the signal candle.
      </p>
      <p className="text-[12px] text-muted">Past results do not say what happens next. You can <UiLink href="/learning/strategies" className="text-accent hover:underline">read the strategies</UiLink>.</p>
    </form>
  );
}
