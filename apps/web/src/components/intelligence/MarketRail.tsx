'use client';

import type { MarketIntelOk, RowStructure } from '@/lib/intelligence/api';
import type { LiveQuote } from '@/lib/marketData';
import { HISTORY_BACKFILLED, RAIL_MARKETS, STRUCTURE_REASON, quoteFreshness, structureChips, type Freshness, type RailMarket } from '@/lib/intelligence/model';
import { Badge, INTEL, Panel, fmtAge, fmtPct, fmtPrice, fmtTimeIst } from './ui';

const FRESH_BADGE: Record<Freshness, { tone: 'cyan' | 'amber' | 'muted' | 'bear'; text: string }> = {
  live: { tone: 'cyan', text: 'Live' },
  stale: { tone: 'amber', text: 'Stale' },
  simulated: { tone: 'amber', text: 'Simulated' },
  closed: { tone: 'muted', text: 'Closed' },
  missing: { tone: 'muted', text: 'No quote' },
};

/**
 * Market tiles. One selection drives the brief below, and later the boards,
 * chart and agent labels. Prices come from `GET /market-data/quotes`; a symbol
 * the route does not return shows "No quote", never a number.
 */
export function MarketRail({
  quotes,
  loading,
  failed,
  selected,
  onSelect,
  now,
}: {
  quotes: Map<string, LiveQuote>;
  loading: boolean;
  failed: boolean;
  selected: string;
  onSelect: (symbol: string) => void;
  now: number;
}) {
  return (
    <section data-testid="intel-market-rail" aria-label="Markets">
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <h2 className={`text-[13px] uppercase tracking-[0.1em] ${INTEL.heading}`}>Markets</h2>
        <p className="text-[11px] text-slate-500">
          Indices · NSE / BSE | Commodities · MCX front month. Pick one: the brief follows it.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 2xl:grid-cols-11">
        {RAIL_MARKETS.map((m) => (
          <MarketTile
            key={m.symbol}
            market={m}
            quote={quotes.get(m.symbol)}
            loading={loading}
            failed={failed}
            selected={selected === m.symbol}
            onSelect={onSelect}
            now={now}
          />
        ))}
      </div>
    </section>
  );
}

function MarketTile({
  market,
  quote,
  loading,
  failed,
  selected,
  onSelect,
  now,
}: {
  market: RailMarket;
  quote: LiveQuote | undefined;
  loading: boolean;
  failed: boolean;
  selected: boolean;
  onSelect: (s: string) => void;
  now: number;
}) {
  const kindBadge = (
    <span className={`rounded border px-1 text-[9px] font-bold ${market.kind === 'MCX' ? 'border-amber-400/40 text-amber-300' : 'border-[#39DCEB]/40 text-[#9EF2F9]'}`}>
      {market.kind}
    </span>
  );

  if (market.disabledReason) {
    return (
      <div
        data-testid={`intel-tile-${market.symbol}`}
        aria-disabled
        className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] p-3 opacity-70"
      >
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-400">
          {kindBadge}
          {market.label}
        </div>
        <p className="mt-1.5 text-[10.5px] leading-snug text-slate-500">{market.disabledReason}</p>
      </div>
    );
  }

  const fresh = quoteFreshness(quote, now);
  const up = (quote?.changePct ?? 0) >= 0;
  const badge = FRESH_BADGE[fresh];

  return (
    <button
      type="button"
      data-testid={`intel-tile-${market.symbol}`}
      aria-pressed={selected}
      onClick={() => onSelect(market.symbol)}
      className={`rounded-xl border p-3 text-left transition-colors ${
        selected ? 'border-[#39DCEB]/60 bg-[#39DCEB]/[0.06]' : 'border-white/[0.07] bg-[#0A1022] hover:border-white/20'
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-semibold text-slate-200">
          {kindBadge}
          <span className="truncate" title={market.label}>{market.label}</span>
        </span>
        <span title={badge.text} className={`h-1.5 w-1.5 shrink-0 rounded-full ${fresh === 'live' ? 'bg-[#39DCEB]' : fresh === 'missing' ? 'bg-slate-600' : 'bg-amber-400'}`} />
      </div>
      {loading && !quote ? (
        <div className="mt-2 h-5 w-20 animate-pulse rounded bg-white/[0.06]" />
      ) : quote ? (
        <>
          <div className={`mt-1.5 text-[15px] text-slate-100 ${INTEL.mono}`}>{fmtPrice(quote.ltp)}</div>
          <div className={`text-[11px] ${INTEL.mono} ${up ? 'text-[#7CF0B8]' : 'text-[#FF9AAB]'}`}>
            {fmtPct(quote.changePct)} {up ? '▲' : '▼'}
          </div>
          <div className="mt-1">
            <Badge tone={badge.tone}>{badge.text}</Badge>
          </div>
        </>
      ) : (
        <p className="mt-2 text-[11px] text-slate-500">{failed ? 'Prices unavailable' : 'No quote for this symbol'}</p>
      )}
    </button>
  );
}

/**
 * The selected market's brief. Price facts come from the quote route. For an
 * index, the structure read (VWAP side, zones, breaks of structure, sweeps,
 * retests) comes from the same closed-candle scan as the boards, for both
 * sides, as evidence chips and a state: never a level or a price.
 */
export function MarketBrief({
  market,
  quote,
  now,
  intel,
  onChart,
}: {
  market: RailMarket;
  quote: LiveQuote | undefined;
  now: number;
  /** The milestone 2 market snapshot, for breadth, relative strength and index structure. */
  intel?: MarketIntelOk | null;
  /** Put this market on the chart workspace. */
  onChart?: (symbol: string) => void;
}) {
  const idx = intel && market.kind === 'IDX' ? intel.indices.find((i) => i.symbol === market.symbol) : undefined;
  const breadth =
    market.kind !== 'IDX'
      ? 'NSE stocks only'
      : intel
        ? `${intel.breadth.advancing} of ${intel.universe.ranked} F&O up`
        : '—';
  const relative =
    market.kind !== 'IDX'
      ? 'NSE indices only'
      : market.symbol === 'NIFTY'
        ? 'Benchmark'
        : idx && idx.relativePct !== null
          ? `${idx.relativePct >= 0 ? 'Leads' : 'Lags'} NIFTY 50 ${fmtPct(idx.relativePct)}`
          : '—';
  const fresh = quoteFreshness(quote, now);
  const up = (quote?.changePct ?? 0) >= 0;
  return (
    <Panel testId="intel-market-brief">
      <div className="grid gap-4 lg:grid-cols-[minmax(260px,1fr)_2fr]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={`text-[15px] ${INTEL.heading}`}>{market.label}</h2>
            <Badge tone={FRESH_BADGE[fresh].tone}>{FRESH_BADGE[fresh].text}</Badge>
            {!HISTORY_BACKFILLED.has(market.symbol) && (
              <Badge tone="amber">History not backfilled</Badge>
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className={`text-[26px] text-slate-50 ${INTEL.mono}`} data-testid="intel-brief-ltp">
              {fmtPrice(quote?.ltp)}
            </span>
            <span className={`text-[13px] ${INTEL.mono} ${up ? 'text-[#7CF0B8]' : 'text-[#FF9AAB]'}`}>{fmtPct(quote?.changePct)}</span>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            {quote
              ? `Source ${quote.source} · updated ${fmtTimeIst(quote.updatedAt)} IST (${fmtAge(quote.updatedAt, now)} ago)`
              : 'No quote for this market right now.'}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Fact label="Open" value={fmtPrice(quote?.open)} />
          <Fact label="Day high" value={fmtPrice(quote?.high)} />
          <Fact label="Day low" value={fmtPrice(quote?.low)} />
          <Fact label="Prev close" value={fmtPrice(quote?.close)} />
          <div className="col-span-2" data-testid="intel-brief-breadth">
            <Fact label="Breadth / participation" value={breadth} />
          </div>
          <div className="col-span-2" data-testid="intel-brief-relative">
            <Fact label="Relative strength" value={relative} />
          </div>
          <div className="col-span-2 sm:col-span-4">
            <IndexStructureRead market={market} intel={intel} onChart={onChart} />
          </div>
        </div>
      </div>
    </Panel>
  );
}

/**
 * Structure of the selected index, both sides, from the closed-candle scan.
 * MCX markets are not scanned and say so; an index the scan has not read
 * gives the reason, never a filled-in read.
 */
function IndexStructureRead({
  market,
  intel,
  onChart,
}: {
  market: RailMarket;
  intel?: MarketIntelOk | null;
  onChart?: (symbol: string) => void;
}) {
  if (market.kind !== 'IDX') {
    return (
      <div className="rounded-lg border border-dashed border-white/10 p-2.5 text-[11.5px] text-slate-500" data-testid="intel-brief-structure" data-status="not_scanned_market">
        Structure is read for the NSE and BSE indices and the F&amp;O stocks. MCX commodities are not in the structure scan.
      </div>
    );
  }
  const read = intel?.indexStructure?.find((s) => s.symbol === market.symbol);
  const why = !intel
    ? 'The market snapshot is not available right now, so there is no structure read.'
    : !read
      ? 'This index is not in the structure scan on this server.'
      : null;
  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5" data-testid="intel-brief-structure" data-status={read ? 'read' : 'none'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={INTEL.label}>Structure · 5m closed candles</div>
        {read && onChart && (
          <a
            href="#intel-chart"
            onClick={() => onChart(market.symbol)}
            data-testid="intel-brief-chart"
            className="rounded-md border border-white/15 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-white/5"
            title="Show this index on the chart workspace, with the structure events marked on its closed 5-minute candles."
          >
            Chart this index
          </a>
        )}
      </div>
      {why ? (
        <p className="mt-1.5 text-[11.5px] text-slate-500">{why}</p>
      ) : (
        read && (
          <div className="mt-1.5 grid gap-2 md:grid-cols-2">
            <SideRead label="Bullish side" side="bull" s={read.bull} />
            <SideRead label="Bearish side" side="bear" s={read.bear} />
          </div>
        )
      )}
    </div>
  );
}

function SideRead({ label, side, s }: { label: string; side: 'bull' | 'bear'; s: RowStructure }) {
  const chips = structureChips(s);
  const lit = side === 'bull' ? 'border-[#7CF0B8]/40 text-[#7CF0B8]' : 'border-[#FF9AAB]/40 text-[#FF9AAB]';
  return (
    <div className="rounded-md border border-white/[0.05] p-2" data-testid={`intel-brief-structure-${side}`} data-status={s.status}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[11px] font-semibold text-slate-300">{label}</span>
        {s.status === 'ok' ? (
          <Badge tone={s.stale ? 'amber' : 'muted'}>{s.stale ? `${s.state.label} · stale` : s.state.label}</Badge>
        ) : (
          <span className="text-[10.5px] text-slate-500">{STRUCTURE_REASON[s.reason] ?? 'Not available'}</span>
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {chips.map((c) => (
          <span
            key={c.key}
            title={c.title}
            data-met={String(c.met)}
            className={`rounded border px-1 py-px text-[9px] font-bold tracking-wide ${
              c.met === true ? lit : c.met === null ? 'border-dashed border-white/15 text-slate-600' : 'border-white/10 text-slate-600'
            }`}
          >
            {c.label}
          </span>
        ))}
      </div>
      {s.status === 'ok' && (
        <>
          <ul className="mt-1.5 space-y-0.5 text-[10.5px] text-slate-400">
            {s.working.slice(0, 4).map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <p className="mt-1 text-[10px] text-slate-500">Last closed candle {fmtTimeIst(new Date(Date.parse(s.lastClosedAt) + 5 * 60_000), false)} IST</p>
        </>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2">
      <div className={INTEL.label}>{label}</div>
      <div className={`mt-0.5 text-[13px] text-slate-200 ${INTEL.mono}`}>{value}</div>
    </div>
  );
}
