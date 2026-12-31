'use client';

import { useEffect, useState } from 'react';
import { Button, Dialog, SelectInput, Skeleton, Tag, TextInput, cn } from '@startova/ui';
import { useFootprintCoverage, useFootprintSearch, useOpenFootprint, type FootprintMinutes, type FootprintStand } from '@/lib/intelligence/footprint/api';
import { STATE_WORDS, expiryText, instrumentTitle } from '@/lib/intelligence/footprint/open';

const TABS = [['OPTION', 'Options'], ['FUTURE', 'Futures'], ['SHARE', 'Shares'], ['COVERAGE', 'Coverage']] as const;
type Tab = (typeof TABS)[number][0];
const NONE = { underlying: '', expiry: '', strike: '', side: '' };
const HINT: Record<Tab, string> = {
  OPTION: 'Underlying, day, strike, call or put: BANKNIFTY 25 Jan 62,300',
  FUTURE: 'Index or stock: NIFTY, RELIANCE',
  SHARE: 'Name or symbol: HDFCBANK',
  COVERAGE: 'Name, symbol, expiry or strike',
};

/**
 * Chooses the instrument of one chart from everything there is, not only from what is
 * collected now. A contract that is not collected starts with the press; one that cannot
 * be says why.
 */
export function InstrumentPicker({ open, current, minutes, onClose, onPick }: { open: boolean; current: string | null; minutes: FootprintMinutes; onClose: () => void; onPick: (key: string) => void }) {
  const [tab, setTab] = useState<Tab>('OPTION');
  const [text, setText] = useState('');
  const [words, setWords] = useState('');
  const [choice, setChoice] = useState(NONE);
  const start = useOpenFootprint();
  const { reset } = start;
  useEffect(() => { if (open) { setText(''); setWords(''); setChoice(NONE); reset(); } }, [open, reset]);
  useEffect(() => { const t = setTimeout(() => setWords(text.trim()), 250); return () => clearTimeout(t); }, [text]);

  const options = tab === 'OPTION';
  const found = useFootprintSearch({ kind: tab === 'COVERAGE' ? 'OPTION' : tab, q: words, ...(options ? choice : {}) }, open && tab !== 'COVERAGE');
  const coverage = useFootprintCoverage({ q: words || undefined, limit: 50 }, open && tab === 'COVERAGE');
  const pick = (i: FootprintStand) => {
    if (i.collected) { onPick(i.key); return; }
    if (!i.canStart || start.isPending) return;
    start.mutate({ key: i.key, time: minutes === 60 ? '1H' : `${minutes}m` as const }, { onSuccess: (o) => { if (o.collected) onPick(o.key); } });
  };
  const refused = start.data && !start.data.collected ? start.data.coverageReason : start.isError ? start.error.message : null;
  const items = found.data?.items ?? [];
  const select = (label: string, value: string, change: (v: string) => void, all: string, list: ReadonlyArray<{ value: string; label: string }>, off = false) => (
    <SelectInput aria-label={label} value={value} disabled={off} onChange={(e) => change(e.target.value)}>
      <option value="">{all}</option>
      {list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </SelectInput>
  );

  return (
    <Dialog open={open} title="Choose an instrument" onClose={onClose} className="!w-[min(calc(100vw-24px),680px)]">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Instrument category">
        {TABS.map(([id, label]) => <Button key={id} variant={tab === id ? 'primary' : 'outline'} size="sm" role="tab" aria-selected={tab === id} onClick={() => { setTab(id); reset(); }}>{label}</Button>)}
      </div>
      <TextInput aria-label="Search instruments" placeholder={HINT[tab]} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      {options && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {select('Underlying', choice.underlying, (underlying) => setChoice({ ...NONE, underlying, side: choice.side }), 'All underlyings', (found.data?.underlyings ?? []).map((u) => ({ value: u, label: u })))}
          {select('Expiry', choice.expiry, (expiry) => setChoice({ ...choice, expiry, strike: '' }), 'All expiries', (found.data?.expiries ?? []).map((e) => ({ value: e, label: expiryText(e) })), !choice.underlying)}
          {select('Strike', choice.strike, (strike) => setChoice({ ...choice, strike }), 'All strikes', (found.data?.strikes ?? []).map((s) => ({ value: String(s), label: s.toLocaleString('en-IN') })), !choice.expiry)}
          {select('Option side', choice.side, (side) => setChoice({ ...choice, side }), 'Calls and puts', [{ value: 'CE', label: 'Calls (CE)' }, { value: 'PE', label: 'Puts (PE)' }])}
        </div>
      )}
      {refused && <p role="alert" className="rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber" data-testid="fp-refused">{refused}</p>}

      {tab === 'COVERAGE' ? (
        <div className="max-h-[340px] space-y-2 overflow-auto text-[13px]" data-testid="fp-coverage">
          {coverage.isPending && <Skeleton className="h-24 w-full" />}
          {coverage.data && (
            <>
              <div className="grid grid-cols-2 gap-2 rounded-control border border-border px-2.5 py-2 text-[12px]">
                <span>Collected: <b>{coverage.data.totals.subscribed}</b> of {coverage.data.budget.usable} places</span>
                <span>Recording now: <b>{coverage.data.totals.byState.RECORDING ?? 0}</b></span>
                <span>Wanted, no room: <b>{coverage.data.totals.excluded}</b></span>
                <span>Not available: <b>{coverage.data.totals.unavailable}</b></span>
              </div>
              <ul className="divide-y divide-border">
                {coverage.data.items.map((i) => (
                  <li key={i.key} className="flex flex-col gap-0.5 py-2">
                    <span className="flex items-center gap-2"><b className="truncate">{instrumentTitle(i)}</b><Tag>{i.exchange.slice(0, 3)}</Tag><Tag tone={STATE_WORDS[i.coverageState].tone} className="ml-auto">{STATE_WORDS[i.coverageState].word}</Tag></span>
                    <span className="text-[12px] text-muted">{i.coverageReason}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {coverage.isError && <p className="text-muted">What is collected cannot be read right now.</p>}
        </div>
      ) : (
        <div className="max-h-[320px] overflow-auto" aria-busy={found.isFetching}>
          {found.isPending ? <Skeleton className="h-24 w-full" /> : found.isError ? <p role="alert" className="text-[13px]">The instruments cannot be searched right now. <button type="button" className="text-accent underline" onClick={() => void found.refetch()}>Try again</button></p> : (
            <ul data-testid="fp-found">
              {items.map((i) => {
                const starting = start.isPending && start.variables?.key === i.key, state = STATE_WORDS[i.coverageState];
                return (
                  <li key={i.key}>
                    <button type="button" data-key={i.key} aria-current={i.key === current ? 'true' : undefined} disabled={(!i.collected && !i.canStart) || start.isPending} onClick={() => pick(i)} className={cn('flex min-h-[44px] w-full items-center gap-2.5 border-b border-border px-1 py-1 text-left hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed', i.key === current && 'font-semibold text-accent')}>
                      <span className="min-w-0 flex-1">
                        <b className="block truncate">{instrumentTitle(i)}</b>
                        <span className="block truncate text-[12px] text-muted">{starting ? 'Asking for it…' : i.collected ? i.name : i.canStart ? 'Not collected now. Press to start it.' : i.coverageReason}</span>
                      </span>
                      <Tag tone={state.tone}>{state.word}</Tag>
                      <Tag>{i.exchange.slice(0, 3)}</Tag>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {found.data && items.length === 0 && <p className="py-2 text-[13px] text-muted" data-testid="fp-none">{words || choice.underlying ? 'No instrument fits. A strike or an expiry may not be listed by the exchange.' : 'Nothing of this kind is collected yet. Type a name to find one.'}</p>}
          {found.data && found.data.matched > items.length && <p className="py-2 text-[12px] text-muted">{items.length} of {found.data.matched.toLocaleString('en-IN')} are shown. More words make the list shorter.</p>}
        </div>
      )}
    </Dialog>
  );
}
