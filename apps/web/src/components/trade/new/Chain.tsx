'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Change, KeyValue, Section, SegmentedControl, SidePanel, Skeleton, UiLink, Unavailable, buttonClasses, cn } from '@startova/ui';
import { fmt } from '@/lib/format';
import { useHasOptionChain } from '@/lib/hooks/useHasOptionChain';
import { useInstrumentMeta } from '@/lib/hooks/useInstrumentMeta';
import { useFollowedContracts } from '@/lib/query/useFollowedContracts';
import { MOST_LEGS, sameContract, useStrategyBasket } from '@/lib/store/strategyBasketStore';
import { contractTitle, strikeText } from '@/lib/trade/address';
import { chainSummary, contractNotes, nearestStrike, type ChainLeg, type ChainRow } from '@/lib/trade/chain';
import { Payoff, usePayoff } from './Payoff';
import { useChain, useExpiries, useSavedChain, type Instrument } from './useTrade';

const COLUMNS = [{ value: 'price', label: 'Price' }, { value: 'greeks', label: 'Greeks' }, { value: 'oi', label: 'Open interest' }] as const;
type Shown = (typeof COLUMNS)[number]['value'];
const none = <span className="text-muted">–</span>;
const num = (n: number | null | undefined, digits: number) => (n == null ? none : n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace(/^-/, '−'));
const thousand = (n: number | null | undefined) => (n == null ? none : (n / 1000).toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

/** The columns beside each price, from the outside in. */
const FIELDS: Record<Shown, Array<{ label: string; cell: (l: ChainLeg) => React.ReactNode }>> = {
  price: [{ label: 'OI, K', cell: (l) => thousand(l.oi) }, { label: 'IV', cell: (l) => num(l.iv, 1) }, { label: 'Change', cell: (l) => <Change value={l.changePct} digits={1} /> }],
  greeks: [{ label: 'Vega', cell: (l) => num(l.vega, 2) }, { label: 'Theta', cell: (l) => num(l.theta, 2) }, { label: 'Gamma', cell: (l) => num(l.gamma, 4) }, { label: 'Delta', cell: (l) => num(l.delta, 2) }],
  oi: [{ label: 'OI, K', cell: (l) => thousand(l.oi) }, { label: 'OI change', cell: (l) => <Change value={l.oiChangePct} digits={1} /> }, { label: 'Volume, K', cell: (l) => thousand(l.volume) }],
};

interface Picked { strike: number; type: 'CE' | 'PE' }

/** Board "Trade-Option-Chain": real strikes and prices of the exchange, or the reason there are none. */
export function Chain({ instrument, firstExpiry, short }: { instrument: Instrument; firstExpiry?: string | null; short?: boolean }) {
  const { symbol } = instrument;
  const there = useHasOptionChain(symbol);
  const expiries = useExpiries(symbol, there !== 'no');
  const [chosen, setChosen] = useState<string | null>(firstExpiry ?? null);
  const [all, setAll] = useState(false);
  const list = expiries.list ?? [];
  const expiry = list.find((e) => e.iso === chosen) ?? list[0] ?? null;
  const live = useChain(symbol, expiry?.iso ?? null);
  // While Dhan does not answer: the last chain it sent or its last close, always with its time.
  const saved = useSavedChain(symbol, expiry?.iso ?? null, !live.waiting && live.rows.length === 0);
  const { rows, spot: chainSpot } = live.rows.length > 0 ? live : saved;
  const waiting = live.waiting || saved.asking || saved.building;
  const [shown, setShown] = useState<Shown>('price');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [analysed, setAnalysed] = useState<Picked | null>(null);
  const { meta } = useInstrumentMeta(symbol);
  const router = useRouter();
  const followed = useFollowedContracts();
  const basket = useStrategyBasket();
  useEffect(() => { void useStrategyBasket.persist.rehydrate(); }, []);
  useEffect(() => { setPicked(null); setAnalysed(null); }, [symbol, expiry?.iso]);

  const spot = chainSpot ?? instrument.price;
  const near = nearestStrike(rows, spot);
  const sum = useMemo(() => chainSummary(rows), [rows]);

  // The strike at the price comes into the middle when the chain arrives or the
  // expiry changes, and not with every new price: the person may be scrolling.
  const box = useRef<HTMLDivElement>(null);
  const at = useRef('');
  const scrollKey = rows.length ? `${symbol}|${expiry?.iso}` : '';
  useEffect(() => {
    if (!scrollKey || at.current === scrollKey) return;
    const el = box.current;
    const row = el?.querySelector<HTMLElement>('tr[data-near]');
    if (!el || !row) return;
    at.current = scrollKey;
    el.scrollTop = row.offsetTop - el.clientHeight / 2;
  }, [scrollKey, near]);

  if (there === 'no') return <Unavailable reason={`${symbol} has no listed options.`} />;
  const legOf = (p: Picked | null) => { const r = p && rows.find((x) => x.strike === p.strike); return r ? (p.type === 'CE' ? r.call : r.put) : null; };
  const leg = legOf(picked);
  const title = (p: Picked) => contractTitle(symbol, { ...p, expiryLabel: expiry?.label ?? '' });
  const go = (p: Picked, action?: 'buy' | 'sell') => {
    const q = new URLSearchParams({ symbol, strike: String(p.strike), type: p.type, expiry: expiry!.iso });
    if (action) q.set('action', action);
    // Back leads to the same expiry again: the address of the chain keeps it.
    const here = new URL(window.location.href);
    if (here.searchParams.get('view') === 'optionChain') {
      here.searchParams.set('expiry', expiry!.iso);
      window.history.replaceState(null, '', here);
    }
    router.push(`/trade?${q}`);
  };
  const part = picked && expiry ? { symbol, expiry: expiry.iso, strike: picked.strike, type: picked.type } : null;
  const inBasket = part ? basket.legs.some((l) => sameContract(l, part)) : false;
  const follow = part ? { underlying: symbol, strike: part.strike, optionType: part.type, expiry: part.expiry } : null;
  const mine = basket.legs.filter((l) => l.symbol === symbol && l.expiry === expiry?.iso);
  const near8 = list.slice(0, all ? undefined : short ? 3 : 8);
  // Beside the chart there is half the room: the outermost figure and the inner one stay.
  const fields = short ? [FIELDS[shown][0]!, FIELDS[shown][FIELDS[shown].length - 1]!] : FIELDS[shown];

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2 pb-2">
        {list.length > 0 && <SegmentedControl label="Expiry" value={expiry!.iso} onChange={setChosen} options={near8.map((e) => ({ value: e.iso, label: e.label }))} />}
        {list.length > near8.length && <Button variant="outline" onClick={() => setAll(true)}>{list.length - near8.length} more</Button>}
        <SegmentedControl label="Columns" value={shown} onChange={setShown} options={COLUMNS} />
        {rows.length > 0 && !saved.closing && <span className="ml-auto text-[12px] text-muted">Put/call ratio {sum.putCall?.toFixed(2) ?? 'not known'}, max pain {sum.maxPain != null ? strikeText(sum.maxPain) : 'not known'}{meta?.derivativeLotSize ? `, lot ${meta.derivativeLotSize}` : ''}</span>}
      </div>
      {rows.length === 0 ? (
        (expiries.list === null && !expiries.failed) || waiting ? <div role="status" aria-label="Loading the option chain">{saved.building && <p className="pb-2 text-[13px] text-muted">Dhan is not sending the option chain. Its closing figures are being collected from the charts, which takes about half a minute.</p>}<Skeleton className="h-[360px] w-full" /></div>
          : <div data-testid="option-chain-unavailable"><Unavailable reason={list.length === 0 && !expiries.failed ? `The exchange lists no option expiry for ${symbol} right now.` : `The option chain of ${symbol} cannot be loaded right now.`} detail="Dhan, the source of the option chain, is not sending it. This page asks again by itself and shows the strikes when they arrive. Nothing is estimated." onRetry={expiries.failed || list.length === 0 ? expiries.retry : undefined} busy={expiries.busy} /></div>
      ) : (
        <>
          {saved.at && <p role="status" data-testid="option-chain-saved" className="py-1 text-[13px] text-amber">Not live. Dhan is not sending the option chain right now. {saved.closing ? `These are the closing figures of ${saved.at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })} from its charts, for the ${rows.length} strikes around the price. Implied volatility and Greeks are not known.` : `These are the last figures it sent, on ${saved.at.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}.`} Live figures return by themselves.</p>}
          <div className="flex justify-between py-1 text-[13px] font-semibold" aria-hidden="true"><span>Calls</span><span>Puts</span></div>
          <div ref={box} tabIndex={0} role="region" aria-label={`Option chain of ${symbol}, ${expiry?.label}`} className="relative max-h-[min(62vh,560px)] overflow-auto focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
            <table className={cn('w-full border-separate border-spacing-0 text-right tabular-nums', short ? 'min-w-[440px]' : 'min-w-[640px]')} style={{ fontSize: 'var(--row-font)' }}>
              <caption className="sr-only">Calls on the left, puts on the right, by strike</caption>
              <thead>
                <tr>
                  {[...fields.map((f) => ({ k: `c${f.label}`, l: f.label, a: `Call ${f.label}` })), { k: 'cp', l: 'Call price', a: 'Call price' }, { k: 's', l: 'Strike', a: 'Strike' }, { k: 'pp', l: 'Put price', a: 'Put price' }, ...[...fields].reverse().map((f) => ({ k: `p${f.label}`, l: f.label, a: `Put ${f.label}` }))].map((h) => (
                    <th key={h.k} scope="col" aria-label={h.a} className="sticky top-0 z-[1] h-row whitespace-nowrap border-b border-border2 bg-bg px-2 text-[12px] font-medium text-muted">{h.l}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => <Line key={r.strike} row={r} near={r.strike === near} fields={fields} picked={picked} onOpen={go} onPick={setPicked} title={title} />)}
              </tbody>
            </table>
          </div>
          <div className="sticky bottom-0 z-[2] flex flex-wrap items-center gap-2 border-t border-border bg-bg py-2.5" role="group" aria-label="With the chosen contract">
            <p className="basis-full text-[12px] text-muted" role="status">{picked ? <><b className="text-text">{title(picked)}</b> {leg?.price != null ? fmt(leg.price) : 'No price'}</> : 'Press a price to open its chart. Press + to select a contract, then:'}</p>
            <Button variant="outline" disabled={!picked} onClick={() => go(picked!, 'buy')}>Buy</Button>
            <Button variant="outline" disabled={!picked} onClick={() => go(picked!, 'sell')}>Sell</Button>
            <Button variant="outline" disabled={!picked} onClick={() => go(picked!)}>Chart</Button>
            <Button variant="outline" disabled={!leg} onClick={() => setAnalysed(picked)}>Analyse</Button>
            <Button variant="outline" disabled={!follow} aria-pressed={follow ? followed.has(follow) : undefined} onClick={() => followed.toggle(follow!)}>{follow && followed.has(follow) ? 'Remove from watchlist' : 'Watchlist'}</Button>
            <Button variant="outline" disabled={!part || (!inBasket && mine.length >= MOST_LEGS)} aria-pressed={inBasket} onClick={() => (inBasket ? basket.remove({ ...part!, side: 'BUY' }) : basket.add({ ...part!, side: 'BUY' }))}>{inBasket ? 'Remove from strategy' : 'Strategy'}</Button>
            {followed.problem && <p role="alert" className="text-[12px] text-down-text">{followed.problem}</p>}
          </div>
          {mine.length > 0 && <Basket instrument={instrument} legs={mine} rows={rows} spot={spot} label={expiry!.label} lot={meta?.derivativeLotSize ?? null} />}
        </>
      )}
      <SidePanel open={analysed !== null && legOf(analysed) !== null} title={analysed ? title(analysed) : ''} onClose={() => setAnalysed(null)}>
        {analysed && legOf(analysed) && <Analysis leg={legOf(analysed)!} notes={contractNotes('it', symbol, legOf(analysed)!, sum.iv)} href={`/trade?${new URLSearchParams({ symbol, strike: String(analysed.strike), type: analysed.type, expiry: expiry!.iso })}`} />}
      </SidePanel>
    </div>
  );
}

function Line({ row, near, fields, picked, onOpen, onPick, title }: { row: ChainRow; near: boolean; fields: (typeof FIELDS)[Shown]; picked: Picked | null; onOpen: (p: Picked) => void; onPick: (p: Picked) => void; title: (p: Picked) => string }) {
  const cell = 'h-row whitespace-nowrap border-b border-border px-2';
  const price = (type: 'CE' | 'PE', leg: ChainLeg | null) => {
    const p = { strike: row.strike, type };
    const on = picked?.strike === row.strike && picked.type === type;
    return (
      <td key={type} className={cell}>
        {leg?.price == null ? none : (
          <span className="inline-flex items-center gap-1">
            <button type="button" aria-label={`${title(p)}, ${fmt(leg.price)}, open the chart`} title="Open the chart" onClick={() => onOpen(p)} className={cn('min-h-[24px] rounded-tag px-1.5 font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent', on ? 'bg-accent-bg text-accent' : 'text-text hover:bg-hover')}>
              {fmt(leg.price)}
            </button>
            <button type="button" aria-pressed={on} aria-label={`Select ${title(p)}`} title="Select this contract" onClick={() => onPick(p)} className={cn('grid h-6 w-6 place-items-center rounded-tag border font-semibold leading-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent', on ? 'border-accent bg-accent-bg text-accent' : 'border-border2 text-muted hover:bg-hover hover:text-text')}>
              +
            </button>
          </span>
        )}
      </td>
    );
  };
  return (
    <tr data-near={near ? '' : undefined} className="hover:bg-hover">
      {fields.map((f) => <td key={`c${f.label}`} className={cell}>{row.call ? f.cell(row.call) : none}</td>)}
      {price('CE', row.call)}
      <th scope="row" className={cn(cell, 'font-bold')}>{near ? <span className="rounded-tag bg-accent-bg px-2 py-0.5 text-accent" title="Nearest to the price">{strikeText(row.strike)}</span> : strikeText(row.strike)}</th>
      {price('PE', row.put)}
      {[...fields].reverse().map((f) => <td key={`p${f.label}`} className={cell}>{row.put ? f.cell(row.put) : none}</td>)}
    </tr>
  );
}

export const greekItems = (l: ChainLeg | null) => [
  { label: 'Delta', value: num(l?.delta, 2) },
  { label: 'Gamma', value: num(l?.gamma, 4) },
  { label: 'Theta, a day', value: num(l?.theta, 2) },
  { label: 'Vega', value: num(l?.vega, 2) },
  { label: 'Implied volatility', value: l?.iv != null ? `${l.iv.toFixed(1)}%` : none },
];

function Analysis({ leg, notes, href }: { leg: ChainLeg; notes: string[]; href: string }) {
  return (
    <div className="flex flex-col gap-5">
      <KeyValue items={[{ label: 'Price', value: leg.price != null ? <>{fmt(leg.price)} <Change value={leg.changePct} /></> : 'No price' }, { label: 'Open interest', value: leg.oi?.toLocaleString('en-IN') ?? none }, { label: 'Volume', value: leg.volume?.toLocaleString('en-IN') ?? none }, ...greekItems(leg)]} />
      <Section title="What the figures say">
        {notes.length === 0 ? <p className="text-muted">The exchange sent too few figures.</p> : <ul className="flex flex-col gap-2.5">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <p className="pt-3 text-[12px] text-muted">Rules applied to the figures above. A description, never an instruction.</p>
      </Section>
      <UiLink href={href} className={buttonClasses({ variant: 'outline', className: 'self-start' })}>Open its chart</UiLink>
    </div>
  );
}

/** What the person put together, with its result at expiry from the live prices. */
function Basket({ instrument, legs, rows, spot, label, lot }: { instrument: Instrument; legs: ReturnType<typeof useStrategyBasket.getState>['legs']; rows: ChainRow[]; spot: number | null; label: string; lot: number | null }) {
  const { turn, remove, empty } = useStrategyBasket();
  const [open, setOpen] = useState(false);
  const priced = legs.map((l) => { const r = rows.find((x) => x.strike === l.strike); return { ...l, price: (l.type === 'CE' ? r?.call : r?.put)?.price ?? null }; });
  const profile = usePayoff(priced, spot);
  return (
    <Section title="Your strategy" meta={`${legs.length} ${legs.length === 1 ? 'part' : 'parts'}, ${label}. Nothing is ordered.`} className="mt-4" data-testid="strategy-basket" actions={<Button variant="ghost" size="sm" onClick={empty}>Empty</Button>}>
      <ul>
        {priced.map((l) => (
          <li key={`${l.strike}${l.type}`} className="flex min-h-[36px] flex-wrap items-center gap-3 border-b border-border text-[13px]">
            <SegmentedControl label={`Side of ${l.strike} ${l.type}`} value={l.side} onChange={(s) => s !== l.side && turn(l)} options={[{ value: 'BUY', label: 'Long' }, { value: 'SELL', label: 'Short' }]} />
            <b>{strikeText(l.strike)} {l.type === 'CE' ? 'Call' : 'Put'}</b>
            <span className="ml-auto tabular-nums">{l.price != null ? fmt(l.price) : 'No price'}</span>
            <Button variant="ghost" size="sm" onClick={() => remove(l)} aria-label={`Remove ${l.strike} ${l.type}`}>Remove</Button>
          </li>
        ))}
      </ul>
      <Button variant="outline" className="mt-3" aria-expanded={open} disabled={!profile} onClick={() => setOpen(!open)}>{open ? 'Hide the result at expiry' : 'Show the result at expiry'}</Button>
      {!profile && <p className="pt-2 text-[12px] text-muted">The result needs a price for every part.</p>}
      {open && profile && <Payoff profile={profile} name={instrument.name} symbol={instrument.symbol} lot={lot} estimated={false} className="pt-4" />}
    </Section>
  );
}
