'use client';

import { useMemo, useState } from 'react';
import { Change, DataTable, KeyValue, Section, SegmentedControl, SelectInput, SidePanel, Skeleton, Tag, Unavailable, buttonClasses, cn, type DataColumn } from '@startova/ui';
import { fmt } from '@/lib/format';
import { useAgentDetail, useDecisions, usePins, usePipeline, useWorkstationActivity, useWorkstationAgents, useWorkstationMarket, type DecisionRow, type PipelineRun, type StageKey, type WorkstationAgent } from '@/lib/intelligence/api';
import { triggerLabel } from '@/lib/intelligence/words';
import { CHECK_WORDS, type CheckKey } from '@/lib/intelligence/stage/checks';
import { move, type StageDay } from '@/lib/intelligence/stage/day';
import { sectorMoves } from '@/lib/intelligence/stage/filter';
import { Autopilot } from './Autopilot';

const time = (iso: string | null | undefined, seconds = false) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds && { second: '2-digit' }), timeZone: 'Asia/Kolkata' }) : null);
const stocks = (n: number) => `${n} ${n === 1 ? 'stock' : 'stocks'}`;

/** What each step counts. The numbers are the server's; a step is a count of its own and not always a part of the step before. */
const STEPS: Record<StageKey, { unit: string; title: (n: number) => string; text: string }> = {
  market_scan: { unit: 'read', title: (n) => `${n} symbols went into the pass`, text: 'The F&O stocks of NSE and the headline indices.' },
  market_structure: { unit: 'with candles', title: (n) => `${n} had closed candles to read`, text: 'Only finished 5-minute candles count. The one being formed is never used.' },
  zone_detect: { unit: 'with a setup', title: (n) => `${stocks(n)} left an order block or a gap that still stands`, text: 'A place where price left quickly, not broken since.' },
  liquidity: { unit: 'swept a swing', title: (n) => `${stocks(n)} swept an earlier swing in the last hour`, text: 'Price went past an earlier high or low and came back.' },
  timeframes: { unit: 'longer charts agree', title: (n) => `Longer charts point the same way for ${stocks(n)}`, text: 'The 15-minute and the 1-hour chart against the setup.' },
  setup: { unit: 'open records', title: (n) => `${n} ${n === 1 ? 'record is' : 'records are'} open`, text: 'Waiting for price to come back, or price is there now.' },
  risk: { unit: 'hold every check', title: (n) => `${n} open ${n === 1 ? 'record holds' : 'records hold'} every deciding check`, text: 'The checks that decide are fixed, and the same for every stock.' },
  decision: { unit: 'in a retest now', title: (n) => `${n} of those ${n === 1 ? 'is' : 'are'} in a retest now`, text: 'A record says what was seen. It places no order.' },
};

/** Board "Intelligence-Activity": the last pass, the agents, their runs, the market in counts, my watch and the paper autopilot. */
export function Agents({ day, onOpen }: { day: StageDay; onOpen: (symbol: string) => void }) {
  return (
    <div className="flex-1 pb-6" data-testid="intel-agents-view">
      <Pass onOpen={onOpen} />
      <div className="grid grid-cols-2 gap-x-7 gap-y-5 pt-4 max-[1100px]:grid-cols-1">
        <Roster />
        <Runs />
        <Counts day={day} onOpen={onOpen} />
        <Autopilot />
      </div>
    </div>
  );
}

function Pass({ onOpen }: { onOpen: (symbol: string) => void }) {
  const q = usePipeline();
  const [step, setStep] = useState<StageKey | null>(null);
  if (q.isPending) return <Skeleton className="h-[300px] w-full" />;
  if (!q.data || q.data.status !== 'ok') return <Unavailable className="py-4" reason="The last pass cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} />;
  const { latest, lastOk, stages } = q.data;
  const run: PipelineRun | null = latest?.status === 'running' ? latest : (lastOk ?? latest);
  if (!run) return <p className="py-4 text-[14px]" data-testid="intel-pass" data-status="none">No pass has run yet. One runs on every closed 5-minute candle while the market is open.</p>;
  const counts = stages.map((s) => ({ ...s, now: run.stages.find((x) => x.key === s.key) }));
  const chosen = counts.find((s) => s.key === step) ?? null;
  const read = counts[0]?.now?.count ?? 0;
  const open = run.outcome?.setups ?? counts.find((s) => s.key === 'setup')?.now?.count ?? 0;
  const took = run.finishedAt ? (Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000 : null;
  const words = chosen ? { title: STEPS[chosen.key].title(chosen.now?.count ?? 0), text: STEPS[chosen.key].text } : { title: run.status === 'running' ? `A pass is running: ${read} symbols` : `${read} symbols went in, ${open} ${open === 1 ? 'record is' : 'records are'} open`, text: 'Eight steps, each a count of what was seen. Press a step to read what it means.' };
  return (
    <section aria-label="The last pass" data-testid="intel-pass" data-status={run.status}>
      <p className="text-[12px] text-muted">
        A pass runs on every closed 5-minute candle while the market is open. {run.status === 'running' ? `This one began ${time(run.startedAt, true)} IST.` : `Last pass ${time(run.finishedAt ?? run.startedAt)} IST${took !== null ? `, ${took.toFixed(1)} seconds` : ''}.`}
        {latest && latest.status !== 'ok' && latest.status !== 'running' && <Tag tone="amber" className="ml-2">{latest.status === 'credential' ? 'The newest pass stopped: the market-data login has to be renewed' : 'The newest pass did not finish'}, {time(latest.startedAt)} IST</Tag>}
      </p>
      <div aria-live="polite" className="min-h-[58px] pt-1.5"><h2 className="text-[21px] font-bold leading-tight">{words.title}</h2><p className="pt-1 text-[13.5px]">{words.text}</p></div>
      <ol className="grid grid-cols-8 max-[900px]:grid-cols-4 max-[760px]:grid-cols-2">
        {counts.map((s) => (
          <li key={s.key}>
            <button type="button" data-testid="intel-step" data-key={s.key} data-count={s.now?.count ?? ''} aria-current={step === s.key ? 'step' : undefined} onClick={() => setStep(step === s.key ? null : s.key)} className="flex h-full w-full flex-col gap-px border-t-[3px] border-border2 px-2.5 pb-2 pt-2 text-left text-[13px] hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
              <span>{s.label}</span><b className="text-[22px] leading-tight tabular-nums">{s.now?.finishedAt || run.status !== 'running' ? (s.now?.count ?? '–') : '…'}</b><span className="text-[12px] opacity-80">{STEPS[s.key].unit}</span>
            </button>
          </li>
        ))}
      </ol>
      <Bands counts={counts.map((s) => s.now?.count ?? 0)} chosen={counts.findIndex((s) => s.key === step)} />
      <p className="pb-2 text-[12px] text-muted"><span className="max-[900px]:hidden">The higher the band, the more stocks. </span>Steps three to five each count on their own; a stock can be in one and not in the next.</p>
      {(step === 'setup' || step === 'risk' || step === 'decision') && <OpenRecords step={step} onOpen={onOpen} />}
    </section>
  );
}

/** The eight counts as one band. Only its height says something. */
function Bands({ counts, chosen }: { counts: number[]; chosen: number }) {
  const most = Math.max(1, ...counts);
  const w = 1452 / counts.length;
  const h = (n: number) => (n === 0 ? 0 : Math.max(1.5, (n / most) * 62));
  const edge = (sign: 1 | -1, list: number[]) => list.map((n, i) => {
    const y = 70 + sign * h(n);
    const next = list[i + 1];
    const from = `${i ? 'L' : ''}${(i * w + w * 0.14).toFixed(1)} ${y.toFixed(1)}H${(i * w + w * 0.62).toFixed(1)}`;
    if (next === undefined) return from;
    const a = i * w + w * 0.62;
    const b = (i + 1) * w + w * 0.14;
    return `${from}C${((a + b) / 2).toFixed(1)} ${y.toFixed(1)} ${((a + b) / 2).toFixed(1)} ${(70 + sign * h(next)).toFixed(1)} ${b.toFixed(1)} ${(70 + sign * h(next)).toFixed(1)}`;
  }).join('');
  return (
    <svg viewBox="0 0 1452 140" className="my-2 block w-full max-[900px]:hidden" preserveAspectRatio="none" height="140" role="img" aria-label={`Stocks at each step: ${counts.join(', ')}`}>
      {chosen >= 0 && <rect x={chosen * w} y="0" width={w} height="140" fill="var(--hover)" />}
      <path d={`M${edge(-1, counts)}`} fill="none" stroke="var(--text)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
      <path d={`M${edge(1, counts)}`} fill="none" stroke="var(--text)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
      {counts.map((n, i) => <rect key={i} x={i * w + w * 0.14} y={70 - h(n)} width={w * 0.48} height={2 * h(n)} fill="var(--accent)" opacity={chosen < 0 || chosen === i ? 0.75 : 0.3} />)}
    </svg>
  );
}

function OpenRecords({ step, onOpen }: { step: 'setup' | 'risk' | 'decision'; onOpen: (symbol: string) => void }) {
  const q = useDecisions();
  if (q.isPending) return <Skeleton className="h-24 w-full" />;
  if (q.data?.status !== 'ok') return <Unavailable reason={q.data?.status === 'no_pass' ? 'No finished pass to list yet.' : 'The open records cannot be listed right now.'} onRetry={() => void q.refetch()} busy={q.isFetching} />;
  const rows = q.data.rows.filter((r) => step === 'setup' || (step === 'risk' ? r.stage !== 'setup' : r.stage === 'decision'));
  const columns: DataColumn<DecisionRow>[] = [
    { key: 's', label: 'Stock', align: 'left', sortBy: (r) => r.symbol, cell: (r) => <Open symbol={r.symbol} onOpen={onOpen} /> },
    { key: 'side', label: 'Side', align: 'left', sortBy: (r) => r.side, cell: (r) => (r.side === 'bull' ? 'Bullish' : 'Bearish') },
    { key: 'sector', label: 'Sector', align: 'left', sortBy: (r) => r.sector, hideOnPhone: true, cell: (r) => r.sector ?? <span className="text-muted">–</span> },
    { key: 'state', label: 'Setup', align: 'left', sortBy: (r) => r.stateLabel, cell: (r) => r.stateLabel },
    { key: 'gate', label: 'Deciding checks', sortBy: (r) => r.gate.held / Math.max(1, r.gate.of), cell: (r) => `${r.gate.held} of ${r.gate.of}` },
    { key: 'back', label: 'Not held', align: 'left', hideOnPhone: true, cell: (r) => <span className="text-muted">{r.gate.blocking.map((b) => CHECK_WORDS[b.key as CheckKey] ?? b.label).join('; ') || 'None'}</span> },
  ];
  return <div data-testid="intel-open-records"><DataTable caption="Open records at this step" rows={rows} rowKey={(r) => `${r.symbol}${r.side}`} columns={columns} maxHeight={330} empty="No record is at this step." /></div>;
}

const Open = ({ symbol, onOpen }: { symbol: string; onOpen: (symbol: string) => void }) => <button type="button" onClick={() => onOpen(symbol)} className="font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">{symbol}</button>;

function Roster() {
  const q = useWorkstationAgents();
  const [which, setWhich] = useState<'all' | 'errors'>('all');
  const [open, setOpen] = useState<WorkstationAgent | null>(null);
  // Who works most stands first; the server's order decides between equals.
  const agents = useMemo(() => [...(q.data ?? [])].sort((a, b) => b.runs24h - a.runs24h), [q.data]);
  const rows = which === 'all' ? agents : agents.filter((a) => a.word === 'failed' || a.errors24h > 0);
  const columns: DataColumn<WorkstationAgent>[] = [
    { key: 'n', label: 'Agent', align: 'left', sortBy: (a) => a.label, cell: (a) => <button type="button" data-testid="intel-agent" data-agent={a.name} onClick={() => setOpen(a)} className="text-left font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">{a.label}</button> },
    { key: 's', label: 'State', align: 'left', sortBy: (a) => a.wordLabel, cell: (a) => <span data-word={a.word}>{a.word === 'failed' || a.word === 'late' ? <Tag tone="amber">{a.wordLabel}</Tag> : a.wordLabel}</span> },
    { key: 'r', label: 'Runs, 24 h', sortBy: (a) => a.runs24h, cell: (a) => a.runs24h },
    { key: 'e', label: 'Errors', hideOnPhone: true, sortBy: (a) => a.errors24h, cell: (a) => a.errors24h },
  ];
  return (
    <Section title="Agents" data-testid="intel-roster" actions={<SegmentedControl label="Which agents" value={which} onChange={setWhich} options={[{ value: 'all', label: `All, ${agents.length}` }, { value: 'errors', label: 'Errors' }]} />}>
      {q.isPending ? <Skeleton className="h-[300px] w-full" /> : !q.data ? <Unavailable reason="The agents cannot be listed right now." onRetry={() => void q.refetch()} busy={q.isFetching} />
        : <DataTable caption="Agents" rows={rows} rowKey={(a) => `${a.system}${a.name}`} columns={columns} maxHeight={330} empty="No agent reported an error in the last 24 hours." />}
      <AgentPanel agent={open} onClose={() => setOpen(null)} />
    </Section>
  );
}

function AgentPanel({ agent, onClose }: { agent: WorkstationAgent | null; onClose: () => void }) {
  const q = useAgentDetail(agent?.system ?? null, agent?.name ?? null);
  const d = q.data;
  return (
    <SidePanel open={agent !== null} title={agent?.label ?? ''} onClose={onClose}>
      {!agent ? null : (
        <div className="flex flex-col gap-5 text-[13px]" data-testid="intel-agent-panel" data-agent={agent.name}>
          <p>{agent.role}</p>
          {q.isError && !d ? <Unavailable reason="More about this agent cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : !d ? <Skeleton className="h-48 w-full" /> : (
            <>
              <KeyValue items={[
                { label: 'State', value: agent.wordLabel },
                { label: 'Runs in 24 hours', value: d.health.runs24h },
                { label: 'Failed', value: d.health.failed24h },
                { label: 'Last run', value: d.health.lastRunAt ? `${time(d.health.lastRunAt)} IST` : 'None in 24 hours' },
                ...(d.health.medianMs !== null ? [{ label: 'Usual time for a run', value: `${(d.health.medianMs / 1000).toFixed(1)} seconds` }] : []),
              ]} />
              <div><h3 className="font-semibold">Reads</h3><p className="text-muted">{d.inputs.join(', ') || 'Nothing listed'}</p><h3 className="pt-2 font-semibold">Writes</h3><p className="text-muted">{d.outputs.join(', ') || 'Nothing listed'}</p></div>
              {d.votes && <div><h3 className="font-semibold">Its votes in the last pass</h3><p>On {d.votes.setups} open {d.votes.setups === 1 ? 'record' : 'records'}: {d.votes.agree} agree, {d.votes.disagree} do not, {d.votes.abstain} could not be read.</p></div>}
              <div>
                <h3 className="pb-1 font-semibold">Latest reports</h3>
                {d.findingsWithheld ? <p className="text-muted">What this agent writes is not shown here.</p> : d.findings.length === 0 ? <p className="text-muted">None in the last 24 hours.</p> : <ul>{d.findings.slice(0, 12).map((f, i) => <li key={`${f.at}${i}`} className="grid grid-cols-[46px_1fr] gap-2 border-b border-border py-1.5"><span className="text-muted">{time(f.at)}</span><span>{f.detail}</span></li>)}</ul>}
              </div>
            </>
          )}
        </div>
      )}
    </SidePanel>
  );
}

function Runs() {
  const [agent, setAgent] = useState('');
  const agents = useWorkstationAgents().data ?? [];
  const q = useWorkstationActivity({ system: 'all', agent: agent || undefined, limit: 25 });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const label = useMemo(() => new Map(agents.map((a) => [a.name, a.label])), [agents]);
  return (
    <Section title="Reports" meta="Newest first" data-testid="intel-runs" actions={<SelectInput aria-label="Filter by agent" value={agent} onChange={(e) => setAgent(e.target.value)} className="!w-[190px]"><option value="">All agents</option>{agents.map((a) => <option key={`${a.system}${a.name}`} value={a.name}>{a.label}</option>)}</SelectInput>}>
      {q.isPending ? <Skeleton className="h-[300px] w-full" /> : !q.data ? <Unavailable reason="The reports cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : items.length === 0 ? <p className="text-[13px] text-muted">{agent ? 'No report from this agent in the last 24 hours.' : 'No agent has run yet.'}</p> : (
        <div className="max-h-[330px] overflow-auto" tabIndex={0} role="group" aria-label="Reports">
          <ul className="text-[13px]">
            {items.map((r) => (
              <li key={r.runId} data-testid="intel-run" className="grid min-h-[31px] grid-cols-[46px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-border">
                <time dateTime={r.startedAt} className="text-muted">{time(r.startedAt)}</time>
                <span className="truncate" title={r.agentsRan.map((a) => label.get(a) ?? a).join(', ')}><b>{triggerLabel(r.trigger)}</b>{r.symbol && `, ${r.symbol}`}{r.agentsRan.length > 0 && <span className="text-muted"> {r.agentsRan.length === 1 ? (label.get(r.agentsRan[0]!) ?? '1 agent') : `${r.agentsRan.length} agents`}</span>}</span>
                <span className={cn(r.failed && 'text-down-text')}>{r.status === 'running' ? 'Running' : r.failed ? 'Failed' : r.durationMs !== null ? `${(r.durationMs / 1000).toFixed(1)} s` : 'Done'}</span>
              </li>
            ))}
          </ul>
          {q.hasNextPage && <button type="button" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()} className={buttonClasses({ variant: 'outline', className: 'mt-2' })}>{q.isFetchingNextPage ? 'Loading' : 'Show older ones'}</button>}
        </div>
      )}
    </Section>
  );
}

function Counts({ day, onOpen }: { day: StageDay; onOpen: (symbol: string) => void }) {
  const q = useWorkstationMarket();
  const m = q.data?.status === 'ok' ? q.data : null;
  const sectors = useMemo(() => sectorMoves(day.stocks), [day.stocks]);
  const pins = usePins();
  const best = sectors[0];
  const worst = sectors[sectors.length - 1];
  const watch = (pins.data?.pins ?? []).map((p) => ({ symbol: p.symbol, stock: day.stocks.find((s) => s.symbol === p.symbol) ?? null }));
  const of = m?.universe.ranked ?? 0;
  return (
    <Section title="The market in plain counts" data-testid="intel-counts">
      {q.isPending ? <Skeleton className="h-[220px] w-full" /> : !m ? <Unavailable reason={q.data?.status === 'disabled' ? 'The market is not shown here at the moment.' : 'There are no prices to count right now.'} onRetry={() => void q.refetch()} busy={q.isFetching} /> : (
        <KeyValue items={[
          { label: 'Above yesterday’s close', value: `${m.breadth.advancing} of ${of}` },
          { label: 'Above their own open', value: `${m.breadth.aboveOpen} of ${of}` },
          { label: 'Near the high of their day', value: m.breadth.nearHigh },
          { label: 'Near the low of their day', value: m.breadth.nearLow },
          { label: 'Middle stock', value: move(m.breadth.medianChangePct) },
          ...(best && worst && best !== worst ? [{ label: 'Strongest sector, its middle stock', value: `${best.sector} ${move(best.median)}` }, { label: 'Weakest sector, its middle stock', value: `${worst.sector} ${move(worst.median)}` }] : []),
        ]} />
      )}
      <h3 className="pb-1 pt-5 text-[13px] font-semibold">My watch</h3>
      {pins.isPending ? <Skeleton className="h-16 w-full" /> : !pins.data ? <Unavailable reason="Your watch cannot be loaded right now." onRetry={() => void pins.refetch()} busy={pins.isFetching} />
        : <div data-testid="intel-watch"><DataTable caption="My watch" rows={watch} rowKey={(w) => w.symbol} empty={`Open a stock and press “Pin to my watch”. Up to ${pins.data.max} stay here.`} columns={[
          { key: 's', label: 'Stock', align: 'left', sortBy: (w) => w.symbol, cell: (w) => <Open symbol={w.symbol} onOpen={onOpen} /> },
          { key: 'p', label: 'Price', sortBy: (w) => w.stock?.ltp, cell: (w) => (w.stock ? fmt(w.stock.ltp) : <span className="text-muted">No price</span>) },
          { key: 'd', label: 'Day', sortBy: (w) => w.stock?.pct, cell: (w) => <Change value={w.stock?.pct} /> },
          { key: 'u', label: 'Setup', align: 'left', sortBy: (w) => w.stock?.state, cell: (w) => w.stock?.state ?? <span className="text-muted">No setup now</span> },
        ]} /></div>}
    </Section>
  );
}
