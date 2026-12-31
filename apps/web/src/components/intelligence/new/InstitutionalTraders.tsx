'use client';

import { useState } from 'react';
import { DataTable, KeyValue, Section, SegmentedControl, SidePanel, Skeleton, Tag, UiLink, Unavailable, buttonClasses, cn, type DataColumn } from '@startova/ui';
import { Money } from '@/components/account/parts';
import { Proof, Steps } from '@/components/trade/new/AgentSetup';
import { chartHref } from '@/lib/account/chart-href';
import { clock, moment } from '@/lib/account/words';
import { fmt } from '@/lib/format';
import { STATE_WORDS, inR, useInstitutional, type InstAgent, type InstOverview, type InstSetup, type InstTally, type InstTrade } from '@/lib/intelligence/institutional';
import { AGENT_EXIT_REASON_LABELS } from '@/lib/oms';

const AGENT_TONE = { working: 'accent', waiting: 'plain', off: 'plain', attention: 'amber' } as const;
const AGENT_WORD = { working: 'Working', waiting: 'Waiting', off: 'Off', attention: 'Needs attention' } as const;

/** The tab "Institutional Traders": who works on it, what they see at this moment, what they traded on paper, and how the rules did in their test. */
export function InstitutionalTraders({ onOpen }: { onOpen: (symbol: string) => void }) {
  const q = useInstitutional();
  if (q.isPending) return <Skeleton className="h-[560px] w-full" />;
  if (!q.data) return <Unavailable className="py-6" reason="The institutional traders cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} />;
  const d = q.data;
  return (
    <div className="flex flex-1 flex-col gap-6 pb-6 pt-1" data-testid="inst-view" data-status={d.status} data-admin={d.admin} data-gate={d.gate.code}>
      {q.isError && <p role="status" className="rounded-control bg-amber-bg px-3 py-2 text-[13px] text-amber">This is what was read at {clock(d.at)}. The newest state cannot be loaded right now.</p>}
      <header>
        <p className="max-w-[78ch] text-[14px]">These agents follow one rulebook of seven steps, in order: liquidity, a sweep, a strong move, a break of structure, the gap and the order block it leaves, and the first return to that block. Before all of them stands the bigger picture of the 15-minute and 1-hour charts.</p>
        <p className="pt-1 text-[13px] text-muted"><b className="font-semibold text-text">{d.gate.text}</b> Paper only. Order blocks and gaps are shapes in price; they do not show who traded.</p>
      </header>
      <section aria-label="The agents" className="grid grid-cols-[repeat(auto-fit,minmax(250px,1fr))] gap-x-7 gap-y-4">{d.agents.map((a) => <Agent key={a.id} agent={a} />)}</section>
      <Setups data={d} onOpen={onOpen} />
      {d.owner && <Trades rows={d.owner.trades} />}
      <div className="grid gap-x-8 gap-y-6 min-[1000px]:grid-cols-2">
        <Section title="Institutions, end of day" meta="The whole market, one day old"><Proof items={d.dayReadings} long bare /></Section>
        {d.owner && <Test owner={d.owner} />}
      </div>
    </div>
  );
}

function Agent({ agent: a }: { agent: InstAgent }) {
  return (
    <article data-testid="inst-agent" data-agent={a.id} data-state={a.state} className="border-t-[3px] border-border2 pt-2.5">
      <h2 className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">{a.name}<Tag tone={AGENT_TONE[a.state]}>{AGENT_WORD[a.state]}</Tag></h2>
      <p className="pt-1 text-[12px] text-muted">{a.role}</p>
      <p className="pt-1.5 text-[13px]">{a.doing}</p>
      {a.facts.length > 0 && <KeyValue className="pt-1.5" items={a.facts} />}
    </article>
  );
}

const SHOWN = [{ value: 'open', label: 'Open' }, { value: 'returned', label: 'At the block' }, { value: 'ended', label: 'Ended' }, { value: 'all', label: 'All' }] as const;
type Shown = (typeof SHOWN)[number]['value'];
const fits = (s: InstSetup, w: Shown) => w === 'all' || (w === 'open' ? s.state !== 'ended' && s.state !== 'returned' : s.state === w);

function Setups({ data: d, onOpen }: { data: InstOverview; onOpen: (symbol: string) => void }) {
  const [shown, setShown] = useState<Shown>('all');
  const [chosen, setChosen] = useState<string | null>(null);
  const rows = d.setups.filter((s) => fits(s, shown)), open = d.setups.find((s) => s.id === chosen) ?? null;
  const columns: DataColumn<InstSetup>[] = [
    { key: 's', label: 'Stock or index', align: 'left', sortBy: (s) => s.symbol, cell: (s) => <button type="button" data-testid="inst-setup" data-symbol={s.symbol} data-state={s.state} onClick={() => setChosen(s.id)} className="text-left font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">{s.symbol}</button> },
    { key: 'side', label: 'Side', align: 'left', sortBy: (s) => s.side, cell: (s) => <span className={s.side === 'long' ? 'text-up-text' : 'text-down-text'}>{s.side === 'long' ? 'Long' : 'Short'}</span> },
    { key: 'state', label: 'Now', align: 'left', sortBy: (s) => s.state, cell: (s) => (s.state === 'ended' ? <span className="text-muted">{s.ended ?? 'Ended'}</span> : STATE_WORDS[s.state]) },
    { key: 'steps', label: 'Steps', sortBy: (s) => s.stepsDone, cell: (s) => <Meter steps={s.steps} /> },
    { key: 'at', label: 'Candle', hideOnPhone: true, sortBy: (s) => s.candleAt, cell: (s) => moment(s.candleAt) },
    ...(d.admin ? [{ key: 'watch', label: 'If traded', hideOnPhone: true, sortBy: (s: InstSetup) => s.watch?.r ?? null, cell: (s: InstSetup) => (s.watch ? (s.watch.result === 'open' ? 'Running' : s.watch.result === 'no_plan' ? 'No plan' : inR(s.watch.r)) : <span className="text-muted">–</span>) } satisfies DataColumn<InstSetup>] : []),
  ];
  const c = d.counts;
  return (
    <Section title="Setups of the day" meta={d.day ? moment(`${d.day}T09:15:00+05:30`).split(',')[0] : undefined} data-testid="inst-setups" actions={<SegmentedControl label="Which setups" value={shown} onChange={setShown} options={SHOWN} />}>
      <p className="pb-2 text-[13px] text-muted">{c.swept + c.moved} after a sweep, {c.waiting} waiting for the return, {c.returned} came back to the block, {c.ended} ended.{d.more > 0 && ` ${d.more} more are not listed.`}</p>
      <DataTable caption="Setups of the day" rows={rows} rowKey={(s) => s.id} columns={columns} maxHeight={420} empty={d.status === 'off' ? 'The watcher is switched off on this server.' : d.setups.length ? 'None in this list.' : 'No sweep yet. Setups appear as candles close while the market is open.'} />
      <SidePanel open={open !== null} title={open ? `${open.symbol}, ${open.side}` : ''} onClose={() => setChosen(null)}>
        {open && (
          <div className="flex flex-col gap-5 text-[13px]" data-testid="inst-setup-panel">
            <p>{open.state === 'ended' ? open.ended : `${STATE_WORDS[open.state]}.`}</p>
            <Steps steps={open.steps} />
            {open.proof ? <Proof items={open.proof.items} long={open.side === 'long'} /> : <p className="text-muted">Open interest and footprint are read once a setup waits for its return.</p>}
            {open.watch?.plan && <KeyValue items={[{ label: 'Entry, if traded', value: fmt(open.watch.plan.entry) }, { label: 'Stop', value: fmt(open.watch.plan.stop) }, { label: 'Target', value: fmt(open.watch.plan.target) }, { label: 'Result, if traded', value: open.watch.result === 'open' ? 'Running' : inR(open.watch.r) }]} />}
            <span className="flex flex-wrap gap-2">
              <UiLink href={chartHref(open.symbol)} className={buttonClasses({ variant: 'outline' })}>Open the chart</UiLink>
              {open.kind === 'STOCK' && <button type="button" className={buttonClasses({ variant: 'outline' })} onClick={() => { setChosen(null); onOpen(open.symbol); }}>Open its record</button>}
            </span>
          </div>
        )}
      </SidePanel>
    </Section>
  );
}

/** One mark for each step, with its count in words for a reader of the page. */
function Meter({ steps }: { steps: InstSetup['steps'] }) {
  const done = steps.filter((s) => s.result === 'pass').length;
  return (
    <span className="inline-flex items-center gap-2" title={steps.map((s) => `${s.label}: ${s.result === 'pass' ? 'done' : s.result === 'fail' ? 'not met' : 'not seen'}`).join('\n')}>
      <span aria-hidden="true" className="inline-flex gap-[3px]">{steps.map((s) => <i key={s.key} className={cn('block h-[10px] w-[6px] rounded-[1px]', s.result === 'pass' ? 'bg-accent' : 'border border-border2')} />)}</span>
      <span className="tabular-nums">{done} of {steps.length}</span>
    </span>
  );
}

function Trades({ rows }: { rows: InstTrade[] }) {
  return (
    <Section title="Paper trades" meta="Press a trade: Tara draws its setup on the chart" data-testid="inst-trades">
      <DataTable caption="Paper trades of the institutional traders" rows={rows} rowKey={(t) => t.intentId} maxHeight={360} empty="No paper trade yet." columns={[
        { key: 'c', label: 'Contract', align: 'left', sortBy: (t) => t.symbol, cell: (t) => <UiLink href={chartHref(t.contract, { kind: 'intent', id: t.intentId })} className="font-semibold hover:underline">{t.contract.includes(':') ? t.contract.split(':').filter((_, i) => i !== 1).join(' ') : t.contract}</UiLink> },
        { key: 'side', label: 'Setup', align: 'left', cell: (t) => (t.side === 'long' ? 'Long' : 'Short') },
        { key: 'q', label: 'Quantity', cell: (t) => t.quantity },
        { key: 'in', label: 'Entry', cell: (t) => fmt(t.entry) },
        { key: 'at', label: 'Opened', hideOnPhone: true, sortBy: (t) => t.entryAt, cell: (t) => moment(t.entryAt) },
        { key: 'out', label: 'Now or exit', cell: (t) => { const n = t.exit ?? t.now; return n === null ? '–' : fmt(n); } },
        { key: 'why', label: 'State', align: 'left', hideOnPhone: true, cell: (t) => (t.exitAt ? AGENT_EXIT_REASON_LABELS[t.exitReason ?? ''] ?? t.exitReason ?? 'Closed' : 'Open') },
        { key: 'r', label: 'Result', sortBy: (t) => t.result, cell: (t) => (t.result === null ? '–' : <Money value={t.result} digits={2} />) },
        { key: 'by', label: 'Agent', align: 'left', hideOnPhone: true, cell: (t) => t.agent },
      ]} />
    </Section>
  );
}

const line = (t: InstTally) => (t.averageR === null ? 'No trade' : `${inR(t.averageR)} on average, ${t.trades} trades${t.plusMinus === null ? '' : `, give or take ${t.plusMinus.toFixed(2)}R`}`);

/** The numbers of the test, for the owner alone. A loss is shown as plainly as a gain. */
function Test({ owner }: { owner: NonNullable<InstOverview['owner']> }) {
  const t = owner.test;
  return (
    <Section title="Test of the rules" meta={t ? moment(t.finishedAt) : undefined} data-testid="inst-test">
      {!t ? <p className="text-[13px]">No test has finished yet. It runs by itself while the market is closed.</p> : (
        <>
          <p className="pb-2 text-[13px]"><Tag tone={t.passed ? 'accent' : 'amber'}>{t.passed ? 'Passed' : 'Not passed'}</Tag> {t.read} of {t.symbols} stocks{t.days && `, ${t.days.from} to ${t.days.to}`}. After charges and spread.</p>
          <ul className="pb-3 text-[13px]">{t.conditions.map((c) => <li key={c.key} className="flex gap-3 border-b border-border py-1.5"><span className={cn('w-[52px] shrink-0 text-[12px]', c.passed ? 'text-up-text' : 'text-down-text')}>{c.passed ? 'Yes' : 'No'}</span>{c.label}</li>)}</ul>
          <KeyValue items={[{ label: 'All days', value: line(t.all) }, { label: `Unseen days${t.days ? `, from ${t.days.unseenFrom}` : ''}`, value: line(t.unseen) }, { label: 'Random moments', value: line(t.random) }, ...t.without.map((w) => ({ label: `Without “${w.label.toLowerCase()}”`, value: line(w.tally) }))]} />
        </>
      )}
      <p className="pt-3 text-[12px] text-muted">Watched live so far: {owner.watched.trades === 0 ? 'nothing has finished yet.' : `${owner.watched.trades} setups, ${inR(owner.watched.averageR)} on average, had they been traded.`} 1R is the amount a trade risks.</p>
    </Section>
  );
}
