'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button, Change, ConfirmAction, DataTable, Dialog, Field, SegmentedControl, SelectInput, Skeleton, TextInput, UiLink, Unavailable, buttonClasses, type DataColumn } from '@startova/ui';
import { saveCsv } from '@/lib/csv';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { contractHref, contractName, contractText } from '@/lib/markets/contracts';
import { known } from '@/lib/markets/stocks';
import { useFreshness } from '@/lib/markets/useFreshness';
import { useSectors } from '@/lib/query/useSectors';
import { useChangeWatchlists, useWatchlists, type WatchlistItem } from '@/lib/query/useWatchlists';
import { FO_STOCK_UNIVERSE } from '@/lib/reference/foUniverse';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useHydrateTradeBasket, useTradeBasketStore } from '@/lib/store/tradeBasketStore';
import { StockName } from './StockName';

/** Board "Watchlists". Home and Trade read the same lists. */
export function MarketsWatchlists() {
  const [params, set] = useAddress();
  const { data, isPending, isError, error, refetch, isFetching } = useWatchlists();
  const change = useChangeWatchlists();
  const { quotes, stocks, etfs, commodities } = usePrices();
  const { sectorOf } = useSectors();
  const fresh = useFreshness();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [symbol, setSymbol] = useState('');
  const [wrong, setWrong] = useState<string | null>(null);
  const [asking, setAsking] = useState<'new' | 'rename' | 'delete' | 'move' | null>(null);
  const [text, setText] = useState('');

  /** What can be added, by symbol. */
  const names = useMemo(() => {
    const all = new Map<string, { name: string; quote?: DhanLiveQuote }>(FO_STOCK_UNIVERSE.map((s) => [s.symbol, { name: s.name }]));
    for (const q of [...(quotes ?? []), ...(stocks ?? []), ...(etfs ?? []), ...(commodities ?? [])]) all.set(q.symbol, { name: all.get(q.symbol)?.name ?? q.displayName, quote: q });
    return all;
  }, [quotes, stocks, etfs, commodities]);

  if (isPending) return <Skeleton className="h-[360px] w-full" />;
  if (isError || !data) return <Unavailable reason="Your lists cannot be loaded right now." detail={error?.message} onRetry={() => void refetch()} busy={isFetching} />;
  const list = data.lists.find((l) => l.id === params.get('list')) ?? data.lists[0]!;
  const others = data.lists.filter((l) => l.id !== list.id);
  const chosen = list.items.filter((i) => picked.has(i.id)).map((i) => i.id);
  const quoteOf = (i: WatchlistItem) => (i.contract ? undefined : names.get(i.symbol)?.quote);
  const ask = (what: NonNullable<typeof asking>) => {
    change.reset();
    setText(what === 'rename' ? list.name : what === 'move' ? (others[0]?.id ?? '') : '');
    setAsking(what);
  };
  const done = { onSuccess: () => { setAsking(null); setPicked(new Set()); } };

  function add(e: FormEvent) {
    e.preventDefault();
    const wanted = symbol.trim().toUpperCase();
    if (!wanted) return;
    const found = names.has(wanted) ? wanted : Array.from(names).find(([, v]) => v.name.toUpperCase() === wanted)?.[0];
    if (!found) return setWrong(`StartOva does not know “${symbol.trim()}”. Choose one of the names it offers.`);
    if (list.items.some((i) => i.symbol === found && !i.contract)) return setWrong(`${found} is already on this list.`);
    setWrong(null);
    change.mutate({ do: 'add', id: list.id, items: [{ symbol: found, name: names.get(found)!.name }] }, { onSuccess: () => setSymbol('') });
  }

  const columns: DataColumn<WatchlistItem>[] = [
    {
      key: 'stock', label: 'Stock', align: 'left', sortBy: (i) => i.symbol + i.contract,
      cell: (i) => (
        <span className="flex items-center gap-2.5">
          <input type="checkbox" aria-label={`Choose ${i.contract ? contractName(i.symbol, i.contract) : i.symbol}`} checked={picked.has(i.id)} onChange={(e) => setPicked((now) => { const next = new Set(now); if (e.target.checked) next.add(i.id); else next.delete(i.id); return next; })} className="h-4 w-4 accent-[var(--fill)]" />
          {i.contract ? <UiLink href={contractHref(i.symbol, i.contract)} className="font-semibold hover:text-accent hover:underline">{contractName(i.symbol, i.contract)}</UiLink> : <StockName symbol={i.symbol} quote={quoteOf(i)} sector={sectorOf[i.symbol] ?? i.name} fresh={fresh} />}
        </span>
      ),
    },
    { key: 'sector', label: 'Sector', align: 'left', hideOnPhone: true, sortBy: (i) => sectorOf[i.symbol], cell: (i) => (i.contract ? 'Option' : (sectorOf[i.symbol] ?? '–')) },
    { key: 'price', label: 'Price', sortBy: (i) => quoteOf(i)?.ltp, cell: (i) => { const p = quoteOf(i)?.ltp; return known(p) ? fmt(p) : i.contract ? 'On its chart' : 'No price'; } },
    { key: 'day', label: 'Day', sortBy: (i) => quoteOf(i)?.changePct, cell: (i) => <Change value={quoteOf(i)?.changePct} /> },
    { key: 'range', label: 'Day range', hideOnPhone: true, cell: (i) => { const q = quoteOf(i); return known(q?.low) && known(q?.high) ? `${fmt(q.low)} to ${fmt(q.high)}` : '–'; } },
  ];
  const problem = change.isError && !asking ? change.error.message : wrong;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5">
        <SegmentedControl label="Your lists" value={list.id} onChange={(id) => { setPicked(new Set()); set({ list: id }, true); }} options={data.lists.map((l) => ({ value: l.id, label: l.name }))} />
        <Button variant="outline" disabled={data.lists.length >= data.limits.lists} title={data.lists.length >= data.limits.lists ? `You can have ${data.limits.lists} lists.` : undefined} onClick={() => ask('new')}>New list</Button>
        <Button variant="outline" onClick={() => ask('rename')}>Rename</Button>
        {others.length > 0 && <Button variant="danger" onClick={() => ask('delete')}>Delete list</Button>}
      </div>
      <form onSubmit={add} className="flex flex-wrap items-start gap-2 py-3">
        <div className="w-full max-w-[396px]">
          <TextInput aria-label="Add a symbol" aria-invalid={problem ? true : undefined} aria-describedby={problem ? 'add-problem' : undefined} list="known-symbols" placeholder="Add a symbol, for example RELIANCE" value={symbol} maxLength={60} autoComplete="off" onChange={(e) => { setSymbol(e.target.value); setWrong(null); }} />
          <datalist id="known-symbols">{symbol.trim() && Array.from(names).filter(([s, v]) => s.startsWith(symbol.trim().toUpperCase()) || v.name.toLowerCase().includes(symbol.trim().toLowerCase())).slice(0, 20).map(([s, v]) => <option key={s} value={s}>{v.name}</option>)}</datalist>
        </div>
        <Button type="submit" disabled={change.isPending} className="!min-h-[38px]">Add</Button>
        {problem && <p id="add-problem" role="alert" className="basis-full text-[13px] text-down-text">{problem}</p>}
      </form>
      <FromThisBrowser />

      {list.items.length === 0 ? (
        <Unavailable reason="This list is empty." detail="Add a stock above, or press “Add to watchlist” beside any stock." />
      ) : (
        <>
          <DataTable caption={list.name} columns={columns} rows={list.items} rowKey={(i) => i.id} />
          <div className="flex flex-wrap items-center gap-2 pt-3">
            {others.length > 0 && <Button variant="outline" disabled={chosen.length === 0} onClick={() => ask('move')}>Move selected</Button>}
            <Button variant="outline" disabled={chosen.length === 0 || change.isPending} onClick={() => change.mutate({ do: 'remove', id: list.id, itemIds: chosen }, done)}>Remove selected</Button>
            <UiLink href={`/markets/map?list=${list.id}`} className={buttonClasses({ variant: 'outline' })}>Open as map</UiLink>
            <Button variant="outline" onClick={() => saveCsv(`startova-${list.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'list'}`, ['Stock', 'Name', 'Contract', 'Sector', 'Price', 'Day %', 'Day low', 'Day high'], list.items.map((i) => { const q = quoteOf(i); return [i.symbol, i.name, i.contract, sectorOf[i.symbol], q?.ltp, q?.changePct, q?.low, q?.high]; }))}>Export</Button>
            <span className="text-[12px] text-muted">{list.items.length} of {data.limits.items} names</span>
          </div>
        </>
      )}

      <Dialog open={asking === 'new' || asking === 'rename'} title={asking === 'new' ? 'New list' : `Rename “${list.name}”`} busy={change.isPending} onClose={() => setAsking(null)}
        actions={<><Button disabled={!text.trim() || change.isPending} onClick={() => name()}>{asking === 'new' ? 'Make list' : 'Rename'}</Button><Button variant="outline" onClick={() => setAsking(null)}>Not now</Button></>}>
        <Field label="Name" error={change.error?.message}>{(p) => <TextInput {...p} autoFocus value={text} maxLength={40} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) name(); }} />}</Field>
      </Dialog>
      <Dialog open={asking === 'move'} title={`Move ${chosen.length === 1 ? '1 name' : `${chosen.length} names`}`} busy={change.isPending} onClose={() => setAsking(null)}
        actions={<><Button disabled={!text || change.isPending} onClick={() => change.mutate({ do: 'move', id: list.id, itemIds: chosen, to: text }, done)}>Move</Button><Button variant="outline" onClick={() => setAsking(null)}>Not now</Button></>}>
        <Field label="To the list" error={change.error?.message}>{(p) => <SelectInput {...p} value={text} onChange={(e) => setText(e.target.value)}>{others.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</SelectInput>}</Field>
      </Dialog>
      <ConfirmAction open={asking === 'delete'} title={`Delete “${list.name}”?`} effect={list.items.length === 0 ? 'The list is empty.' : `The list goes with its ${list.items.length === 1 ? '1 name' : `${list.items.length} names`}. Your paper positions stay as they are.`} action="Delete list" stay="Keep it" busy={change.isPending} error={change.error?.message} onConfirm={() => change.mutate({ do: 'delete', id: list.id }, { onSuccess: () => { done.onSuccess(); set({ list: null }); } })} onClose={() => setAsking(null)} />
    </>
  );

  function name() {
    if (asking === 'rename') return change.mutate({ do: 'rename', id: list.id, name: text }, done);
    const before = new Set(data!.lists.map((l) => l.id));
    change.mutate({ do: 'create', name: text }, { onSuccess: (all) => { done.onSuccess(); set({ list: all.lists.find((l) => !before.has(l.id))?.id }, true); } });
  }
}

/**
 * Option contracts an earlier version kept only in this browser. The browser
 * cannot say whose they are, so they are copied only when the person says so.
 */
const NOT_MINE = 'startova-old-contracts-not-mine';
function FromThisBrowser() {
  useHydrateTradeBasket();
  const contracts = useTradeBasketStore((s) => s.watchlist);
  const me = useSessionStore((s) => s.user?.id ?? null);
  const { data } = useWatchlists();
  const change = useChangeWatchlists();
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  useEffect(() => { try { setHiddenFor(localStorage.getItem(NOT_MINE)); } catch { /* asked again next time */ } }, []);
  if (contracts.length === 0 || !data || !me || hiddenFor === me) return null;
  // Only hidden for this person: they may be somebody else's, and this is the only copy.
  const hide = () => { setHiddenFor(me); try { localStorage.setItem(NOT_MINE, me); } catch { /* asked again next time */ } };
  const some = contracts.slice(0, 50);
  const n = contracts.length === 1 ? '1 option contract' : `${contracts.length} option contracts`;
  const add = () => change.mutate(
    { do: 'add', id: data.lists[0]!.id, items: some.map((c) => ({ symbol: c.underlying, contract: contractText({ ...c, expiry: c.expiryLabel }) })) },
    { onSuccess: () => useTradeBasketStore.setState((now) => ({ watchlist: now.watchlist.filter((c) => !some.includes(c)) })) },
  );
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2.5 rounded-control border border-border2 bg-card px-3 py-2 text-[13px]">
      <p className="mr-auto">This browser holds {n} from an older list.{change.isError && <span role="alert" className="text-down-text"> {change.error.message}</span>}</p>
      <Button size="sm" disabled={change.isPending} onClick={add}>Add {some.length < contracts.length ? `the first ${some.length} ` : ''}to “{data.lists[0]!.name}”</Button>
      <Button size="sm" variant="outline" onClick={hide}>They are not mine</Button>
    </div>
  );
}
