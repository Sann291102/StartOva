'use client';

import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Change, DataTable, Field, Section, SelectInput, Skeleton, TextInput, Toggle, UiLink, Unavailable } from '@startova/ui';
import { KINDS, LINE_KINDS, changeAlert, createAlert, deleteAlert, fetchAlerts, isLine, readValue, ruleText, shortTime, type AlertKind, type PriceAlert } from '@/lib/alerts';
import { ApiError } from '@/lib/api';
import { fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { qk } from '@/lib/query/keys';

const said = (err: unknown) => (err instanceof ApiError && err.status !== 500 && err.message ? err.message : 'No answer arrived. Look at the list before you try again.');
const stateOf = (a: PriceAlert) => (a.state === 'SENT' ? `Sent ${a.sentAt ? shortTime(a.sentAt) : ''}` : a.state === 'PAUSED' ? 'Paused' : 'On');

/** The price alerts of the person, and the form that makes or changes one (board "Alerts-Rules"). The value is always typed. */
export function MyAlerts() {
  const [params, set] = useAddress();
  const { quotes, stocks, etfs, commodities } = usePrices();
  const prices = useMemo(() => new Map([...(quotes ?? []), ...(stocks ?? []), ...(etfs ?? []), ...(commodities ?? [])].map((q) => [q.symbol, q])), [quotes, stocks, etfs, commodities]);
  const list = useQuery({ queryKey: qk.alerts(), queryFn: fetchAlerts });
  const [editing, setEditing] = useState<string | null>(null);
  const edited = list.data?.alerts.find((a) => a.id === editing) ?? null;
  const asked = params.get('symbol')?.toUpperCase().slice(0, 40) ?? '';

  return (
    <div className="grid gap-x-8 gap-y-6 pt-4 min-[1000px]:grid-cols-[minmax(0,1fr)_330px]">
      <Section title="My alerts" divider={false} meta={list.data && `${list.data.used} of ${list.data.limit} used`} className="max-[1000px]:order-2">
        {list.isError && !list.data ? <Unavailable reason="Your alerts cannot be loaded right now." onRetry={() => void list.refetch()} busy={list.isFetching} /> : !list.data ? <Skeleton className="h-[120px] w-full" /> : (
          <DataTable caption="My alerts" rows={list.data.alerts} rowKey={(a) => a.id} selectedKey={editing} empty={<span className="text-[13px] text-muted">None yet. Make one and you get a message when the price is there.</span>} columns={[
            { key: 'stock', label: 'Stock', cell: (a) => <UiLink href={`/trade?symbol=${encodeURIComponent(a.symbol)}`} className="font-semibold hover:underline">{a.symbol}</UiLink> },
            { key: 'rule', label: 'Tell me when', align: 'left', cell: ruleText },
            { key: 'now', label: 'Now', hideOnPhone: true, cell: (a) => { const q = prices.get(a.symbol); return a.kind === 'MOVE' ? <Change value={q?.changePct} /> : q?.ltp != null ? fmt(q.ltp) : <span className="text-muted">No price</span>; } },
            { key: 'state', label: 'State', align: 'left', cell: (a) => <span title={a.sentValue ? `At ${a.sentValue}` : undefined} className={a.state === 'ACTIVE' ? undefined : 'text-muted'}>{stateOf(a)}</span> },
            { key: 'edit', label: <span className="sr-only">Action</span>, cell: (a) => <button type="button" aria-label={`Edit the alert on ${a.symbol}`} onClick={() => setEditing(a.id)} className="min-h-[24px] rounded-tag px-1 text-[12px] text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">Edit</button> },
          ]} />
        )}
      </Section>
      <Form key={edited?.id ?? `new ${asked}`} alert={edited} symbol={asked} symbols={Array.from(prices.keys())} priceOf={(s) => prices.get(s)?.ltp ?? null} full={!!list.data && list.data.used >= list.data.limit} onDone={() => { setEditing(null); if (asked) set({ symbol: null }); }} />
    </div>
  );
}

function Form({ alert, symbol: first, symbols, priceOf, full, onDone }: { alert: PriceAlert | null; symbol: string; symbols: string[]; priceOf: (s: string) => number | null; full: boolean; onDone: () => void }) {
  const client = useQueryClient();
  const [symbol, setSymbol] = useState(alert?.symbol ?? first);
  const [kind, setKind] = useState<AlertKind>(alert?.kind ?? 'ABOVE');
  const [typed, setTyped] = useState(alert ? String(alert.value) : '');
  const [byEmail, setByEmail] = useState(alert?.byEmail ?? false);
  const [made, setMade] = useState<string | null>(null);
  const value = readValue(typed);
  const line = !!alert && isLine(alert.kind);
  const name = symbol.trim().toUpperCase();
  const price = priceOf(name);
  /** Set at the press itself: the second click of a double click comes before the page is drawn again. */
  const busy = useRef(false);
  const send = useMutation({
    mutationFn: (job: () => Promise<unknown>) => job(),
    onSettled: () => { busy.current = false; return client.invalidateQueries({ queryKey: qk.alerts() }); },
  });
  const run = (job: () => Promise<unknown>, after?: () => void) => {
    if (busy.current) return;
    busy.current = true;
    send.mutate(job, { onSuccess: after ?? onDone });
  };
  function submit(e: FormEvent) {
    e.preventDefault();
    if (value === null || !name) return;
    if (alert) run(() => changeAlert(alert.id, { kind, byEmail, ...(line ? {} : { value }), ...(alert.state === 'SENT' ? { paused: false } : {}) }));
    else run(() => createAlert({ symbol: name, kind, value, byEmail }), () => { setMade(name); setTyped(''); });
  }
  return (
    <Section title={alert ? `Change the alert on ${alert.symbol}` : 'New alert'} divider={false}>
      <form onSubmit={submit} onChange={() => { setMade(null); send.reset(); }} className="flex flex-col gap-3">
        {!alert && (
          <Field label="Stock or index" hint={price !== null ? `Now ${fmt(price)}` : undefined}>
            {(c) => <TextInput {...c} list="alert-symbols" autoComplete="off" autoCapitalize="characters" maxLength={40} placeholder="Symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)} />}
          </Field>
        )}
        <datalist id="alert-symbols">{symbols.map((s) => <option key={s} value={s} />)}</datalist>
        <Field label="Tell me when">{(c) => <SelectInput {...c} value={kind} onChange={(e) => setKind(e.target.value as AlertKind)}>{(line ? LINE_KINDS : KINDS).map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</SelectInput>}</Field>
        {line ? <p className="text-[13px] text-muted">The line you drew stands at {fmt(alert.lineNow ?? alert.value)} now. To move it, delete this alert and draw the line again on the chart.</p> : <Field label={kind === 'MOVE' ? 'Percent' : 'Price'} error={typed !== '' && value === null ? 'Type a number with at most two decimals.' : undefined}>
          {(c) => <TextInput {...c} inputMode="decimal" autoComplete="off" maxLength={14} value={typed} onChange={(e) => setTyped(e.target.value)} className="tabular-nums" />}
        </Field>}
        <Toggle label="Also by email" hint="To your confirmed address. In StartOva you always get it." checked={byEmail} onChange={setByEmail} />
        <Button type="submit" disabled={send.isPending || value === null || !name || (!alert && full)}>{send.isPending ? 'Saving…' : alert ? (alert.state === 'SENT' ? 'Save and turn on again' : 'Save') : 'Create alert'}</Button>
        {!alert && full && <p className="text-[12px] text-muted">All your alerts are in use. Delete one, or <UiLink href="/intelligence/plans" className="text-accent hover:underline">see plans</UiLink>.</p>}
        {alert && (
          <div className="flex flex-wrap gap-2">
            {alert.state !== 'SENT' && <Button variant="outline" disabled={send.isPending} onClick={() => run(() => changeAlert(alert.id, { paused: alert.state === 'ACTIVE' }))}>{alert.state === 'ACTIVE' ? 'Pause' : 'Turn on'}</Button>}
            <Button variant="danger" disabled={send.isPending} onClick={() => run(() => deleteAlert(alert.id))}>Delete</Button>
            <Button variant="outline" disabled={send.isPending} onClick={onDone}>Leave it</Button>
          </div>
        )}
        {send.isError && <p role="alert" className="text-[13px] text-down-text">{said(send.error)}</p>}
        {made && <p role="status" className="text-[13px] text-up-text">The alert on {made} is on.</p>}
        <p className="text-[12px] text-muted">It is sent once. An alert says what happened. It never says what to do about it.</p>
      </form>
    </Section>
  );
}
