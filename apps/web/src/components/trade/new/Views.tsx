'use client';

import { Change, KeyValue, Section, Skeleton, Sparkline, UiLink, Unavailable, DataTable } from '@startova/ui';
import { Rows } from '@/components/research/new/Part';
import { tradeHref } from '@/components/markets/StockName';
import { fmt, inr } from '@/lib/format';
import { useInstrumentMeta } from '@/lib/hooks/useInstrumentMeta';
import { usePrices } from '@/lib/hooks/usePrices';
import { instrumentBySymbol } from '@/lib/instruments/catalog';
import { resolveLegs, profileOf } from '@/lib/learning/payoff';
import { legRole } from '@/lib/learning/describe';
import type { ResolvedLeg, Strategy } from '@/lib/learning/types';
import { eachOnce, known } from '@/lib/markets/stocks';
import { resolveExpiry, strikeStepFor } from '@/lib/options/expiry';
import { sourceName } from '@/lib/research/read';
import { useTechnicals, type EvidenceItem, type TechnicalsQuery } from '@/lib/research/technicals';
import { strikeText, type TradeContract } from '@/lib/trade/address';
import { madeOf, type ChainLeg } from '@/lib/trade/chain';
import { greekItems } from './Chain';
import { Payoff, signed, usePayoff } from './Payoff';
import { useChain, useExpiries, type Instrument } from './useTrade';

/** Which source has daily candles of it, or null when there is none. */
export function technicalsMarket(symbol: string): TechnicalsQuery['market'] | null {
  const ref = instrumentBySymbol(symbol);
  if (!ref || ref.candleSource === 'dhan') return 'india';
  if (ref.candleSource === 'binance') return 'crypto';
  return ref.candleSource === 'twelvedata' && ref.assetClass === 'equity' ? 'us' : null;
}

const dayText = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) : 'an unknown day');
const valueText = (i: EvidenceItem) => written(i).replace(/^-/, '−');
const written = (i: EvidenceItem) => (i.value === null ? 'Not known' : i.unit === 'percent' ? `${i.value.toFixed(1)}%` : i.unit === 'index' ? i.value.toFixed(1) : i.unit === 'ratio' ? `${i.value.toFixed(2)} times` : i.unit === 'price' ? fmt(i.value) : Math.round(i.value).toLocaleString('en-IN'));
/** The zone in a word or two, from the usual bounds. The whole sentence is in the row's title. */
export function zoneOf(i: EvidenceItem, close: number | null): string {
  if (i.value === null) return '';
  const v = i.value;
  if (i.id === 'rsi-14') return v > 70 ? 'High' : v < 30 ? 'Low' : 'Middle';
  if (i.id === 'stoch-k') return v > 80 ? 'High' : v < 20 ? 'Low' : 'Middle';
  if (i.id === 'williams-r') return v > -20 ? 'High' : v < -80 ? 'Low' : 'Middle';
  if (i.id === 'cci-20') return v > 100 ? 'High' : v < -100 ? 'Low' : 'Middle';
  if (i.id === 'macd') return v >= 0 ? 'Above signal' : 'Below signal';
  if (i.id === 'roc-12') return v >= 0 ? 'Higher than before' : 'Lower than before';
  if (i.id === 'atr-14' && close) return `${((v / close) * 100).toFixed(1)}% of price`;
  return '';
}

/** Board "Trade-Technicals": the server's report on closed daily candles, the same as in Research. */
export function Technicals({ symbol }: { symbol: string }) {
  const market = technicalsMarket(symbol);
  const q = useTechnicals(market ? symbol : '', { market: market ?? undefined });
  if (!market) return <Unavailable reason={`There are no daily candles of ${symbol}, so there are no readings.`} />;
  if (q.isPending) return <Skeleton className="h-[420px] w-full" />;
  if (q.isError) return <Unavailable reason="The readings cannot be loaded right now." detail={q.error.message} onRetry={() => void q.refetch()} busy={q.isFetching} />;
  const r = q.data;
  if (r.status === 'unavailable') return <Unavailable reason={r.reason ?? 'The daily candles could not be read.'} />;
  const close = r.verified.find((i) => i.id === 'close')?.value ?? null;
  const averages = r.indicators.filter((i) => i.id.startsWith('sma-'));
  const momentum = r.indicators.filter((i) => !i.id.startsWith('sma-'));
  const named = (i: EvidenceItem) => <span title={`${i.kind === 'unavailable' ? i.reason : i.reading} How: ${i.method}`} data-testid={`evidence-${i.id}`}>{i.label}</span>;
  return (
    <div data-testid="technicals-report">
      <div className="grid grid-cols-2 gap-x-8 gap-y-5 max-[1000px]:grid-cols-1">
        <Section title="Averages" divider={false}>
          <Rows caption="Averages" head={['Average', 'Value', 'Last close is']} rows={averages.map((i) => ({ key: i.id, cells: [named(i), valueText(i), i.value === null || close === null ? '' : close >= i.value ? 'Above' : 'Below'] }))} />
        </Section>
        <Section title="Momentum and movement" divider={false}>
          <Rows caption="Momentum and movement" head={['Measure', 'Value', 'Zone']} rows={momentum.map((i) => ({ key: i.id, cells: [named(i), valueText(i), zoneOf(i, close)] }))} />
        </Section>
        <Section title="Pivots" meta={r.floorPivots.basedOn ? `Session of ${dayText(r.floorPivots.basedOn)}` : undefined} data-testid="floor-pivots">
          {r.floorPivots.values ? <Rows caption="Pivots" head={['Level', 'Price']} rows={(['r2', 'r1', 'pivot', 's1', 's2'] as const).map((k) => ({ key: k, cells: [k === 'pivot' ? 'Pivot' : k.toUpperCase(), fmt(r.floorPivots.values![k])] }))} /> : <p className="text-[13px] text-muted">There is not enough history.</p>}
        </Section>
        <Section title="Support and resistance" meta="Prices turned at two or more times" data-testid="support-resistance">
          {r.supportResistance.kind === 'unavailable' ? <p className="text-[13px] text-muted">{r.supportResistance.reason}</p> : r.supportResistance.levels.length === 0 ? <p className="text-[13px] text-muted">No price was turned at twice or more in this history.</p> : <Rows caption="Support and resistance" head={['Price', 'Touches', 'Last touched']} rows={r.supportResistance.levels.map((l) => ({ key: `${l.price}${l.role}`, cells: [fmt(l.price), l.touches, dayText(l.lastTouched)] }))} />}
        </Section>
      </div>
      <p className="pt-4 text-[12px] text-muted">Readings only. StartOva gives no overall verdict. From {sourceName(r.source)}, {r.bars} complete daily candles to {dayText(r.asOf)}. <UiLink href={`/research?symbol=${encodeURIComponent(symbol)}&section=price`} className="text-accent hover:underline">How each is worked out</UiLink></p>
    </div>
  );
}

const TYPE_NAME = { INDEX: 'Index', EQUITY: 'Stock', ETF: 'Fund', COMMODITY_FUT: 'Commodity future' } as const;
export const NO_DEPTH = 'Market depth is not available. StartOva has no order-book feed, so it shows no bids or offers.';

/** Board "Trade-Details": the facts of the instrument, and what else the market does. */
export function Details({ instrument }: { instrument: Instrument }) {
  const { symbol, day, year, fresh, venue } = instrument;
  const { meta } = useInstrumentMeta(symbol);
  const next = useExpiries(symbol, !!meta?.derivativeLotSize).list?.[0];
  const { stocks } = usePrices();
  const price = (n: number | null) => (n != null ? fmt(n) : 'Not known');
  const items = [
    { label: 'Open', value: price(day.open) }, { label: 'High', value: price(day.high) }, { label: 'Low', value: price(day.low) },
    { label: 'Prev close', value: price(day.before) },
    { label: 'Volume', value: day.volume != null ? day.volume.toLocaleString('en-IN') : meta?.instrumentType === 'INDEX' ? 'An index has none' : 'Not known' },
    { label: '52-week range', value: year ? `${fmt(year.low)} to ${fmt(year.high)}` : 'Not known' },
    { label: 'Lot size', value: meta ? (meta.derivativeLotSize ?? meta.lotSize).toLocaleString('en-IN') : 'Not known' },
    { label: 'Tick size', value: meta ? meta.tickSize.toFixed(2) : 'Not known' },
    { label: 'Exchange', value: meta?.exchange ?? venue ?? 'Not known' },
    { label: 'Type', value: meta ? TYPE_NAME[meta.instrumentType] : 'Not known' },
    ...(next ? [{ label: 'Next expiry', value: new Date(`${next.iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) }] : []),
    { label: 'Last price time', value: fresh.at ? fresh.at.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata' }) : 'Not known' },
  ];
  // The largest moves of the day, up or down: a list without an opinion.
  const others = eachOnce(stocks).filter((q) => known(q.changePct) && known(q.ltp) && q.symbol !== symbol).sort((a, b) => Math.abs(b.changePct!) - Math.abs(a.changePct!)).slice(0, 7);
  return (
    <div className="flex flex-col gap-5">
      <Section title="Contract facts" divider={false}><KeyValue items={items} columnWidth={250} /></Section>
      <Section title="Market depth"><p role="status" className="text-[14px]">{NO_DEPTH}</p></Section>
      <Section title="All markets" meta="The largest moves of today" actions={<UiLink href="/markets" className="text-[12px] text-accent hover:underline">Open Markets</UiLink>}>
        <DataTable caption="The largest moves of today" rows={others} rowKey={(q) => q.symbol} empty={<span className="text-[13px] text-muted">There are no live prices right now.</span>} columns={[
          { key: 'name', label: 'Stock', cell: (q) => <UiLink href={tradeHref(q.symbol)} className="font-semibold hover:underline">{q.symbol}</UiLink> },
          { key: 'last', label: 'Last', cell: (q) => fmt(q.ltp!) },
          { key: 'change', label: 'Change', cell: (q) => <Change value={q.changePct} /> },
        ]} />
      </Section>
    </div>
  );
}

/** Below the chart of one contract (board "Trade-Contract"). */
export function ContractFacts({ instrument, contract, leg, spot }: { instrument: Instrument; contract: TradeContract; leg: ChainLeg | null; spot: number | null }) {
  const made = madeOf(contract, leg?.price ?? null, spot);
  const profile = usePayoff([{ side: 'BUY', type: contract.type, strike: contract.strike, price: leg?.price ?? null }], spot);
  const money = (n: number | null) => (n != null ? fmt(n) : 'Not known');
  return (
    <div className="grid grid-cols-3 gap-x-8 gap-y-5 pt-3 max-[1000px]:grid-cols-1" data-testid="contract-facts">
      <Section title="Greeks"><KeyValue items={greekItems(leg)} /></Section>
      <Section title="What it is made of">
        <KeyValue items={[{ label: 'Intrinsic value', value: money(made.intrinsic) }, { label: 'Time value', value: money(made.time) }, { label: 'Break-even at expiry', value: money(made.breakEven) }, { label: 'Days left', value: contract.daysLeft != null ? Math.ceil(contract.daysLeft) : 'Not known' }]} />
      </Section>
      <Section title="How it behaves by price" meta="One held to expiry">
        {profile ? <Payoff small profile={profile} name={`${instrument.symbol} ${strikeText(contract.strike)} ${contract.type === 'CE' ? 'Call' : 'Put'}`} symbol={instrument.symbol} lot={null} estimated={false} /> : <p className="text-[13px] text-muted">It is drawn when the price is known.</p>}
        <UiLink href="/learning/strategies" className="mt-2 inline-block text-[12px] text-accent hover:underline">Learn how options behave</UiLink>
      </Section>
    </div>
  );
}

/**
 * A structure from Learning, shown on real strikes (board "Trade-Strategy"). It is
 * described and never ordered or prepared.
 */
export function StrategyView({ strategy, instrument, expiry: asked, onClose }: { strategy: Strategy; instrument: Instrument; expiry: string | null; onClose: React.ReactNode }) {
  const { symbol } = instrument;
  const expiries = useExpiries(symbol);
  const expiry = asked && resolveExpiry(asked) ? asked : (expiries.list?.[0]?.iso ?? null);
  const { rows, spot: chainSpot, waiting } = useChain(symbol, expiry);
  const { meta } = useInstrumentMeta(symbol);
  const spot = chainSpot ?? instrument.price;
  const when = expiry ? resolveExpiry(expiry) : null;
  const head = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pb-2">
      <h2 className="text-[16px] font-semibold">{strategy.name}, {symbol}{when && ` ${when.label}`}</h2><span className="text-[12px] text-muted">Result at expiry</span><span className="ml-auto">{onClose}</span>
    </div>
  );
  if (spot == null || !when) {
    const asking = instrument.fresh.state !== 'none' || expiries.list === null;
    return <div data-testid="trade-strategy">{head}{asking && !expiries.failed ? <Skeleton className="h-[320px] w-full" /> : <Unavailable reason={`There is no ${spot == null ? 'live price' : 'option expiry'} of ${symbol} right now.`} detail="The strikes stand around the price, so nothing can be drawn without it." />}</div>;
  }
  // Strikes of the real chain where it has them; the usual distance otherwise.
  const strikes = rows.map((r) => r.strike);
  const step = strikes.length > 2 ? median(strikes.slice(1).map((s, i) => s - strikes[i]!)) : strikeStepFor(symbol);
  const taught = resolveLegs(strategy.legs, spot, step, when.days / 365);
  const live: Array<ResolvedLeg | null> = taught.map((l) => {
    if (l.kind !== 'CE' && l.kind !== 'PE') return l;
    const r = rows.find((x) => Math.abs(x.strike - l.strikePrice) < 0.001);
    const price = (l.kind === 'CE' ? r?.call : r?.put)?.price;
    return price == null || l.expiry !== 'near' ? null : { ...l, premium: price };
  });
  const real = live.every((l): l is ResolvedLeg => l !== null);
  const legs = real ? (live as ResolvedLeg[]) : taught;
  const profile = profileOf(legs, spot, step);
  const lot = meta?.derivativeLotSize ?? null;
  const size = lot ?? 1;
  return (
    <div className="flex flex-wrap gap-x-8 gap-y-5" data-testid="trade-strategy">
      <div className="min-w-0 max-w-full flex-[999_1_560px]">
        {head}
        {waiting ? <Skeleton className="h-[320px] w-full" /> : <Payoff profile={profile} name={instrument.name} symbol={symbol} lot={lot} estimated={!real} />}
      </div>
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-5">
        <Section title="Figures" divider={false}>
          <KeyValue items={[
            { label: 'At entry', value: signed(profile.netPremium * size) },
            { label: 'Best case', value: profile.maxProfit === null ? 'No fixed limit' : signed(profile.maxProfit * size) },
            { label: 'Worst case', value: profile.maxLoss === null ? 'No fixed limit' : signed(profile.maxLoss * size) },
            { label: 'Breakeven', value: profile.breakevens.map((b) => fmt(b)).join(' and ') || 'None' },
          ]} />
        </Section>
        <Section title="What it is made of">
          <Rows caption="Parts" head={['Part', 'Contract', 'Price']} rows={legs.map((l, i) => ({ key: String(i), cells: [`${l.ratio > 1 ? `${l.ratio} ` : ''}${l.action === 'BUY' ? 'Long' : 'Short'}`, l.kind === 'CE' || l.kind === 'PE' ? `${strikeText(l.strikePrice)} ${l.kind === 'CE' ? 'Call' : 'Put'}` : legRole(l).replace(/^\w+ /, ''), l.premium ? fmt(l.premium) : inr(spot)] }))} />
        </Section>
        <Section title="What this is">
          <p className="text-[14px]">It describes a structure. Nothing is ordered or prepared.</p>
          <p className="pt-2 text-[13px] text-muted">{strategy.chartNote}</p>
          <UiLink href={`/learning/strategy/${strategy.id}`} className="mt-2 inline-block text-[13px] text-accent hover:underline">Back to the strategy</UiLink>
        </Section>
      </div>
    </div>
  );
}

function median(list: number[]): number {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}
