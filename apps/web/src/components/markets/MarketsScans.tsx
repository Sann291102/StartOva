'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Change, ConfirmAction, DataTable, Dialog, Field, SectorMapKey, SegmentedControl, SelectInput, Skeleton, TextInput, TileMap, UiLink, Unavailable, buttonClasses, type DataColumn } from '@startova/ui';
import { api } from '@/lib/api';
import { bySector } from './MarketsMap';
import { saveCsv } from '@/lib/csv';
import { fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePhone } from '@/lib/hooks/usePhone';
import { usePrices } from '@/lib/hooks/usePrices';
import { AVERAGES, FIGURES, READY, inWords, readConditions, writeConditions, type ScanConditions } from '@/lib/markets/scans';
import { useFreshness } from '@/lib/markets/useFreshness';
import { qk } from '@/lib/query/keys';
import { useDaily } from '@/lib/query/useDaily';
import { useSectors } from '@/lib/query/useSectors';
import { useChangeWatchlists, useWatchlists } from '@/lib/query/useWatchlists';
import { useSessionStore } from '@/lib/store/sessionStore';
import { DayLine } from './DayLine';
import { StockName } from './StockName';

interface ScanRow {
  symbol: string;
  name: string;
  sector: string | null;
  price: number;
  changePct: number | null;
  valueCr: number | null;
  gapPct: number | null;
  rangePct: number | null;
  vs50Pct: number | null;
  vs200Pct: number | null;
  rsi: number | null;
  belowHighPct: number | null;
  aboveLowPct: number | null;
  volumeTimes: number | null;
}
const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' });
type Saved = { scans: Array<{ id: string; name: string; conditions: ScanConditions }>; max: number };

/** Board "Markets-Scans". The server searches; the page only asks and shows. */
export function MarketsScans() {
  const [params, set] = useAddress();
  const phone = usePhone();
  const client = useQueryClient();
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const fresh = useFreshness();
  const { stocks } = usePrices();
  const { sectorOf } = useSectors();
  const lists = useWatchlists().data;
  const change = useChangeWatchlists();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [to, setTo] = useState('');

  const conditions = readConditions(params);
  const { names, has, day } = useDaily();
  const count = ['sector', 'list', ...FIGURES.map((f) => f.key), ...AVERAGES.map((a) => a.key)].filter((k) => params.get(k)).length;
  const show = ['map', 'technical'].find((v) => v === params.get('show')) ?? 'table';
  const asMap = show === 'map';
  const scan = useQuery({
    queryKey: qk.markets.scan(conditions),
    queryFn: () => api('/markets/scan', { method: 'POST', body: JSON.stringify(conditions) }) as Promise<{ of: number; rows: ScanRow[] }>,
    enabled: signedIn,
    refetchInterval: 15_000,
    placeholderData: (before) => before,
  });
  const saved = useQuery({ queryKey: qk.markets.savedScans(), queryFn: () => api('/markets/saved-scans') as Promise<Saved>, enabled: signedIn });
  const keep = (answer: Saved) => client.setQueryData(qk.markets.savedScans(), answer);
  const save = useMutation({ mutationFn: () => api('/markets/saved-scans', { method: 'POST', body: JSON.stringify({ name, conditions }) }) as Promise<Saved>, onSuccess: (a) => { keep(a); setNaming(false); } });
  const remove = useMutation({ mutationFn: (id: string) => api(`/markets/saved-scans/${id}`, { method: 'DELETE' }) as Promise<Saved>, onSuccess: (a) => { keep(a); setDeleting(false); } });

  const now = JSON.stringify(writeConditions(conditions));
  const mine = saved.data?.scans.find((s) => JSON.stringify(writeConditions(s.conditions)) === now);
  const ready = READY.findIndex((r) => JSON.stringify(writeConditions(readConditions(new URLSearchParams(r.is as Record<string, string>)))) === now);
  const quotes = useMemo(() => new Map((stocks ?? []).map((q) => [q.symbol, q])), [stocks]);
  const sectors = useMemo(() => Array.from(new Set(Object.values(sectorOf))).sort(), [sectorOf]);
  const rows = scan.data?.rows ?? [];
  const old = scan.isError ? null : scan.data;
  /** The rows are still those of the conditions before. */
  const behind = scan.isPlaceholderData;

  const columns: DataColumn<ScanRow>[] = [
    { key: 'stock', label: 'Stock', align: 'left', sortBy: (r) => r.symbol, cell: (r) => <StockName symbol={r.symbol} quote={quotes.get(r.symbol)} sector={r.sector} fresh={fresh} /> },
    { key: 'sector', label: 'Sector', align: 'left', hideOnPhone: true, sortBy: (r) => r.sector, cell: (r) => r.sector ?? '–' },
    { key: 'price', label: 'Price', sortBy: (r) => r.price, cell: (r) => fmt(r.price) },
    { key: 'change', label: 'Change', sortBy: (r) => r.changePct, cell: (r) => <Change value={r.changePct} /> },
    { key: 'value', label: 'Value, Cr', hideOnPhone: true, sortBy: (r) => r.valueCr, cell: (r) => (r.valueCr === null ? '–' : fmt(r.valueCr)) },
    { key: 'gap', label: 'Gap at open', hideOnPhone: true, sortBy: (r) => r.gapPct, cell: (r) => <Change value={r.gapPct} /> },
    { key: 'range', label: "Place in day's range", hideOnPhone: true, sortBy: (r) => r.rangePct, cell: (r) => (r.rangePct === null ? '–' : `${Math.round(r.rangePct)}%`) },
  ];
  const times = (r: ScanRow) => (r.volumeTimes === null ? '–' : `${r.volumeTimes.toFixed(1)} times`);
  const history: DataColumn<ScanRow>[] = [
    { key: 'times', label: 'Vs usual', sortBy: (r) => r.volumeTimes, cell: times },
    { key: 'rsi', label: 'RSI', sortBy: (r) => r.rsi, cell: (r) => (r.rsi === null ? '–' : r.rsi.toFixed(1)) },
    { key: 'line', label: '30 days', align: 'left', hideOnPhone: true, cell: (r) => <DayLine closes={names[r.symbol]?.line} name={r.symbol} /> },
  ];
  const technical: DataColumn<ScanRow>[] = [
    ...columns.filter((c) => ['stock', 'price', 'change'].includes(c.key)), history[1]!,
    { key: 'vs50', label: 'From 50-day average', sortBy: (r) => r.vs50Pct, cell: (r) => <Change value={r.vs50Pct} /> },
    { key: 'vs200', label: 'From 200-day average', hideOnPhone: true, sortBy: (r) => r.vs200Pct, cell: (r) => <Change value={r.vs200Pct} /> },
    { key: 'high', label: 'Below 52-week high', hideOnPhone: true, sortBy: (r) => r.belowHighPct, cell: (r) => (r.belowHighPct === null ? '–' : `${r.belowHighPct.toFixed(1)}%`) },
    { key: 'low', label: 'Above 52-week low', hideOnPhone: true, sortBy: (r) => r.aboveLowPct, cell: (r) => (r.aboveLowPct === null ? '–' : `${r.aboveLowPct.toFixed(1)}%`) },
    history[0]!,
  ];
  const label = 'flex items-center justify-end gap-2.5 text-[12px] text-muted max-[760px]:justify-between';
  const small = '!min-h-[30px] !w-[150px] !py-1 !text-[13px] max-[760px]:!min-h-[44px] max-[760px]:!w-[190px]';
  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5">
        <SelectInput aria-label="My scans" value={mine?.id ?? ''} disabled={!saved.data?.scans.length} onChange={(e) => { const s = saved.data?.scans.find((x) => x.id === e.target.value); if (s) set(writeConditions(s.conditions), true); }} className="!w-[200px]">
          <option value="">{saved.data?.scans.length ? 'My scans' : 'No scans kept yet'}</option>
          {saved.data?.scans.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </SelectInput>
        <SelectInput aria-label="Ready scans" value={ready < 0 ? '' : ready} onChange={(e) => e.target.value && set({ ...writeConditions({}), ...READY[Number(e.target.value)]!.is }, true)} className="!w-[240px]">
          <option value="">Ready scans</option>
          {READY.map((r, i) => <option key={r.name} value={i}>{r.name}</option>)}
        </SelectInput>
        <Button variant="outline" disabled={count === 0} onClick={() => { save.reset(); setName(mine?.name ?? ''); setNaming(true); }}>Save scan</Button>
        {mine && <Button variant="outline" onClick={() => { remove.reset(); setDeleting(true); }}>Delete scan</Button>}
        {count > 0 && <Button variant="outline" onClick={() => set(writeConditions({}), true)}>Clear {count === 1 ? '1 filter' : `${count} filters`}</Button>}
      </div>

      <details open={!phone || undefined} className="group">
      <summary className="mt-3 flex min-h-[44px] cursor-pointer items-center text-[14px] text-accent min-[761px]:hidden">Conditions{count > 0 && `, ${count}`}</summary>
      <div role="search" aria-label="Conditions" className="my-3 grid grid-cols-[repeat(auto-fit,minmax(270px,1fr))] gap-x-6 gap-y-2 border-y border-border2 py-2.5">
        <label className={label}>Sector
          <SelectInput value={params.get('sector') ?? ''} onChange={(e) => set({ sector: e.target.value })} className={small}>
            <option value="">Any</option>
            {conditions.sector && !sectors.includes(conditions.sector) && <option>{conditions.sector}</option>}
            {sectors.map((s) => <option key={s}>{s}</option>)}
          </SelectInput>
        </label>
        {FIGURES.filter((f) => has || !('history' in f) || params.get(f.key)).map((f) => {
          const value = params.get(f.key) ?? '';
          return (
            <label key={f.key} className={label}>{f.label}
              <SelectInput value={value} onChange={(e) => set({ [f.key]: e.target.value })} className={small}>
                <option value="">Any</option>
                {value && !f.choices.some(([v]) => v === value) && <option value={value}>{inWords(value)}</option>}
                {f.choices.map(([v, words]) => <option key={v} value={v}>{words}</option>)}
              </SelectInput>
            </label>
          );
        })}
        {AVERAGES.filter((a) => has || params.get(a.key)).map((a) => (
          <label key={a.key} className={label}>{a.label}
            <SelectInput value={conditions[a.key] ?? ''} onChange={(e) => set({ [a.key]: e.target.value })} className={small}><option value="">Any</option><option value="above">Price above it</option><option value="below">Price below it</option></SelectInput>
          </label>
        ))}
        <label className={label}>My lists
          <SelectInput value={params.get('list') ?? ''} onChange={(e) => set({ list: e.target.value })} className={small}>
            <option value="">Any</option>
            {lists?.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </SelectInput>
        </label>
      </div>
      </details>

      <div className="flex flex-wrap items-center gap-2.5 pb-2">
        <SegmentedControl label="Show the result as" value={show} onChange={(v) => set({ show: v === 'table' ? null : v })} options={[{ value: 'table', label: 'Overview' }, ...(has ? [{ value: 'technical', label: 'Technical' }] : []), { value: 'map', label: 'Map' }]} />
        <b role="status" className="text-[13px]">{behind ? 'Searching…' : old ? `${old.rows.length} of ${old.of} match` : ''}</b>
        {rows.length > 0 && !scan.isError && !behind && (
          <span className="ml-auto flex flex-wrap gap-2.5">
            <Button variant="outline" onClick={() => { change.reset(); setTo(lists?.lists[0]?.id ?? ''); setAdding(true); }}>Add all to a list</Button>
            {rows.length > 1 && <UiLink href={`/research/compare?symbols=${rows.slice(0, 4).map((r) => encodeURIComponent(r.symbol)).join(',')}`} className={buttonClasses({ variant: 'outline' })}>Compare{rows.length > 4 ? ' the first 4' : ''}</UiLink>}
            <Button variant="outline" onClick={() => saveCsv('startova-scan', ['Stock', 'Name', 'Sector', 'Price', 'Change %', 'Value, crore', 'Gap at open %', "Place in day's range %", 'Volume against usual, times', 'RSI 14', 'From 50-day average %', 'From 200-day average %', 'Below 52-week high %', 'Above 52-week low %'], rows.map((r) => [r.symbol, r.name, r.sector, r.price, r.changePct, r.valueCr, r.gapPct, r.rangePct, r.volumeTimes, r.rsi, r.vs50Pct, r.vs200Pct, r.belowHighPct, r.aboveLowPct]))}>Export</Button>
          </span>
        )}
      </div>

      {scan.isError ? (
        <Unavailable reason={scan.error.message} onRetry={() => void scan.refetch()} busy={scan.isFetching} />
      ) : !old ? (
        <div role="status" aria-label="Searching" className="space-y-1.5">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-[26px] w-full" />)}</div>
      ) : rows.length === 0 ? (
        <Unavailable reason="No stock fits all of these conditions right now." detail="Prices move, so this can change during the day." />
      ) : asMap ? (
        <><SectorMapKey className="overflow-x-auto pb-3" /><TileMap label={`${rows.length} stocks of this scan by sector`} groups={bySector(rows.map((r) => ({ symbol: r.symbol, sector: r.sector, changePct: r.changePct, size: Math.max(r.valueCr ?? 0, 1) })))} onOpen={(s) => window.location.assign(`/trade?symbol=${encodeURIComponent(s)}`)} /></>
      ) : (
        <DataTable caption="Stocks that match" columns={show === 'technical' && has ? technical : has ? [...columns.filter((c) => c.key !== 'gap' && c.key !== 'range'), ...history] : columns} rows={rows} rowKey={(r) => r.symbol} maxHeight="max(360px, calc(100dvh - 420px))" className={behind ? 'opacity-55' : undefined} />
      )}
      <p className="pt-2.5 text-[12px] text-muted">A scan only describes. It has no buy or sell result. {day ? `Averages, RSI, 52 weeks and usual volume are from daily candles up to ${fmtDay(day)}. Volume of a running day is compared with whole days.` : 'Averages, RSI, 52-week ranges and usual volume appear when the server has collected the daily candles.'} Company-number filters are left out because there is no source for them.</p>

      <Dialog open={naming} title="Save scan" onClose={() => setNaming(false)} busy={save.isPending} actions={<><Button disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>{saved.data?.scans.some((s) => s.name === name.trim()) ? 'Replace scan' : 'Save scan'}</Button><Button variant="outline" onClick={() => setNaming(false)}>Not now</Button></>}>
        <Field label="Name" hint="The same name again replaces the scan." error={save.error?.message}>{(p) => <TextInput {...p} autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) save.mutate(); }} />}</Field>
      </Dialog>
      <ConfirmAction open={deleting} title={`Delete “${mine?.name ?? ''}”?`} effect="Only the kept conditions go. Your lists stay as they are." action="Delete scan" stay="Keep it" busy={remove.isPending} error={remove.error?.message} onConfirm={() => mine && remove.mutate(mine.id)} onClose={() => setDeleting(false)} />
      <Dialog open={adding} title={`Add ${rows.length} ${rows.length === 1 ? 'stock' : 'stocks'} to a list`} onClose={() => setAdding(false)} busy={change.isPending} actions={<><Button disabled={!to || change.isPending} onClick={() => change.mutate({ do: 'add', id: to, items: rows.slice(0, 100).map((r) => ({ symbol: r.symbol, name: r.name })) }, { onSuccess: () => setAdding(false) })}>Add</Button><Button variant="outline" onClick={() => setAdding(false)}>Not now</Button></>}>
        <Field label="List" hint={rows.length > (lists?.limits.items ?? 100) ? `A list holds ${lists?.limits.items} names, so make the scan smaller first.` : 'Stocks that are already on it stay once.'} error={change.error?.message}>{(p) => <SelectInput {...p} value={to} onChange={(e) => setTo(e.target.value)}>{lists?.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</SelectInput>}</Field>
      </Dialog>
    </>
  );
}
