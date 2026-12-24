'use client';

import { useState } from 'react';
import { Button, DataTable, KeyValue, Section, Tag, cn } from '@startova/ui';
import { admin, type ZoneTally } from '@/lib/api';
import { DAYS, Page, State, To, Wait, useRead, useWindow } from '../parts';
import { NONE, ago, count, long, plain, rupees, when } from '../words';
import { Trace, type TraceOf } from './Trace';

const price = (v: number | null | undefined) => (v == null ? NONE : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const r = (v: number | null) => (v == null ? NONE : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`);
const tint = (v: number | null | undefined) => cn('tabular-nums', v != null && v > 0 && 'text-up-text', v != null && v < 0 && 'text-down-text');
const rate = (t: ZoneTally) => (t.winRate == null ? NONE : `${t.winRate}%`);
const tally = (t: ZoneTally) => (t.trades === 0 ? NONE : <span title={`${t.wins} won, ${t.losses} lost${t.smallSample ? '. Too few to judge' : ''}`}>{t.trades}, {rate(t)}, {r(t.avgR)} R</span>);
const SIDE = { long: 'Buy', short: 'Sell' };

/** The zone agent on paper (board "Admin-Paper-Book"). Never shown to customers. */
export function PaperBook() {
  const span = useWindow(DAYS([7, 30, 90]), '30');
  const read = useRead(() => admin.execution.zoneBook(span.value), String(span.value), 15_000);
  const [trace, setTrace] = useState<TraceOf | null>(null);
  return (
    <Page id="paper-book" title="Agent paper book" context="The zone agent, on paper, never shown to customers" actions={span.picker}>
      <Wait read={read} what="The paper book" height="h-[480px]">
        {(d) => {
          const s = d.switches;
          const switches = [
            { name: 'Zone paper trading', on: s.zonePaperExecution, what: "Starts the zone agent's 30-second pass" }, { name: 'Paper trading', on: s.paperExecutionEnabled, what: 'The switch for the whole platform' },
            { name: 'Zone timer', on: s.timerRunning, word: s.timerRunning ? 'Running' : 'Not running', what: 'Exits on every pass, enters only when all are on' }, { name: 'Square-off', on: s.squareOffSweep, what: 'Closes intraday positions if the agent cannot' },
            { name: 'Zone profile', on: s.anyProfileEnabled, word: s.anyProfileEnabled ? 'Armed' : 'Not armed', what: "The profile's own switch" }, { name: 'Halt', on: !s.entriesHalted, word: s.entriesHalted ? 'Halted' : 'Allowed', what: 'Set on the Execution page' },
          ];
          const a = d.summary.all;
          const trades = [
            ...d.open.map((t) => ({ key: t.positionId, intent: t.intentId, at: t.entryAt, symbol: t.symbol, side: SIDE[t.side], entry: t.entryPrice, exit: null as number | null, result: <span className={tint(t.unrealizedPnl)}>{t.unrealizedPnl == null ? 'No live price' : rupees(t.unrealizedPnl)}</span>, why: `Open. Stop ${price(t.stopPrice)}, target ${price(t.targetPrice)}`, more: t.recovery })),
            ...d.closed.map((t) => ({ key: t.intentId, intent: t.intentId, at: t.exitAt, symbol: t.symbol, side: SIDE[t.side], entry: t.entryPrice, exit: t.exitPrice, result: <span className={tint(t.rMultiple)} title={rupees(t.realizedPnl)}>{r(t.rMultiple)}</span>, why: `${plain(t.exitReason)}${t.holdingSeconds != null ? `, after ${long(t.holdingSeconds * 1000)}` : ''}`, more: t.recovery })),
          ];
          return (
            <div className="flex flex-col gap-6">
              <div className="grid items-start gap-x-8 gap-y-6 min-[1000px]:grid-cols-[minmax(0,1fr)_330px]">
                <Section title="All six must be on before it may enter" divider={false}><div data-testid="paper-book-switches"><DataTable caption="Switches" rows={switches} rowKey={(x) => x.name} columns={[{ key: 'name', label: 'Switch', cell: (x) => <b className="font-semibold">{x.name}</b> }, { key: 'now', label: 'Now', align: 'left', cell: (x) => <State tone={x.on ? 'good' : 'none'}>{x.word ?? (x.on ? 'On' : 'Off')}</State> }, { key: 'what', label: 'What it does', align: 'left', hideOnPhone: true, cell: (x) => <span className="text-muted">{x.what}</span> }]} /></div></Section>
                <Section title={`Results, ${d.days} days`} divider={false}>
                  <KeyValue items={[{ label: 'Closed trades', value: `${count(a.trades)}${a.trades > 0 ? ` (${d.summary.long.trades} buy, ${d.summary.short.trades} sell)` : ''}` }, { label: 'Won', value: d.summary.enoughToJudge ? rate(a) : a.trades === 0 ? 'None yet' : `${a.wins} of ${a.trades}` }, { label: 'Net result', value: <span className={tint(a.netPnl)}>{rupees(a.netPnl)}</span> }, { label: 'Charges', value: rupees(a.charges) }, { label: 'Average, R', value: a.avgR == null ? 'None yet' : r(a.avgR) }, { label: 'Open now', value: count(d.open.length) }]} />
                  {!d.summary.enoughToJudge && <p data-testid="paper-book-sample-note" className="pt-2 text-[12px] text-amber">Too few to judge: {a.trades} of the {d.summary.minTrades} closed trades that are needed.</p>}
                </Section>
              </div>
              <Section title="Open and closed trades" meta="Rows appear within seconds of a paper fill.">
                <DataTable caption="Trades" rows={trades} rowKey={(t) => t.key} empty={<span className="text-[13px] text-muted">No trade yet.</span>} columns={[
                  { key: 'when', label: 'When', cell: (t) => when(t.at) }, { key: 'stock', label: 'Stock', align: 'left', cell: (t) => <><b className="font-semibold">{t.symbol}</b>{t.more.length > 0 && <span data-testid="paper-book-recovery-flag"> <Tag tone="amber" title={t.more.map(plain).join(', ')}>Recovered</Tag></span>}</> }, { key: 'side', label: 'Side', align: 'left', cell: (t) => t.side },
                  { key: 'entry', label: 'Entry', cell: (t) => price(t.entry) }, { key: 'exit', label: 'Exit', cell: (t) => price(t.exit) }, { key: 'result', label: 'Result, R', cell: (t) => t.result }, { key: 'why', label: 'Why it closed', align: 'left', hideOnPhone: true, cell: (t) => t.why },
                  { key: 'trace', label: <span className="sr-only">Trace</span>, cell: (t) => <Button size="sm" variant="outline" aria-label={`Trace ${t.symbol}`} onClick={() => setTrace({ intent: t.intent, name: `${t.symbol}, ${t.side.toLowerCase()}` })}>Trace</Button> },
                ]} />
                {(d.truncated || d.closedTotal > d.closed.length) && <p className="pt-2 text-[12px] text-muted">The newest {count(d.closed.length)} of {count(d.closedTotal)} closed trades are listed.{d.truncated && ' The sums count the newest 2,000.'}</p>}
              </Section>
              <Section title="Zone profiles" meta="The last pass is kept in memory, so it is empty after a restart."><DataTable caption="Zone profiles" rows={d.profiles} rowKey={(p) => p.id} empty={<span className="text-[13px] text-muted">No profile exists. A new one starts not armed.</span>} columns={[
                { key: 'name', label: 'Profile', cell: (p) => <b className="font-semibold">{p.name}</b> }, { key: 'armed', label: 'Armed', align: 'left', cell: (p) => <State tone={p.enabled ? 'good' : 'none'}>{p.enabled ? 'Armed' : 'Not armed'}</State> }, { key: 'risk', label: 'Risk a trade', cell: (p) => (p.riskPerTradePct == null ? NONE : `${p.riskPerTradePct}%`) }, { key: 'open', label: 'Open at most', hideOnPhone: true, cell: (p) => p.maxOpenPositions },
                { key: 'pass', label: 'Last pass', align: 'left', cell: (p) => (p.lastPass ? <span title={p.lastPass.result.reason}>{ago(p.lastPass.at)}: {plain(p.lastPass.result.outcome)}, {p.lastPass.result.candidates} looked at, {p.lastPass.result.exits} closed</span> : 'None since the start') },
              ]} /></Section>
              <Section title="Does each check help?" meta="Trades, won, average R. When the check held, and when it did not."><DataTable caption="Results by check" rows={d.perCheck} rowKey={(c) => c.key} columns={[
                { key: 'check', label: 'Check', cell: (c) => <span data-testid={`paper-book-check-${c.key}`}>{c.label}{c.gating && <Tag className="ml-2">Must hold</Tag>}</span> }, { key: 'pass', label: 'Held', cell: (c) => tally(c.pass) }, { key: 'fail', label: 'Did not hold', cell: (c) => tally(c.fail) }, { key: 'not', label: 'Not assessed', hideOnPhone: true, cell: (c) => count(c.notAssessed.trades + c.missing) },
              ]} /></Section>
              <div className="grid items-start gap-x-8 gap-y-6 min-[1000px]:grid-cols-2">
                <Section title="Results by stock"><DataTable caption="Results by stock" maxHeight={360} rows={d.perStock} rowKey={(x) => x.symbol} empty={<span className="text-[13px] text-muted">None yet.</span>} columns={[{ key: 'stock', label: 'Stock', cell: (x) => <b className="font-semibold">{x.symbol}</b>, sortBy: (x) => x.symbol }, { key: 'trades', label: 'Trades', cell: (x) => x.trades, sortBy: (x) => x.trades }, { key: 'won', label: 'Won', cell: rate, sortBy: (x) => x.winRate }, { key: 'net', label: 'Net', cell: (x) => <span className={tint(x.netPnl)}>{rupees(x.netPnl)}</span>, sortBy: (x) => x.netPnl }, { key: 'r', label: 'Average, R', cell: (x) => r(x.avgR), sortBy: (x) => x.avgR }]} /></Section>
                <Section title="Why it did not enter"><DataTable caption="Why it did not enter" maxHeight={360} rows={d.refusals} rowKey={(x) => `${x.outcome}${x.checkId ?? ''}`} empty={<span className="text-[13px] text-muted">Nothing was refused.</span>} columns={[{ key: 'why', label: 'Reason', cell: (x) => x.label ?? plain(x.outcome) }, { key: 'count', label: 'Count', cell: (x) => count(x.count) }, { key: 'last', label: 'Last', cell: (x) => when(x.lastAt) }]} /></Section>
              </div>
              <Section title="Repaired after a restart" meta="Positions the agent found again, or closed because nobody looked after them"><div data-testid="paper-book-recovery">
                {d.recovery.counts.length === 0 ? <p className="text-[13px] text-muted">None in this window.</p> : <KeyValue columnWidth={260} items={d.recovery.counts.map((c) => ({ label: <span data-testid={`paper-book-recovery-${c.checkId}`}>{c.label}</span>, value: count(c.count) }))} />}
                {d.recovery.events.length > 0 && <ul className="pt-2">{d.recovery.events.slice(0, 10).map((e) => <li key={e.at + e.symbol + e.checkId} className="border-b border-border py-1.5 text-[13px]"><b className="font-semibold">{e.symbol}</b>, {when(e.at)}<span className="block text-[12px] text-muted">{e.reason}</span></li>)}</ul>}
              </div></Section>
              <p className="text-[12px] text-muted">Paper only: no order here ever reached a broker. <To href="/execution">Halt new entries on the Execution page</To></p>
            </div>
          );
        }}
      </Wait>
      <Trace of={trace} onClose={() => setTrace(null)} />
    </Page>
  );
}
