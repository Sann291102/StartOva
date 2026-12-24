'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, DataTable, KeyValue, Section, Skeleton, TextInput, Toggle } from '@startova/ui';
import { admin, type IntelligenceChartOk } from '@/lib/api';
import { DEFAULT_LAYERS, LAYERS, tradesOffChart, type ChartLayer } from '@/lib/intelligenceChart';
import { Columns, Figures, Page, State, Wait, useAddress, useRead } from '../parts';
import { NONE, ago, count, plain, rupees, took, when } from '../words';
import { Trace, type TraceOf } from './Trace';

const Chart = dynamic(() => import('@/components/intelligence/vela/AdminVelaChart').then((m) => m.AdminVelaChart), { ssr: false, loading: () => <Skeleton className="h-[520px] w-full" /> });

/** Is Intelligence running (board "Admin-Intelligence-Operations"). Nothing here starts or stops anything. */
export function Operations() {
  const read = useRead(admin.intelligenceOps, 'ops', 20_000);
  return (
    <Page id="intelligence-ops" title="Intelligence operations" context="Read only: nothing here starts or stops anything">
      <Wait read={read} what="The operations" height="h-[420px]">{(d) => {
        const r = d.runs.last24h; const old = d.sentinelRetirement;
        const switches = [{ name: 'Structure scan', on: d.switches.structureScan, now: d.switches.structureScan ? 'On' : 'Off', what: 'Scans every closed 5-minute candle' }, { name: 'Live market boards', on: d.switches.marketDisplay, now: d.switches.marketDisplay ? 'On' : 'Off', what: 'What the Intelligence stage shows' }, { name: 'Old Sentinel workspace', on: d.switches.customerSentinel === 'on', now: d.switches.customerSentinel === 'on' ? 'On' : 'Retired', what: 'Customers use Intelligence now' }];
        return (
          <div className="flex flex-col gap-6">
            <Figures id="intelligence-ops-metrics" label="Now" items={[
              { label: 'Stocks scanned', value: count(d.scan.symbols), note: d.scan.newestScanAt ? `Newest ${ago(d.scan.newestScanAt)}` : 'No scan yet' }, { label: 'Passes, 24 h', value: count(r.total), note: `${count(r.ok)} good, ${count(r.error + r.credential)} failed`, tone: r.error + r.credential > 0 ? 'wait' : undefined },
              { label: 'Middle pass time', value: d.runs.medianDurationMs == null ? null : took(d.runs.medianDurationMs), note: d.runs.lastOkAt ? `Last good ${ago(d.runs.lastOkAt)}` : 'No good pass yet' }, { label: 'Live streams', value: count(d.livePush.subscribersThisReplica), note: 'On this server copy' },
            ]} />
            <Columns side={<><Section title="Pinned by customers" divider={false}><p className="text-[13px]">{count(d.pins.total)} stocks by {count(d.pins.customers)} customers. Counts only.</p></Section><Section title="Left from the old workspace"><div data-testid="intelligence-ops-retirement"><p className="pb-2 text-[13px]">Its records are kept and hidden. Nothing is deleted.</p><KeyValue items={[{ label: 'Watches', value: count(old.legacyRows.watchSessions) }, { label: 'Journal entries', value: count(old.legacyRows.journalEntries) }, { label: 'Own strategies', value: count(old.legacyRows.userStrategies) }, { label: 'Notes of watches, about', value: count(old.legacyRows.watchObservationsApprox) }]} /><p data-testid="intelligence-ops-carry-over" className="pt-2 text-[12px] text-muted">{old.carryOver.toPin > 0 ? `${count(old.carryOver.toPin)} watches of ${count(old.carryOver.customersToPin)} customers could still be carried over as pins.` : `Nothing is left to carry over: ${count(old.carryOver.watchesRead)} watches were looked at.`}</p></div></Section></>}>
              <Section title="Switches" divider={false}><div data-testid="intelligence-ops-switches"><DataTable caption="Switches" rows={switches} rowKey={(s) => s.name} columns={[{ key: 'name', label: 'Switch', cell: (s) => <b className="font-semibold">{s.name}</b> }, { key: 'now', label: 'Now', align: 'left', cell: (s) => <State tone={s.on ? 'good' : 'none'}>{s.now}</State> }, { key: 'what', label: 'What it does', align: 'left', hideOnPhone: true, cell: (s) => <span className="text-muted">{s.what}</span> }]} /></div></Section>
              <Section title="Recent passes"><DataTable caption="Recent passes" rows={d.runs.recent} rowKey={(x) => x.runId} empty={<span className="text-[13px] text-muted">No pass yet.</span>} columns={[
                { key: 'started', label: 'Started', cell: (x) => <span data-testid="intelligence-ops-run">{when(x.startedAt)}</span> }, { key: 'result', label: 'Result', align: 'left', cell: (x) => <State tone={x.status === 'ok' ? 'good' : x.status === 'running' ? 'wait' : 'bad'}>{x.status === 'ok' ? 'Good' : plain(x.status)}</State> }, { key: 'market', label: 'Market', align: 'left', hideOnPhone: true, cell: (x) => (x.marketOpen ? 'Open' : 'Closed') }, { key: 'took', label: 'Took', cell: (x) => took(x.durationMs) },
                { key: 'setups', label: 'Setups', cell: (x) => (x.outcome ? count(x.outcome.setups) : NONE) }, { key: 'returned', label: 'Returned', cell: (x) => (x.outcome ? count(x.outcome.retesting + x.outcome.ready) : NONE) }, { key: 'waiting', label: 'Waiting', hideOnPhone: true, cell: (x) => (x.outcome ? count(x.outcome.waiting) : NONE) }, { key: 'broken', label: 'Broken', hideOnPhone: true, cell: (x) => (x.outcome ? count(x.outcome.invalidated) : NONE) },
              ]} /></Section>
            </Columns>
          </div>
        );
      }}</Wait>
    </Page>
  );
}

const SYMBOL = /^[A-Z0-9&_-]{1,30}$/;
const NAMES: Record<ChartLayer, string> = { zones: 'Supply and demand zones', gaps: 'Fair value gaps', breaks: 'Breaks of structure', sweeps: 'Liquidity sweeps', vwap: 'Average price of the day', trades: 'Paper trades' };
const price = (v: number | null) => (v == null ? NONE : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** One stock with every level the agents see (board "Admin-Intelligence-Chart"). Customers never see these levels. */
export function IntelligenceChart() {
  const [asked, setAsked] = useAddress('symbol', '');
  const symbol = SYMBOL.test(asked) ? asked : '';
  const [typed, setTyped] = useState(symbol);
  const [wrong, setWrong] = useState(false);
  const [layers, setLayers] = useState<ReadonlySet<ChartLayer>>(DEFAULT_LAYERS);
  const [labels, setLabels] = useState(true);
  const [trace, setTrace] = useState<TraceOf | null>(null);
  // The chart takes its colours when it is made, so other colours need a new one.
  const [theme, setTheme] = useState('');
  useEffect(() => { const look = () => setTheme(document.documentElement.getAttribute('data-theme') ?? ''); look(); const o = new MutationObserver(look); o.observe(document.documentElement, { attributeFilter: ['data-theme'] }); return () => o.disconnect(); }, []);
  const read = useRead(symbol ? () => admin.intelligenceChart(symbol) : null, `chart${symbol}`, 60_000);
  const load = (e: FormEvent) => { e.preventDefault(); const s = typed.trim().toUpperCase(); setWrong(!SYMBOL.test(s)); if (!SYMBOL.test(s)) return; if (s === symbol) read.refresh(); else setAsked(s); };
  const chart: IntelligenceChartOk | null = read.data?.status === 'ok' ? read.data : null;
  const d = read.data;
  const off = chart ? new Set(tradesOffChart(chart).map((t) => t.intentId)) : null;
  const newest = d?.trades[0];
  return (
    <Page id="intelligence-chart" title="Intelligence chart" context="Operators only. Customers never see these levels." actions={<form onSubmit={load} className="flex gap-2"><TextInput aria-label="Symbol" placeholder="RELIANCE" maxLength={30} value={typed} onChange={(e) => setTyped(e.target.value)} className="!w-[170px] uppercase" /><Button type="submit" disabled={read.busy}>{read.busy ? 'Loading…' : 'Load chart'}</Button></form>}>
      {wrong && <p role="alert" className="pb-3 text-down-text">Type a symbol as the boards show it, for example RELIANCE or M&amp;M.</p>}
      {!symbol ? <p className="text-muted">Type a symbol to see its chart.</p> : <Wait read={read} what="The chart" height="h-[520px]">{(c) => (
        <Columns side={<>
          {c.status === 'ok' && <Section title="Shown on the chart" divider={false}>{LAYERS.map((l) => <Toggle key={l} label={NAMES[l]} checked={layers.has(l)} onChange={(on) => setLayers((s) => { const next = new Set(s); if (on) next.add(l); else next.delete(l); return next; })} />)}<Toggle label="Price labels" checked={labels} onChange={setLabels} /></Section>}
          <Section title={`Zone agent, ${c.symbol}`}><KeyValue items={[{ label: 'Paper trades here', value: count(c.trades.length) }, { label: 'Open now', value: count(c.trades.filter((t) => t.open).length) }, { label: 'Newest', value: newest ? when(newest.decidedAt) : 'None' }]} /><p className="pt-2 text-[12px] text-muted">Paper only. No live order exists behind a trade shown here.</p></Section>
        </>}>
          {c.status === 'ok' ? <div><p data-testid="intel-admin-chart-meta" className="flex flex-wrap gap-x-4 pb-2 text-[12px] text-muted"><b className="font-semibold text-text">{c.symbol}</b><span>Last closed candle {when(c.lastClosedAt)}</span><span>{c.candles.length} candles of 5 minutes</span><span>Usual range {price(c.atr)}</span><span>Rules {c.rulesVersion}</span></p><Chart key={`${c.symbol}${theme}`} chart={c} layers={layers} labels={labels} /></div>
            : <div data-testid="intel-admin-chart-unavailable" data-reason={c.reason} role="status" className="rounded-card border border-border bg-card p-4"><b className="font-semibold">No chart for {c.symbol}</b><p className="text-muted">{c.detail}</p></div>}
          <section data-testid="intel-admin-trades"><Section title="Paper trades of the zone agent" meta="Made-up fills only, newest first"><DataTable caption="Paper trades" rows={c.trades} rowKey={(t) => t.intentId} empty={<span className="text-[13px] text-muted">None on this stock in the window.</span>} columns={[
            { key: 'side', label: 'Side', cell: (t) => (t.side === 'long' ? 'Buy' : 'Sell') }, { key: 'state', label: 'State', align: 'left', cell: (t) => <State tone={t.open ? 'good' : 'none'}>{t.open ? 'Open' : plain(t.status)}</State> }, { key: 'entry', label: 'Entry', cell: (t) => price(t.entryPrice) }, { key: 'stop', label: 'Stop', cell: (t) => price(t.stopPrice) }, { key: 'target', label: 'Target', cell: (t) => price(t.targetPrice) }, { key: 'exit', label: 'Exit', cell: (t) => price(t.exitPrice) },
            { key: 'result', label: 'Result', cell: (t) => <span className={t.realizedPnl == null || t.realizedPnl === 0 ? undefined : t.realizedPnl > 0 ? 'text-up-text' : 'text-down-text'}>{rupees(t.realizedPnl)}</span> }, { key: 'note', label: '', align: 'left', hideOnPhone: true, cell: (t) => (off?.has(t.intentId) ? 'Before this chart begins' : t.exitReason ? plain(t.exitReason) : '') },
            { key: 'trace', label: <span className="sr-only">Trace</span>, cell: (t) => <Button size="sm" variant="outline" onClick={() => setTrace({ intent: t.intentId, name: c.symbol })}>Trace</Button> },
          ]} /></Section></section>
          {c.status === 'ok' && <div className="grid items-start gap-x-8 gap-y-6 min-[1200px]:grid-cols-2">
            <Section title="Zones"><DataTable caption="Zones" maxHeight={320} rows={[...c.zones].reverse()} rowKey={(z) => `${z.kind}${z.formedAt}`} empty={<span className="text-[13px] text-muted">None in the window.</span>} columns={[{ key: 'kind', label: 'Kind', cell: (z) => <span data-testid="intel-admin-zone">{plain(z.kind)}</span> }, { key: 'range', label: 'From, to', cell: (z) => `${price(z.bottom)}, ${price(z.top)}` }, { key: 'formed', label: 'Formed', cell: (z) => when(z.formedAt) }, { key: 'state', label: 'State', align: 'left', cell: (z) => `${plain(z.status)}${z.touchedAt.length > 0 ? `, returned ${z.touchedAt.length} times` : ''}` }]} /></Section>
            <Section title="Breaks and sweeps"><DataTable caption="Breaks and sweeps" maxHeight={320} rows={[...c.breaks.map((b) => ({ key: `b${b.at}${b.side}`, what: `Break ${b.side === 'bull' ? 'up' : 'down'}`, level: b.level, at: b.at })), ...c.sweeps.map((s) => ({ key: `s${s.at}${s.pool}`, what: `Sweep of ${s.bullish ? 'support' : 'resistance'}`, level: s.pool, at: s.at }))].sort((a, b) => b.at - a.at)} rowKey={(x) => x.key} empty={<span className="text-[13px] text-muted">None in the window.</span>} columns={[{ key: 'what', label: 'What', cell: (x) => x.what }, { key: 'level', label: 'Level', cell: (x) => price(x.level) }, { key: 'when', label: 'When', cell: (x) => when(x.at) }]} /></Section>
          </div>}
        </Columns>
      )}</Wait>}
      <Trace of={trace} onClose={() => setTrace(null)} />
    </Page>
  );
}
