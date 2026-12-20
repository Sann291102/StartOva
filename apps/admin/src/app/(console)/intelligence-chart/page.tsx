'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { admin, type IntelligenceChart, type IntelligenceChartOk, type IntelligenceChartTrade } from '@/lib/api';
import { DEFAULT_LAYERS, LAYERS, LAYER_LABEL, fmtPrice, tradesOffChart, type ChartLayer } from '@/lib/intelligenceChart';
import { Empty, Panel, Pill, SectionTitle, Table, Td, Th } from '@/components/ui';
import { IntelligenceChartCanvas } from '@/components/intelligence/IntelligenceChartCanvas';
import { TraceDrawer } from '@/components/TraceDrawer';

/**
 * StartOva Intelligence chart, admin view (M5 phase 2). Owner and admins only.
 *
 * One stock on closed 5-minute candles with everything the structure engine
 * found, WITH prices: zone and gap boxes, the swing each break of structure
 * broke, sweep pools, the session VWAP line, and the zone agent's PAPER
 * trades with entry, stop and target, each linked to its run trace.
 *
 * Customers never see this. Their chart shows event markers without prices.
 * Read-only: no button here opens, closes or arms anything. Paper only: no
 * live broker order exists anywhere behind these trades.
 */

const SYMBOL_RE = /^[A-Z0-9&_-]{1,30}$/;

/** Date and time in IST. */
function fmtWhen(v: string | number): string {
  return `${new Date(v).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })} IST`;
}

function price(v: number | null): string {
  return v == null ? '—' : fmtPrice(v);
}

export default function IntelligenceChartPage() {
  const [input, setInput] = useState('');
  const [data, setData] = useState<IntelligenceChart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [layers, setLayers] = useState<ReadonlySet<ChartLayer>>(DEFAULT_LAYERS);
  const [labels, setLabels] = useState(true);
  const [traceId, setTraceId] = useState<string | null>(null);

  const load = useCallback(async (symbol: string) => {
    setLoading(true);
    setError(null);
    try {
      setData(await admin.intelligenceChart(symbol));
      const url = new URL(window.location.href);
      url.searchParams.set('symbol', symbol);
      window.history.replaceState(null, '', url.toString());
    } catch (err) {
      setData(null);
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Deep link: /intelligence-chart?symbol=RELIANCE
  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get('symbol')?.trim().toUpperCase() ?? '';
    if (SYMBOL_RE.test(s)) {
      setInput(s);
      void load(s);
    }
  }, [load]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const s = input.trim().toUpperCase();
    if (!SYMBOL_RE.test(s)) {
      setError('Enter a symbol as the boards show it, for example RELIANCE or M&M.');
      return;
    }
    void load(s);
  };

  const toggle = (l: ChartLayer) =>
    setLayers((prev) => {
      const next = new Set(prev);
      if (next.has(l)) next.delete(l);
      else next.add(l);
      return next;
    });

  return (
    <div className="space-y-5">
      <SectionTitle right={<Pill tone="warn">Owner &amp; admins only</Pill>}>Intelligence Chart</SectionTitle>
      <p className="max-w-3xl text-[12px] text-muted">
        One stock on closed 5-minute candles with every structure overlay and its price, and the zone agent&apos;s paper trades.
        Paper only: no live broker order exists behind any trade here. Customers see event markers without prices, never this view.
      </p>

      <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
        <label htmlFor="intel-chart-symbol" className="text-[12px] text-muted">Symbol</label>
        <input
          id="intel-chart-symbol"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="RELIANCE"
          maxLength={30}
          className="w-44 rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-[13px] uppercase"
        />
        <button type="submit" disabled={loading} className="rounded-md border border-white/15 px-3 py-1.5 text-[12px] hover:bg-white/5 disabled:opacity-50">
          {loading ? 'Loading…' : 'Load chart'}
        </button>
        {data && (
          <button type="button" disabled={loading} onClick={() => void load(data.symbol)} className="rounded-md border border-white/10 px-3 py-1.5 text-[12px] text-muted hover:text-white disabled:opacity-50">
            Reload
          </button>
        )}
      </form>

      {error && <p role="alert" className="text-[12px] text-down">{error}</p>}

      {data?.status === 'unavailable' && (
        <Panel>
          <div data-testid="intel-admin-chart-unavailable" data-reason={data.reason} className="p-4 text-[12.5px]">
            <p className="font-medium">No chart for {data.symbol}</p>
            <p className="mt-1 text-muted">{data.detail}</p>
          </div>
        </Panel>
      )}

      {data?.status === 'ok' && <ChartView chart={data} layers={layers} labels={labels} toggle={toggle} setLabels={setLabels} />}

      {data && <TradesTable trades={data.trades} offChart={data.status === 'ok' ? new Set(tradesOffChart(data).map((t) => t.intentId)) : null} onTrace={setTraceId} />}

      {traceId && <TraceDrawer intentId={traceId} onClose={() => setTraceId(null)} />}
    </div>
  );
}

function ChartView({
  chart,
  layers,
  labels,
  toggle,
  setLabels,
}: {
  chart: IntelligenceChartOk;
  layers: ReadonlySet<ChartLayer>;
  labels: boolean;
  toggle: (l: ChartLayer) => void;
  setLabels: (v: boolean) => void;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted" data-testid="intel-admin-chart-meta">
        <span className="font-medium text-white">{chart.symbol}</span>
        <span>Last closed candle {fmtWhen(chart.lastClosedAt)}</span>
        <span>{chart.candles.length} candles</span>
        <span>ATR {chart.atr == null ? '—' : fmtPrice(chart.atr)}</span>
        <span>Rules {chart.rulesVersion}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Chart layers">
        {LAYERS.map((l) => (
          <label key={l} className="flex items-center gap-1.5 rounded-md border border-white/10 px-2 py-1 text-[11.5px]">
            <input type="checkbox" checked={layers.has(l)} onChange={() => toggle(l)} />
            {LAYER_LABEL[l]}
          </label>
        ))}
        <label className="flex items-center gap-1.5 rounded-md border border-white/10 px-2 py-1 text-[11.5px]">
          <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} />
          Price labels
        </label>
      </div>
      <IntelligenceChartCanvas chart={chart} layers={layers} labels={labels} />

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel>
          <div className="p-4">
            <h3 className="mb-2 text-[13px] font-semibold">Zones</h3>
            {chart.zones.length === 0 ? (
              <Empty>No zone in the window.</Empty>
            ) : (
              <Table head={<><Th>Kind</Th><Th>Bottom – top</Th><Th>Formed</Th><Th>Status</Th><Th>Returns</Th></>}>
                {[...chart.zones].reverse().map((z) => (
                  <tr key={`${z.kind}-${z.formedAt}`} data-testid="intel-admin-zone">
                    <Td className={z.kind === 'demand' ? 'text-up' : 'text-down'}>{z.kind === 'demand' ? 'Demand' : 'Supply'}</Td>
                    <Td>{fmtPrice(z.bottom)} – {fmtPrice(z.top)}</Td>
                    <Td>{fmtWhen(z.formedAt)}</Td>
                    <Td>{z.status}{z.brokenAt ? ` ${fmtWhen(z.brokenAt)}` : ''}</Td>
                    <Td>{z.touchedAt.length}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </div>
        </Panel>
        <Panel>
          <div className="p-4">
            <h3 className="mb-2 text-[13px] font-semibold">Breaks of structure and sweeps</h3>
            {chart.breaks.length + chart.sweeps.length === 0 ? (
              <Empty>No break or sweep in the window.</Empty>
            ) : (
              <Table head={<><Th>What</Th><Th>Level</Th><Th>When</Th></>}>
                {[
                  ...chart.breaks.map((b) => ({ k: `b${b.at}${b.side}`, what: `BOS ${b.side === 'bull' ? 'up' : 'down'}`, up: b.side === 'bull', level: b.level, at: b.at })),
                  ...chart.sweeps.map((s) => ({ k: `s${s.at}${s.pool}`, what: `Sweep of ${s.bullish ? 'support' : 'resistance'}`, up: s.bullish, level: s.pool, at: s.at })),
                ]
                  .sort((a, b) => b.at - a.at)
                  .slice(0, 40)
                  .map((r) => (
                    <tr key={r.k}>
                      <Td className={r.up ? 'text-up' : 'text-down'}>{r.what}</Td>
                      <Td>{fmtPrice(r.level)}</Td>
                      <Td>{fmtWhen(r.at)}</Td>
                    </tr>
                  ))}
              </Table>
            )}
          </div>
        </Panel>
      </div>
    </>
  );
}

function TradesTable({ trades, offChart, onTrace }: { trades: IntelligenceChartTrade[]; offChart: Set<string> | null; onTrace: (id: string) => void }) {
  return (
    <Panel>
      <div className="p-4" data-testid="intel-admin-trades">
        <h3 className="mb-1 text-[13px] font-semibold">Zone agent paper trades</h3>
        <p className="mb-3 text-[11.5px] text-muted">Simulated fills only. Newest first.</p>
        {trades.length === 0 ? (
          <Empty>No zone-agent paper trade on this symbol in the window.</Empty>
        ) : (
          <Table head={<><Th>Side</Th><Th>State</Th><Th>Entry</Th><Th>Stop</Th><Th>Target</Th><Th>Exit</Th><Th>Result</Th><Th>Trace</Th></>}>
            {[...trades].reverse().map((t) => (
              <tr key={t.intentId} data-testid="intel-admin-trade">
                <Td className={t.side === 'long' ? 'text-up' : 'text-down'}>{t.side === 'long' ? 'Long' : 'Short'}</Td>
                <Td>
                  {t.open ? <Pill tone="info">open</Pill> : <Pill tone="neutral">{t.status.toLowerCase()}</Pill>}
                  {offChart?.has(t.intentId) && <span className="ml-1 text-[10.5px] text-faint">off chart</span>}
                </Td>
                <Td>{price(t.entryPrice)}{t.entryAt ? <span className="block text-[10.5px] text-faint">{fmtWhen(t.entryAt)}</span> : null}</Td>
                <Td>{price(t.stopPrice)}</Td>
                <Td>{price(t.targetPrice)}</Td>
                <Td>{price(t.exitPrice)}{t.exitAt ? <span className="block text-[10.5px] text-faint">{fmtWhen(t.exitAt)}</span> : null}</Td>
                <Td className={t.realizedPnl == null || t.realizedPnl === 0 ? '' : t.realizedPnl > 0 ? 'text-up' : 'text-down'}>
                  {t.result ?? '—'}{t.realizedPnl != null ? ` ${fmtPrice(t.realizedPnl)}` : ''}
                  {t.exitReason ? <span className="block text-[10.5px] text-faint">{t.exitReason}</span> : null}
                </Td>
                <Td>
                  <button type="button" onClick={() => onTrace(t.intentId)} className="rounded border border-white/10 px-2 py-0.5 text-[11px] text-muted hover:text-white">
                    Run trace
                  </button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </div>
    </Panel>
  );
}
