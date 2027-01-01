'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Field, KeyValue, SegmentedControl, SelectInput, Tag, TextInput, UiLink, buttonClasses, cn } from '@startova/ui';
import { FrictionPrompt } from '@/components/discipline/FrictionPrompt';
import { DisciplineBreachError, placeOrderWithDiscipline, type PlaceOrderWithOverride } from '@/lib/discipline';
import { fmt, inr } from '@/lib/format';
import { useInstrumentMeta } from '@/lib/hooks/useInstrumentMeta';
import { cancelOrder, modifyOrder, type OrderDto, type OrderSide, type ProductType } from '@/lib/oms';
import { lotSizeFor } from '@/lib/orders/instrument-meta';
import { answerOf, closesOnly, failureOf, heldOf, marginOf, type Answer } from '@/lib/orders/ticket';
import { useInvalidateTradingData, usePortfolioSummary, usePositions } from '@/lib/query/usePortfolio';
import { useDisciplineStore } from '@/lib/store/disciplineStore';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { contractTitle, type TradeContract } from '@/lib/trade/address';
import type { Instrument } from './useTrade';

const PRODUCTS: Array<{ value: ProductType; label: string }> = [{ value: 'MIS', label: 'Intraday' }, { value: 'CNC', label: 'Delivery' }, { value: 'NRML', label: 'Normal' }];
export const productName = (p: ProductType) => PRODUCTS.find((x) => x.value === p)!.label;
const TYPES = [{ value: 'MARKET', label: 'Market' }, { value: 'LIMIT', label: 'Limit' }] as const;

export interface TicketProps {
  instrument: Instrument;
  contract: TradeContract | null;
  /** The contract's live price; null when it is not confirmed right now. */
  contractPrice: number | null;
  firstSide: OrderSide | null;
  /** The person chose a side in the form: the address no longer decides it, so the same button outside works again. */
  onSide: () => void;
  /** Shows the person the list the order went to. */
  onSee: (list: 'Positions' | 'Orders') => void;
  /** Fills the page of a phone, with its button at the bottom. */
  page?: boolean;
}

/**
 * The paper order (boards "Trade-Chart", "Trade-Order-States" and "Phone-Order").
 * The server checks lot size, money and limits and decides; the form explains
 * beforehand and shows its answer. One order can be on its way at a time.
 */
export function Ticket({ instrument, contract, contractPrice, firstSide, onSide, onSee, page }: TicketProps) {
  const trading = useSettingsStore((s) => s.prefs.trading);
  const status = useSessionStore((s) => s.status);
  const signedIn = status === 'authenticated';
  const session = useDisciplineStore((s) => s.today?.session ?? null);
  const breach = useDisciplineStore((s) => s.breach);
  const openBreach = useDisciplineStore((s) => s.openBreach);
  const account = usePortfolioSummary(signedIn).data;
  const positions = usePositions(signedIn).data;
  const reload = useInvalidateTradingData();

  const [side, setSide] = useState<OrderSide>(firstSide ?? 'BUY');
  const [type, setType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [product, setProduct] = useState<ProductType>(trading.defaultProductType);
  const [typed, setTyped] = useState<string | null>(null);
  /** Null until there is a price to start from; what is typed then stays, also an empty field. */
  const [own, setLimit] = useState<string | null>(null);
  const limit = own ?? '';
  const [ask, setAsk] = useState<PlaceOrderWithOverride | null>(null);
  const [sending, setSending] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [changing, setChanging] = useState<OrderDto | null>(null);
  /** The order as it was when a limit of the person stopped it: the reason they type belongs to that one. */
  const [stopped, setStopped] = useState<PlaceOrderWithOverride | null>(null);
  const busy = useRef(false);
  /** The height of the form when it was pressed. The answer keeps it, so that the second click of a double click does not land on what stands below. */
  const box = useRef<HTMLElement>(null);
  const [tall, setTall] = useState(0);
  useEffect(() => { if (firstSide) setSide(firstSide); }, [firstSide]);
  useEffect(() => { if (!breach) setStopped(null); }, [breach]);
  // The question about a limit belongs to the order of this form; it goes with it.
  const asking = useRef(false);
  asking.current = stopped !== null;
  useEffect(() => () => { if (asking.current) useDisciplineStore.getState().closeBreach(); }, []);
  // What the account prefers can arrive after the page. It never replaces what was already chosen here.
  const touched = useRef(false);
  useEffect(() => { if (!touched.current) setProduct(trading.defaultProductType); }, [trading.defaultProductType]);

  const { status: metaState, meta, retry } = useInstrumentMeta(instrument.symbol);
  const lot = lotSizeFor(meta, !!contract);
  const inLots = trading.defaultQuantityUnit === 'lots' || lot === 1;
  const count = Number(typed ?? (inLots ? trading.defaultLots : trading.defaultLots * (lot ?? 1)));
  const quantity = !Number.isFinite(count) || count <= 0 || !lot ? 0 : inLots ? Math.round(count) * lot : Math.floor(count);
  const wrongLot = !!lot && quantity > 0 && quantity % lot !== 0;
  const step = (n: number) => { const one = inLots ? 1 : (lot ?? 1); setTyped(String(Math.max(one, (Number.isFinite(count) ? Math.round(count) : 0) + n * one))); };

  const live = contract ? contractPrice : instrument.price;
  useEffect(() => { if (type === 'LIMIT' && own === null && live !== null) setLimit(live.toFixed(2)); }, [type, own, live]);
  const symbol = contract ? contract.orderSymbol : instrument.symbol;
  const name = contract ? contractTitle(instrument.symbol, contract) : instrument.symbol;
  const price = type === 'LIMIT' ? (Number(limit) > 0 ? Number(limit) : null) : live;
  const held = symbol ? heldOf(positions, symbol, product) : 0;
  const draft = { side, type, product, quantity, price, strike: contract?.strike ?? null, under: instrument.price, isFuture: meta?.instrumentType === 'COMMODITY_FUT' };
  const margin = marginOf(draft, held);
  const closes = quantity > 0 && closesOnly(held, draft);
  const value = quantity > 0 && price != null ? quantity * price : null;
  const received = !!contract && side === 'SELL' && !closes;
  const closed = instrument.fresh.state === 'closed';
  /** There is a price, but not one of now. A contract without a confirmed price has none at all. */
  const old = !contract && live !== null && (instrument.fresh.state === 'late' || instrument.fresh.state === 'none');
  const left = session ? Math.max(0, session.budget.remainingTrades) : null;
  const verb = side === 'BUY' ? 'Buy' : 'Sell';

  const missing = !symbol ? 'The expiry of this contract is not known, so it cannot be ordered. Choose it in the option chain.'
    : quantity <= 0 ? 'Enter how many.'
    : wrongLot ? `The quantity must be a multiple of ${lot}.`
    : type === 'LIMIT' && !(Number(limit) > 0) ? 'Enter your price.' : null;

  async function send(request: PlaceOrderWithOverride) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setAnswer(null);
    try {
      await place(request);
    } catch (err) {
      if (err instanceof DisciplineBreachError) { setStopped(request); openBreach(err); }
      // A pause after a loss may have started since the line above the chart was read.
      else { setAnswer(failureOf(err)); void useDisciplineStore.getState().refresh(); }
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  /** Sends one order and shows the answer. Throws, so that the limit question can handle its own refusals. */
  async function place(request: PlaceOrderWithOverride) {
    const order = await placeOrderWithDiscipline(request);
    void useDisciplineStore.getState().refresh();
    void reload();
    setAnswer(answerOf(order, name, margin, account?.availableBalance ?? null));
  }
  function press() {
    if (missing || !symbol || busy.current) return;
    setTall(box.current?.offsetHeight ?? 0);
    if (changing) { void change(); return; }
    if (useDisciplineStore.getState().askForRules()) return;
    const request: PlaceOrderWithOverride = { symbol, side, type, quantity, productType: product, ...(type === 'LIMIT' ? { price: Number(limit) } : {}) };
    if (useSettingsStore.getState().prefs.trading.confirmBeforeOrder) setAsk(request);
    else void send(request);
  }
  async function change() {
    if (!changing || busy.current) return;
    busy.current = true;
    setSending(true);
    try {
      const order = await modifyOrder(changing.id, { quantity, price: Number(limit) });
      setChanging(null);
      setAnswer(answerOf(order, name, margin, account?.availableBalance ?? null));
    } catch (err) {
      setAnswer(failureOf(err));
    } finally {
      busy.current = false;
      setSending(false);
      void reload();
    }
  }
  async function cancel(order: OrderDto) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    try {
      await cancelOrder(order.id);
      setAnswer(null);
    } catch (err) {
      setAnswer(failureOf(err));
    } finally {
      busy.current = false;
      setSending(false);
      void reload();
    }
  }
  const again = () => { setAnswer(null); setChanging(null); };

  const plain = 'text-[13px] text-text';
  let body: ReactNode;
  if (status === 'unauthenticated') {
    body = <State title="Signed out"><p>Sign in to place paper orders.</p><UiLink href="/login?next=%2Ftrade" className={buttonClasses({ className: 'self-start' })}>Sign in</UiLink></State>;
  } else if (sending) {
    body = <State title="Sending" live><p>Checking lot size, margin and your limits.</p><span aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-border2"><span className="block h-full w-1/2 rounded-full bg-accent motion-safe:animate-pulse" /></span></State>;
  } else if (ask) {
    body = (
      <State title="Ask before sending">
        <KeyValue items={[{ label: verb, value: `${ask.quantity} ${name}` }, { label: 'Type', value: `${ask.type === 'LIMIT' ? `Limit at ${fmt(ask.price!)}` : 'Market'}, ${productName(ask.productType!).toLowerCase()}` }, { label: received ? 'Premium received, about' : 'About', value: value != null ? inr(value) : 'No price' }]} />
        <div className="flex flex-wrap gap-2"><Button autoFocus onClick={() => { const r = ask; setAsk(null); void send(r); }}>Place paper order</Button><Button variant="outline" onClick={() => setAsk(null)}>Go back</Button></div>
      </State>
    );
  } else if (answer) {
    body = (
      <State title={{ filled: 'Filled', waiting: 'Waiting', refused: 'Rejected', unknown: 'No answer' }[answer.kind]} live>
        <p className={answer.kind === 'filled' ? 'text-up-text' : answer.kind === 'refused' ? 'text-down-text' : undefined}>{answer.text}</p>
        <div className="flex flex-wrap gap-2">
          {answer.kind === 'filled' && <Button variant="outline" onClick={() => onSee('Positions')}>See position</Button>}
          {answer.kind === 'waiting' && <><Button variant="outline" onClick={() => { const o = answer.order; setChanging(o); setSide(o.side); setType('LIMIT'); setLimit(String(Number(o.price))); setTyped(String(inLots && lot ? o.quantity / lot : o.quantity)); setAnswer(null); }}>Change</Button><Button variant="danger" onClick={() => void cancel(answer.order)}>Cancel order</Button></>}
          {answer.kind === 'refused' && answer.lessHelps && Number(count) > 1 && <Button variant="outline" onClick={() => { step(-1); again(); }}>Use 1 lot less</Button>}
          {(answer.kind === 'unknown' || answer.kind === 'refused') && <Button variant="outline" onClick={() => onSee('Orders')}>{answer.kind === 'unknown' ? 'Look in Orders' : 'See in Orders'}</Button>}
          <Button variant="outline" onClick={again}>{answer.kind === 'refused' || answer.kind === 'unknown' ? 'Back to the order' : 'New order'}</Button>
        </div>
      </State>
    );
  } else if (lot === null && metaState !== 'loading') {
    body = <State title="Lot size not known"><p>StartOva cannot read the lot size for this contract, so it will not guess one. Try again in a minute.</p><Button variant="outline" className="self-start" onClick={retry}>Try again</Button></State>;
  } else {
    const noPrice = live === null && type === 'MARKET';
    const button = (
      <button type="button" onClick={press} disabled={!!missing || lot === null || (noPrice && !changing)} className={cn('min-h-[44px] w-full rounded-control border text-[14px] font-semibold text-on-side transition-colors duration-micro focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-55', side === 'BUY' ? 'border-buy bg-buy' : 'border-sell bg-sell')}>
        {changing ? 'Save the change' : `${verb} ${quantity || ''} on paper`.replace('  ', ' ')}
      </button>
    );
    body = (
      <>
        <div role="group" aria-label="Buy or sell" className="grid grid-cols-2 gap-2">
          {(['BUY', 'SELL'] as const).map((s) => (
            <button key={s} type="button" aria-pressed={side === s} disabled={!!changing} onClick={() => { setSide(s); onSide(); }} className={cn('h-[42px] rounded-control border-2 font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-55 max-[760px]:h-12', s === 'BUY' ? 'border-up' : 'border-down', side === s ? (s === 'BUY' ? 'bg-buy text-on-side' : 'bg-sell text-on-side') : s === 'BUY' ? 'text-up-text hover:bg-hover' : 'text-down-text hover:bg-hover')}>
              {s === 'BUY' ? 'Buy' : 'Sell'}
            </button>
          ))}
        </div>
        <div className={cn('grid gap-2.5', !page && 'grid-cols-2')}>
          <Field label={lot === 1 ? 'Quantity' : inLots ? 'Lots' : 'Quantity'} error={wrongLot ? missing : undefined}>
            {(p) => (
              <span className="flex">
                <button type="button" aria-label={lot === 1 ? 'One fewer' : 'One lot fewer'} onClick={() => step(-1)} className="min-w-[36px] rounded-l-control border border-border2 bg-card text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-[760px]:min-w-[44px]">−</button>
                <TextInput {...p} type="number" inputMode="numeric" min={1} step={1} value={typed ?? String(count)} onChange={(e) => setTyped(e.target.value)} className="!rounded-none !border-x-0 text-center tabular-nums" />
                <button type="button" aria-label={lot === 1 ? 'One more' : 'One lot more'} onClick={() => step(1)} className="min-w-[36px] rounded-r-control border border-border2 bg-card text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-[760px]:min-w-[44px]">+</button>
              </span>
            )}
          </Field>
          <Field label="Product">
            {(p) => (
              <SelectInput {...p} value={product} disabled={!!changing} onChange={(e) => { touched.current = true; setProduct(e.target.value as ProductType); }}>
                {PRODUCTS.filter((x) => x.value !== 'NRML' || product === 'NRML' || trading.defaultProductType === 'NRML').map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </SelectInput>
            )}
          </Field>
        </div>
        <p className="text-[12px] text-muted">{lot === null ? 'Reading the lot size…' : lot === 1 ? 'Traded one by one.' : `1 lot is ${lot}. This order is ${quantity}.`}</p>
        <SegmentedControl label="Order type" value={type} onChange={setType} options={changing ? [TYPES[1]] : TYPES} className="self-start" />
        {type === 'LIMIT' && (
          <Field label="Limit price" hint={`Waits until the market reaches it.${live != null ? ` ${old ? 'Last known' : 'Now'} ${fmt(live)}.` : ''}`}>
            {(p) => <TextInput {...p} type="number" inputMode="decimal" min={0} step={meta?.tickSize ?? 0.05} value={limit} onChange={(e) => setLimit(e.target.value)} className="tabular-nums" />}
          </Field>
        )}
        <KeyValue items={[
          { label: received ? 'Premium received' : 'Order value', value: value != null ? inr(value) : 'No price' },
          { label: 'Margin needed', value: closes ? 'None, it closes your position' : margin != null ? `About ${inr(margin)}` : 'Not known' },
          { label: 'Available', value: account ? inr(account.availableBalance) : 'Loading' },
          { label: 'Orders left today', value: session ? `${left} of ${session.maxTrades}` : 'No limit set' },
        ]} />
        {noPrice && <p role="status" className="rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">There is no live price, so a market order cannot be placed. Nothing fills at an old price.</p>}
        {old && !noPrice && <p role="status" className="rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">{fmt(live)} is the last known price, not a live one. A market order needs a live price and is refused without it.</p>}
        {!noPrice && closed && <p className="text-[12px] text-muted">The market is closed. On paper a market order still fills now, at the last price; a limit order waits.</p>}
        {left === 0 && !closes && !changing && <p role="status" className={plain}>You set {session!.maxTrades} orders for today and have used them. To go past it you must type a reason, which is recorded. <UiLink href="/discipline" className="text-accent hover:underline">Open today&apos;s limits</UiLink></p>}
        {missing && !wrongLot && lot !== null && <p className="text-[12px] text-muted">{missing}</p>}
        {!page && button}
        {changing && <Button variant="outline" onClick={again}>Leave it as it is</Button>}
        <p className="text-[12px] text-muted">Simulated against market prices. No real money, no broker.</p>
        {page && <div className="sticky bottom-0 -mx-4 mt-auto border-t border-border bg-card px-4 py-2.5">{button}</div>}
      </>
    );
  }

  return (
    <section ref={box} aria-label="Paper order" data-testid="paper-order" style={!page && (sending || ask || answer) ? { minHeight: tall } : undefined} className={cn('flex flex-col gap-[11px]', page ? 'min-h-[calc(100dvh-190px)]' : 'rounded-card border border-border bg-card p-3.5')}>
      {!page && <div className="flex items-center gap-2"><h2 className="shrink-0 text-[14px] font-semibold">Paper order</h2><span className="truncate text-[12px] text-muted" title={name}>{name}</span><Tag tone="amber" className="ml-auto">Paper</Tag></div>}
      {body}
      {stopped && <FrictionPrompt onConfirm={async (reason) => { await place({ ...stopped, ...reason }); setStopped(null); }} />}
    </section>
  );
}

function State({ title, live, children }: { title: string; live?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  // The button that was pressed is gone; the keyboard goes on from the answer.
  useEffect(() => { if (live) box.current?.focus({ preventScroll: true }); }, [live, title]);
  return <div ref={box} tabIndex={-1} role={live ? 'status' : undefined} className="flex flex-col gap-3 text-[13px] text-text outline-none"><h3 className="text-[14px] font-semibold">{title}</h3>{children}</div>;
}
