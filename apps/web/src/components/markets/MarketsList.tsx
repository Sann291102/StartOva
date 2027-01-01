'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Change, DataTable, Dialog, Field, FilterBar, SegmentedControl, SelectInput, Skeleton, Toggle, UiLink, Unavailable, type DataColumn } from '@startova/ui';
import { saveCsv } from '@/lib/csv';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { CRYPTO_POLL_MS, FX_POLL_MS, fetchCryptoQuotes, fetchFxQuotes } from '@/lib/externalMarkets';
import { fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { usePhone } from '@/lib/hooks/usePhone';
import { SHORT_SECTORS } from '@/lib/markets/shortSectors';
import { eachOnce, known, valueCr } from '@/lib/markets/stocks';
import { useFreshness } from '@/lib/markets/useFreshness';
import { useSectors } from '@/lib/query/useSectors';
import { FO_STOCK_UNIVERSE } from '@/lib/reference/foUniverse';
import { COMMODITIES, SECTORS } from '@/lib/reference/instruments';
import { ALL_NSE_INDICES } from '@/lib/reference/nseIndices';
import { HISTORY_INDEX, indexHistoryCaption, indexHistoryOf } from '@/lib/markets/indexHistory';
import { useDaily } from '@/lib/query/useDaily';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { FilterText } from './FilterText';
import { MARKET_VIEWS } from './MarketsHead';
import { PairChart, type Pair } from './PairChart';
import { QuoteLines } from './QuoteLines';
import { StockName, tradeHref } from './StockName';

/** `?cat=` values. /crypto, /forex and Tara's destinations use them. */
const KINDS = [
  { value: 'indices', label: 'Indices' },
  { value: 'stocks', label: 'Stocks' },
  { value: 'etfs', label: 'ETFs' },
  { value: 'commodities', label: 'Commodities' },
  { value: 'forex', label: 'Forex' },
  { value: 'crypto', label: 'Crypto' },
] as const;
type Kind = (typeof KINDS)[number]['value'];

/** The feed's symbol of an index of the NSE file. Indices not named here have no live price. */
const FEED_INDEX: Record<string, string> = {
  'NIFTY 50': 'NIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  'NIFTY FINANCIAL SERVICES': 'FINNIFTY',
  'NIFTY MIDCAP SELECT': 'MIDCPNIFTY',
  'INDIA VIX': 'INDIAVIX',
  'NIFTY AUTO': 'NIFTY AUTO',
  'NIFTY FMCG': 'NIFTY FMCG',
  'NIFTY IT': 'NIFTYIT',
  'NIFTY MEDIA': 'NIFTY MEDIA',
  'NIFTY METAL': 'NIFTY METAL',
  'NIFTY PHARMA': 'NIFTY PHARMA',
  'NIFTY PSU BANK': 'NIFTY PSU BANK',
  'NIFTY REALTY': 'NIFTY REALTY',
};
/** Indices whose price Trade knows. */
const ON_TRADE = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY']);

interface Row {
  key: string;
  name: string;
  /** What Trade calls it, when it can be opened there. */
  trade: string | null;
  under: string | null;
  sector: string | null;
  price: number | null;
  changePct: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  value?: number | null;
  high52?: number | null;
  low52?: number | null;
  d30?: number | null;
  d365?: number | null;
  quote?: DhanLiveQuote;
}

const PRICE = { price: 'Current', changePct: '% change' };
const FIGURES: Record<Kind, Partial<Record<keyof Row, string>>> = {
  indices: { ...PRICE, high52: '52W high', low52: '52W low', d30: '30D', d365: '365D' },
  stocks: { sector: 'Sector', ...PRICE, open: 'Open', high: 'Day high', low: 'Day low', value: 'Value, Cr' },
  etfs: { ...PRICE, open: 'Open', high: 'Day high', low: 'Day low', value: 'Value, Cr' },
  commodities: { ...PRICE, open: 'Open', high: 'Day high', low: 'Day low' },
  forex: { ...PRICE, high: 'High', low: 'Low' },
  crypto: { ...PRICE, high: 'High', low: 'Low' },
};
const MOVES = new Set(['changePct', 'd30', 'd365']);

/** ₹ and $ keep apart: nothing is converted, they are different markets. */
const inDollars = (k: Kind) => k === 'forex' || k === 'crypto';

function fromFeed(q: DhanLiveQuote | undefined, name: string, symbol: string, more: Partial<Row> = {}): Row {
  return { key: symbol, name, trade: symbol, under: null, sector: null, price: q?.ltp ?? null, changePct: q?.ltp == null ? null : q.changePct, open: q?.open, high: q?.high, low: q?.low, value: q ? valueCr(q) : null, quote: q, ...more };
}

/** Board "Markets-List", and "Phone-Markets" on a phone. */
export function MarketsList() {
  const [params, set] = useAddress();
  const phone = usePhone();
  const fresh = useFreshness();
  const feed = usePrices();
  const daily = useDaily();
  const { sectorOf, industryOf } = useSectors();
  const [askColumns, setAskColumns] = useState(false);
  const [askFilter, setAskFilter] = useState(false);
  const hidden = useHiddenColumns();

  const sector = params.get('sector');
  const asked = params.get('cat')?.toLowerCase();
  const kind: Kind = KINDS.find((k) => k.value === asked)?.value ?? (sector || phone ? 'stocks' : 'indices');
  const words = params.get('q') ?? '';
  const pair = params.get('pair');
  const sort = params.get('sort') ? { key: params.get('sort')!, descending: params.get('dir') !== 'up' } : null;
  const digits = kind === 'forex' ? 4 : 2;

  // The price line says "crypto trades day and night" while crypto is on the page.
  const setVenue = useWorkspaceStore((s) => s.setMarketVenue);
  useEffect(() => {
    setVenue(kind === 'crypto' ? 'CRYPTO' : kind === 'forex' ? 'FX' : 'NSE');
    return () => setVenue('NSE');
  }, [kind, setVenue]);

  const crypto = useQuery({ queryKey: ['markets', 'crypto'], queryFn: () => fetchCryptoQuotes(), enabled: kind === 'crypto', refetchInterval: CRYPTO_POLL_MS, staleTime: CRYPTO_POLL_MS });
  const forex = useQuery({ queryKey: ['markets', 'forex'], queryFn: () => fetchFxQuotes(), enabled: kind === 'forex', refetchInterval: FX_POLL_MS, staleTime: FX_POLL_MS });
  const outside = kind === 'crypto' ? crypto : kind === 'forex' ? forex : null;
  // An old price under a live name is worse than none: after a failed call the list says so.
  const pairs: Pair[] | null = outside ? (outside.isError ? null : (outside.data ?? null)) : null;

  const { quotes, sectors, stocks, etfs, commodities, status } = feed;
  const live = status === 'live' || status === 'closed';
  const all = useMemo<Row[]>(() => {
    const by = (list: DhanLiveQuote[] | null) => new Map((live ? (list ?? []) : []).map((q) => [q.symbol, q]));
    switch (kind) {
      case 'indices': {
        const prices = by([...(sectors ?? []), ...(quotes ?? [])]);
        return ALL_NSE_INDICES.map((i) => {
          const symbol = FEED_INDEX[i.name];
          const quote = symbol ? prices.get(symbol) : undefined;
          const history = indexHistoryOf(i, quote?.ltp ?? null, HISTORY_INDEX[i.name] ? daily.names[HISTORY_INDEX[i.name]!] : undefined);
          return fromFeed(quote, i.name, i.name, { trade: symbol && ON_TRADE.has(symbol) ? symbol : null, high52: history.high52, low52: history.low52, d30: history.d30, d365: history.d365 });
        });
      }
      case 'stocks': {
        // The feed's stocks, and the names it did not send, so the list never looks shorter than it is.
        const sent = live ? eachOnce(stocks) : [];
        const names = new Map(FO_STOCK_UNIVERSE.map((s) => [s.symbol, s.name]));
        const there = new Set((stocks ?? []).map((q) => q.symbol));
        const row = (symbol: string, q?: DhanLiveQuote) => fromFeed(q, symbol, symbol, { under: names.get(symbol) ?? q?.displayName ?? null, sector: sectorOf[symbol] ?? null });
        return [...sent.map((q) => row(q.symbol, q)), ...FO_STOCK_UNIVERSE.filter((s) => !live || !there.has(s.symbol)).map((s) => row(s.symbol))].sort((a, b) => Number(a.price == null) - Number(b.price == null) || a.name.localeCompare(b.name));
      }
      case 'etfs':
        return live ? (etfs ?? []).map((q) => fromFeed(q, q.symbol, q.symbol, { under: q.displayName })) : [];
      case 'commodities': {
        const prices = by(commodities);
        return COMMODITIES.map((c) => fromFeed(prices.get(c.symbol), c.name, c.symbol, { under: `per ${c.unit}` }));
      }
      default:
        return (pairs ?? []).map((p) => ({ key: p.symbol, name: p.displayName, trade: null, under: null, sector: null, price: p.ltp, changePct: p.changePct, high: p.high, low: p.low }));
    }
  }, [kind, live, quotes, sectors, stocks, etfs, commodities, pairs, sectorOf, daily.names]);

  // `?sector=` is a sector of the list, or one of the short names older links use.
  const old = sector ? SECTORS.find((s) => s.key === sector) : undefined;
  const belongs = old ? SHORT_SECTORS[old.key] : undefined;
  const find = words.trim().toLowerCase();
  const rows = all.filter((r) => (!find || r.name.toLowerCase().includes(find) || r.under?.toLowerCase().includes(find)) && (kind !== 'stocks' || !sector || (belongs ? belongs({ symbol: r.key, sector: sectorOf[r.key], industry: industryOf[r.key] }) : r.sector === sector)));
  const sectorNames = useMemo(() => Array.from(new Set(Object.values(sectorOf))).sort(), [sectorOf]);
  const filters = Number(!!find) + Number(kind === 'stocks' && !!sector);
  const label = KINDS.find((k) => k.value === kind)!.label;

  const figures = Object.entries(FIGURES[kind]) as Array<[keyof Row, string]>;
  const price = (n: number | null | undefined) => (known(n) ? (inDollars(kind) ? n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : fmt(n)) : '–');
  const columns: DataColumn<Row>[] = [
    {
      key: 'name',
      label: inDollars(kind) ? 'Pair' : 'Name',
      sortBy: (r) => r.name,
      align: 'left',
      cell: (r) =>
        kind === 'stocks' ? <StockName symbol={r.key} quote={r.quote} sector={r.sector ?? r.under} fresh={fresh} />
        : inDollars(kind) ? <button type="button" onClick={() => set({ pair: r.key }, true)} className="min-h-[26px] font-semibold hover:text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">{r.name}</button>
        : r.trade ? <UiLink href={tradeHref(r.trade)} className="font-semibold hover:text-accent hover:underline">{r.name}</UiLink>
        : <span className="font-semibold">{r.name}</span>,
    },
    ...figures.filter(([key]) => !hidden.has(kind, key)).map(([key, title]): DataColumn<Row> => ({
      key,
      label: title,
      align: key === 'sector' ? 'left' : 'right',
      sortBy: (r) => r[key] as number | string | null,
      cell: (r) => (key === 'sector' ? (r.sector ?? '–') : MOVES.has(key) ? <Change value={r[key] as number | null} /> : price(r[key] as number | null)),
    })),
    ...(inDollars(kind) || !all.some((r) => r.trade) ? [] : [{
      key: 'paper',
      label: 'Paper',
      cell: (r: Row) => r.trade && (
        <span className="inline-flex gap-1.5">
          {(['buy', 'sell'] as const).map((side) => (
            <UiLink key={side} href={`${tradeHref(r.trade!)}&action=${side}`} className={`grid h-6 w-[26px] place-items-center rounded-control border border-border2 bg-card text-[12px] hover:bg-hover ${side === 'buy' ? 'text-up-text' : 'text-down-text'}`}>
              <span aria-hidden="true">{side === 'buy' ? 'B' : 'S'}</span>
              <span className="sr-only">Paper {side}, {r.name}</span>
            </UiLink>
          ))}
        </span>
      ),
    }]),
  ];

  const pick = (value: Kind) => set({ cat: value, sector: null, q: null, pair: null, sort: null, dir: null }, true);
  const note = {
    indices: (() => {
      const computed = ALL_NSE_INDICES.filter((i) => HISTORY_INDEX[i.name] && daily.names[HISTORY_INDEX[i.name]!]).length;
      return <><span>{all.length} indices. Current and % change are from the feed; a dash means it does not carry that index.</span> <span data-testid="nse-indices-as-of">{indexHistoryCaption(computed, all.length - computed)}</span></>;
    })(),
    stocks: `${all.length} F&O stocks. Value is shares traded today times the last price.`,
    etfs: `${all.length} ETFs. Value is units traded today times the last price.`,
    commodities: 'MCX, in rupees.',
    forex: 'Prices from Twelve Data, new once a minute. They cannot be traded here, not even on paper.',
    crypto: 'Prices from Binance, in US dollars. They cannot be traded here, not even on paper.',
  }[kind];
  const none = !live && !inDollars(kind);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5">
        <SegmentedControl label="Kind of market" value={kind} onChange={pick} options={phone ? [KINDS[1], KINDS[0], ...KINDS.slice(2)] : KINDS} />
        {phone ? (
          <div className="flex max-w-full gap-2 overflow-x-auto">
            <Button variant="outline" className="min-h-[44px]" onClick={() => setAskFilter(true)}>Filter{filters ? `, ${filters}` : ''}</Button>
            {MARKET_VIEWS.slice(1).map((v) => <UiLink key={v.href} href={v.href} className="inline-flex min-h-[44px] shrink-0 items-center rounded-control border border-border2 bg-card px-3.5 text-[14px] text-text">{v.label}</UiLink>)}
          </div>
        ) : (
          <>
            <FilterText key={kind} aria-label="Filter this list" placeholder="Filter this list" value={words} onChange={(q) => set({ q })} className="!w-[220px]" />
            {kind === 'stocks' && <SectorChoice value={sector} names={sectorNames} old={old?.name} onChange={(v) => set({ sector: v, cat: 'stocks' })} />}
            <span className="ml-auto flex flex-wrap items-center gap-2.5">
              <SegmentedControl label="Markets priced in" value={inDollars(kind) ? 'usd' : 'inr'} onChange={(v) => { if ((v === 'usd') !== inDollars(kind)) pick(v === 'usd' ? 'forex' : 'indices'); }} options={[{ value: 'inr', label: '₹ INR' }, { value: 'usd', label: '$ USD' }]} />
              <Button variant="outline" onClick={() => setAskColumns(true)}>Columns</Button>
              <Button variant="outline" disabled={rows.length === 0} onClick={() => saveCsv(`startova-${kind}`, ['Name', ...figures.map(([, t]) => t)], rows.map((r) => [r.name, ...figures.map(([k]) => r[k] as string | number | null)]))}>Export</Button>
            </span>
          </>
        )}
      </div>
      {none && status === 'unreachable' && <p role="status" data-testid="feed-unavailable" className="mt-2.5 rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">Live prices are unavailable right now. Names are shown without prices; nothing is estimated.</p>}
      <p className="py-2 text-[12px] text-muted">{note}</p>

      {pair && inDollars(kind) && <PairChart kind={kind as 'crypto' | 'forex'} symbol={pair} pair={pairs?.find((p) => p.symbol === pair)} digits={digits} onClose={() => set({ pair: null }, true)} />}

      {outside?.isError ? (
        <Unavailable reason={`${label} prices cannot be reached right now.`} detail="An old price is not shown in their place." onRetry={() => void outside.refetch()} busy={outside.isFetching} />
      ) : outside?.isPending || (status === 'loading' && !inDollars(kind)) ? (
        <div className="space-y-1.5" role="status" aria-label="Loading the list">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-[26px] w-full" />)}</div>
      ) : rows.length === 0 ? (
        <Unavailable reason={filters ? 'Nothing in this list fits your filter.' : `No ${label} are there right now.`} detail={filters ? <button type="button" className="text-accent hover:underline" onClick={() => set({ q: null, sector: null, cat: kind })}>Take the filter away</button> : undefined} />
      ) : phone ? (
        <QuoteLines key={kind} label={label} rows={rows.map((r) => ({ key: r.key, name: r.name, under: r.sector ?? r.under, price: r.price == null ? 'No price' : price(r.price), changePct: r.changePct, ...(inDollars(kind) ? { onOpen: () => set({ pair: r.key }, true) } : r.trade ? { href: tradeHref(r.trade) } : {}) }))} />
      ) : (
        <DataTable key={kind} caption={label} columns={columns} rows={rows} rowKey={(r) => r.key} selectedKey={pair} sort={sort} onSort={(s) => set({ sort: s.key, dir: s.descending ? null : 'up' })} maxHeight="max(420px, calc(100dvh - 262px))" />
      )}

      <Dialog open={askColumns} title={`Columns, ${label}`} onClose={() => setAskColumns(false)} actions={<Button onClick={() => setAskColumns(false)}>Done</Button>}>
        <div>{figures.map(([key, title]) => <Toggle key={key} label={title} checked={!hidden.has(kind, key)} onChange={(on) => hidden.set(kind, key, !on)} />)}</div>
      </Dialog>
      <Dialog open={askFilter} title="Filter" onClose={() => setAskFilter(false)} actions={<Button onClick={() => setAskFilter(false)}>Show {rows.length}</Button>}>
        <FilterBar label="Filter this list" active={filters} onReset={() => set({ q: null, sector: null, cat: kind })}>
          <Field label="Name" className="w-full">{(p) => <FilterText {...p} value={words} onChange={(q) => set({ q, cat: kind })} />}</Field>
          {kind === 'stocks' && <Field label="Sector" className="w-full">{(p) => <SectorChoice id={p.id} value={sector} names={sectorNames} old={old?.name} onChange={(v) => set({ sector: v, cat: 'stocks' })} />}</Field>}
        </FilterBar>
      </Dialog>
    </>
  );
}

function SectorChoice({ id, value, names, old, onChange }: { id?: string; value: string | null; names: readonly string[]; old?: string; onChange: (sector: string | null) => void }) {
  // Before the server has sorted stocks into sectors there is nothing to choose from.
  if (names.length === 0 && !value) return null;
  return (
    <SelectInput id={id} aria-label={id ? undefined : 'Sector'} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} className={id ? undefined : '!w-[190px]'}>
      <option value="">All sectors</option>
      {value && !names.includes(value) && <option value={value}>{old ?? value}</option>}
      {names.map((n) => <option key={n} value={n}>{n}</option>)}
    </SelectInput>
  );
}

const HIDDEN = 'startova-markets-hidden-columns';
/** Columns a person took away, kept in this browser. */
function useHiddenColumns() {
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(HIDDEN) ?? '[]');
      if (Array.isArray(kept)) setHidden(kept.filter((k) => typeof k === 'string'));
    } catch { /* nothing usable was kept */ }
  }, []);
  return {
    has: (kind: Kind, key: string) => hidden.includes(`${kind}.${key}`),
    set: (kind: Kind, key: string, hide: boolean) => {
      const next = [...hidden.filter((k) => k !== `${kind}.${key}`), ...(hide ? [`${kind}.${key}`] : [])];
      setHidden(next);
      try { localStorage.setItem(HIDDEN, JSON.stringify(next)); } catch { /* private window: kept until the page closes */ }
    },
  };
}
