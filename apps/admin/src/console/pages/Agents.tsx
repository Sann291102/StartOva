'use client';

import { useState } from 'react';
import { Button, DataTable, KeyValue, Section, SegmentedControl, SelectInput, SidePanel, TextInput } from '@startova/ui';
import { admin, type AgentNode, type CorrelationTraceResponse, type MarketDistributionSnapshot, type RegistryComponentRow, type RunRow } from '@/lib/api';
import { TOPOLOGY } from '@/lib/agentTopology';
import { LiveLine, Room, isNow, useNow, type RoomLine, type RoomNode } from '../Room';
import { Columns, Orb, Page, State, Tile, Tiles, Wait, useAddress, useRead, useWindow, type Tone } from '../parts';
import { NONE, ago, clock, count, long, many, plain, share, took, usd, when } from '../words';

const SYSTEMS = [{ value: 'sentinel', label: 'Sentinel' }, { value: 'autonomous', label: 'Autonomous Brain' }, { value: 'startova-ai', label: 'StartOva AI' }];
const WORD: Record<RegistryComponentRow['word'], [string, Tone]> = { working: ['Working now', 'good'], idle: ['Worked today', 'good'], late: ['Late', 'wait'], failed: ['Failed', 'bad'], offline: ['Offline, market closed', 'none'], off: ['Switched off', 'none'], silent: ['Not measured', 'none'] };
const FILTERS = [{ value: 'all', label: 'All' }, { value: 'working', label: 'Working now' }, { value: 'idle', label: 'Worked today' }, { value: 'trouble', label: 'Late or failed' }, { value: 'offline', label: 'Offline' }, { value: 'silent', label: 'Silent' }];
const cadence = (ms: number | null) => (ms == null ? 'When asked' : `Every ${long(ms)}`);
export const seen = (c: RegistryComponentRow) => c.lastWorkAt ?? c.evidence.heartbeats?.[0]?.lastBeatAt ?? null;
const DOING: Record<string, string> = { queued: 'Waiting its turn', thinking: 'Thinking', sending: 'Handing on', receiving: 'Reading', done: 'Finished', error: 'Failed', idle: 'Waiting' };

/** The agents, what they hand to each other, and what the models cost (boards "Admin-Live-Agents" and "Admin-Agents"). */
export function Agents() {
  const span = useWindow();
  const [asked, setSystem] = useAddress('system', 'sentinel');
  const system = SYSTEMS.some((s) => s.value === asked) ? asked : 'sentinel';
  const [picked, setPicked] = useAddress('agent', '');
  const [filter, setFilter] = useAddress('show', 'all');
  const [history, setHistory] = useState(false);
  const [run, setRun] = useState<RunRow | null>(null);
  const now = useNow();
  const states = useRead(() => admin.agentStates(system), `s${system}`, 10_000);
  const runs = useRead(() => admin.runs({ hours: span.value, system, limit: 60 }), `r${system}${span.value}`, 10_000);
  const o = useRead(() => admin.overview(span.value), `o${span.value}`, 15_000);
  const byAgent = useRead(() => admin.aiByAgent(span.value), `a${span.value}`, 20_000);
  const calls = useRead(() => admin.aiCalls({ hours: span.value, limit: 100 }), `c${span.value}`, 20_000);
  const taraEval = useRead(admin.taraEval, 'tara-eval', 60_000);

  const roster = states.data ?? [];
  const topology = TOPOLOGY[system];
  const agent = roster.find((a) => a.name === picked) ?? roster.find((a) => a.name === topology?.centre) ?? [...roster].sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? ''))[0];
  const components = now.registry.data?.components ?? [];
  const spec = agent && components.find((c) => c.telemetry.system === system && c.telemetry.agent === agent.name);
  const place = agent && topology?.agents[agent.name];
  const mine = agent ? (runs.data ?? []).filter((r) => r.agentsRan.includes(agent.name)) : [];

  // Who hands something to this agent and to whom it hands on, as the code connects them.
  const around = (): { nodes: RoomNode[]; lines: RoomLine[]; more: number } => {
    if (!agent || !topology) return { nodes: [], lines: [], more: 0 };
    const edges = topology.edges.filter((e) => e.from === agent.name || e.to === agent.name);
    const sideOf = (id: string) => (edges.some((e) => e.from === id) ? 'in' : 'out');
    const others = Array.from(new Set(edges.map((e) => (e.from === agent.name ? e.to : e.from)))).filter((id) => id !== agent.name);
    const node = (id: string, x: number, y: number): RoomNode => {
      const other = roster.find((a) => a.name === id);
      if (other) return { id, x, y, title: other.label, sub: other.lastSeen ? (isNow(other.lastSeen) ? DOING[other.state] ?? 'Now' : ago(other.lastSeen)) : 'Not measured', tone: other.state === 'error' ? 'bad' : other.lastSeen ? (isNow(other.lastSeen) ? 'good' : 'wait') : 'none', onSelect: () => setPicked(id) };
      const end = topology.endpoints.find((e) => e.id === id);
      const feed = end?.health === 'feed' || end?.health === 'lab:market-data';
      return { id, x, y, title: end?.label ?? plain(id), sub: feed && now.ticks != null ? `${count(now.ticks)} a minute` : 'Not measured', tone: feed && now.ticks != null ? (now.ticks > 0 ? 'good' : 'wait') : 'none' };
    };
    const column = (side: 'in' | 'out') => others.filter((id) => sideOf(id) === side).slice(0, 5).map((id, i, all) => node(id, side === 'in' ? 110 : 850, 235 + (i - (all.length - 1) / 2) * 84));
    const nodes = [...column('in'), ...column('out')];
    const nowHere = isNow(agent.lastSeen);
    const lines = edges.flatMap((e): RoomLine[] => { const other = e.from === agent.name ? e.to : e.from; const n = nodes.find((x) => x.id === other); return n ? [{ from: e.from === agent.name ? 'hub' : other, to: e.to === agent.name ? 'hub' : other, live: nowHere && n.tone === 'good', bad: n.tone === 'bad', label: e.label }] : []; });
    return { nodes, lines, more: others.length - nodes.length };
  };
  const map = around();

  const d = o.data; const ai = byAgent.data?.filter((a) => a.system === system) ?? [];
  const total = ai.reduce((n, a) => n + a.calls, 0); const failed = ai.reduce((n, a) => n + a.failures, 0);
  const shown = components.filter((c) => c.kind.includes('agent') && (c.telemetry.system === system || (system === 'startova-ai' && c.process === 'startova-ai') || (system === 'sentinel' && c.telemetry.system === 'intelligence')));
  const rows = shown.filter((c) => filter === 'all' || (filter === 'trouble' ? c.word === 'late' || c.word === 'failed' : filter === 'silent' ? c.word === 'silent' || c.word === 'off' : c.word === filter));
  return (
    <div>
      <div className="px-5 max-[760px]:px-4"><LiveLine now={now} /></div>
      <Page id="agents" title="Agents and AI cost" context={<SegmentedControl label="System" options={SYSTEMS} value={system} onChange={(v) => { setSystem(v); }} />} actions={span.picker}>
        <div className="grid items-center gap-6 border-b border-border pb-5 min-[1100px]:grid-cols-[minmax(0,1fr)_300px]">
          <section aria-labelledby="talk" className="min-w-0"><div className="flex flex-wrap items-center gap-3 pb-1"><h2 id="talk" className="text-[14px] font-semibold">Who talks to whom</h2>{roster.length > 0 && <SelectInput aria-label="Agent in the middle" value={agent?.name ?? ''} onChange={(e) => setPicked(e.target.value)} className="!w-auto max-w-[260px]">{roster.map((a) => <option key={a.name} value={a.name}>{a.label}</option>)}</SelectInput>}</div>
            {!agent ? <Wait read={states} what="The agents" height="h-[320px]">{() => <p className="py-6 text-muted">No agent of this system is registered.</p>}</Wait> : <Room label={`Who ${agent.label} talks to`} hub={{ title: agent.label, sub: agent.lastSeen ? ago(agent.lastSeen) : 'Not measured', live: isNow(agent.lastSeen) }} nodes={map.nodes} lines={map.lines} note={<>Moving: both worked in the last 15 minutes. Dashed: connected in the code, nothing seen. Press an agent, or choose one above, to put it in the middle.{map.more > 0 && ` ${many(map.more, 'more is', 'more are')} connected.`}</>} />}
          </section>
          {agent && (
            <section aria-labelledby="picked" data-testid="picked-agent" data-agent={agent.name} className="rounded-[14px] border border-accent bg-card p-4">
              <h2 id="picked" className="flex items-center gap-2 pb-1 text-[15px] font-bold"><Orb tone={agent.state === 'error' ? 'bad' : agent.lastSeen ? 'good' : 'none'} beat={isNow(agent.lastSeen)} />{agent.label}</h2>
              <KeyValue items={[
                { label: 'Doing now', value: agent.lastSeen ? DOING[agent.state] ?? plain(agent.state) : 'Not measured' }, { label: 'Last seen', value: agent.lastSeen ? when(agent.lastSeen) : 'Not measured' }, { label: 'Runs', value: place ? cadence(place.cadenceMs) : spec ? cadence(spec.cadenceMs) : 'Not known' },
                { label: 'Reads', value: <span className="font-normal">{(place?.consumes ?? spec?.inputs ?? []).slice(0, 2).join(', ') || NONE}</span> }, { label: 'Writes', value: <span className="font-normal">{(place?.produces ?? spec?.outputs ?? []).slice(0, 2).join(', ') || NONE}</span> },
                { label: `In ${span.text}`, value: runs.data ? `${count(mine.length)} runs, ${count(mine.filter((r) => r.status === 'error').length)} failed` : 'Not measured' },
              ]} />
              <p className="pt-2 text-[12px] text-muted">{place?.trigger ?? spec?.trigger ?? agent.role}</p>
              <Button variant="outline" className="mt-3" onClick={() => setHistory(true)}>Run history</Button>
            </section>
          )}
        </div>
        <div className="flex flex-col gap-6 pt-5">
          <Tiles label="Models"><Tile label="Agents working now" value={now.registry.data ? count(shown.filter((c) => c.word === 'working').length) : null} note={now.registry.data && `Of ${shown.length}`} /><Tile label={`AI calls, ${span.text}`} value={total > 0 ? count(total) : null} note={total > 0 ? undefined : 'No report arrived'} /><Tile label="Usual wait" value={total > 0 ? took(ai.reduce((n, a) => n + a.avgLatencyMs * a.calls, 0) / total) : null} /><Tile label="Cost" value={total > 0 ? usd(ai.reduce((n, a) => n + a.costUsd, 0)) : null} note={d && d.ai.calls > 0 ? `All systems ${usd(d.ai.costUsd)}, from our own price list` : 'From our own price list'} /><Tile label="Good answers" value={total > 0 ? share((total - failed) / total, 1) : null} /><Tile label="Tokens" value={total > 0 ? count(ai.reduce((n, a) => n + a.promptTokens + a.completionTokens, 0)) : null} /><Tile label="Last Tara eval" value={taraEval.data?.present ? `${taraEval.data.result.passed}/${taraEval.data.result.total}` : 'None recorded'} note={taraEval.data?.present ? `${taraEval.data.result.criticalFailures} critical · ${taraEval.data.result.mode} · ${when(taraEval.data.result.at)}` : 'Run scripts/eval-tara.mjs on this server'} /></Tiles>
          <Columns side={<>
            <Section title="Live activity" divider={false}><Wait read={runs} what="The runs">{(all) => all.length === 0 ? <p className="text-[13px] text-muted">No run in this window.</p> : <ol>{all.slice(0, 8).map((r) => <li key={r.runId}><button type="button" onClick={() => setRun(r)} className="grid min-h-[38px] w-full grid-cols-[62px_12px_minmax(0,1fr)_auto] items-center gap-2 border-b border-border text-left text-[13px] hover:bg-hover"><time className="text-[12px] text-muted">{clock(r.startedAt, true)}</time><Orb tone={r.status === 'error' ? 'bad' : r.status === 'ok' ? 'good' : 'wait'} /><span className="truncate">{plain(r.trigger)}{r.symbol && `, ${r.symbol}`}</span><span className="text-[12px] text-muted">{took(r.durationMs)}</span></button></li>)}</ol>}</Wait></Section>
            <Section title="Price feed and its limits"><Wait read={now.distribution} what="The price feed">{(x) => <Feed d={x} />}</Wait></Section>
            <Follow />
          </>}>
            <Section title="Agents" meta={'"Not measured" means no report arrived. It does not mean idle.'} divider={false}><SegmentedControl label="Which agents" options={FILTERS} value={filter} onChange={setFilter} className="mb-3" /><Wait read={now.registry} what="The agents" height="h-[280px]">{() => <DataTable caption="Agents" rows={rows} rowKey={(c) => c.id} empty={<span className="text-[13px] text-muted">None here.</span>} columns={[
              { key: 'name', label: 'Agent', cell: (c) => (c.telemetry.agent && roster.some((a) => a.name === c.telemetry.agent) ? <button type="button" data-testid="agent" onClick={() => setPicked(c.telemetry.agent!)} className="text-left font-semibold hover:text-accent">{c.name}</button> : <b className="font-semibold" data-testid="agent">{c.name}</b>) }, { key: 'job', label: 'Job', align: 'left', hideOnPhone: true, cell: (c) => <span className="block max-w-[340px] truncate" title={c.responsibilities.join(' ')}>{c.responsibilities[0]}</span> },
              { key: 'seen', label: 'Last seen', cell: (c) => (seen(c) ? when(seen(c)) : '') }, { key: 'state', label: 'State', align: 'left', cell: (c) => <span title={c.reason}><State tone={WORD[c.word][1]}>{WORD[c.word][0]}</State></span> },
            ]} />}</Wait></Section>
            <Section title="Daily operations" meta="24 hours, also the ones that did nothing"><Wait read={now.registry} what="The operations">{() => <DataTable caption="Daily operations" maxHeight={420} rows={shown} rowKey={(c) => c.id} columns={[
              { key: 'name', label: 'Agent', cell: (c) => c.name }, { key: 'schedule', label: 'Schedule', align: 'left', hideOnPhone: true, cell: (c) => cadence(c.cadenceMs) }, { key: 'runs', label: 'Runs', cell: (c) => { const n = c.evidence.runs?.count24h ?? c.evidence.runs?.total24h; return n == null ? 'Not measured' : count(n); } }, { key: 'errors', label: 'Errors', cell: (c) => { const e = c.evidence.runs?.errors24h ?? c.evidence.runs?.failed24h ?? c.evidence.activity?.errors24h; return e == null ? NONE : <span className={e > 0 ? 'text-down-text' : undefined}>{count(e)}</span>; } }, { key: 'last', label: 'Last activity', cell: (c) => (seen(c) ? when(seen(c)) : 'None') },
            ]} />}</Wait></Section>
            <Section title="Every AI call" meta={span.text}><Wait read={calls} what="The calls">{(all) => <DataTable caption="AI calls" maxHeight={420} rows={all} rowKey={(c) => c.id} empty={<span className="text-[13px] text-muted">None in this window. Each row will show the model, the wait, tokens and cost.</span>} columns={[
              { key: 'when', label: 'When', cell: (c) => when(c.createdAt) }, { key: 'who', label: 'Agent', align: 'left', cell: (c) => plain(c.agent) }, { key: 'model', label: 'Model', align: 'left', hideOnPhone: true, cell: (c) => c.model }, { key: 'wait', label: 'Wait', cell: (c) => took(c.latencyMs) }, { key: 'tokens', label: 'Tokens', hideOnPhone: true, cell: (c) => count(c.promptTokens + c.completionTokens) }, { key: 'cost', label: 'Cost', cell: (c) => usd(c.costUsd) }, { key: 'result', label: 'Result', align: 'left', cell: (c) => <span title={c.error ?? undefined}><State tone={c.status === 'ok' ? 'good' : 'bad'}>{c.status === 'ok' ? 'Good' : plain(c.status)}</State></span> },
            ]} />}</Wait></Section>
          </Columns>
        </div>
        <SidePanel open={history} title={`Run history, ${agent?.label ?? ''}`} onClose={() => setHistory(false)}><p className="pb-2 text-[12px] text-muted">The runs of the last {span.text} it took part in, newest first.</p>{mine.length === 0 ? <p>None in this window.</p> : <ul>{mine.map((r) => <li key={r.runId}><button type="button" onClick={() => { setHistory(false); setRun(r); }} className="flex min-h-[44px] w-full items-center justify-between gap-3 border-b border-border text-left text-[13px] hover:bg-hover"><span><Orb tone={r.status === 'error' ? 'bad' : 'good'} className="mr-2" />{when(r.startedAt)}<span className="block pl-[17px] text-[12px] text-muted">{plain(r.trigger)}{r.symbol && `, ${r.symbol}`}</span></span><span className="text-muted">{took(r.durationMs)}</span></button></li>)}</ul>}</SidePanel>
        <Run run={run} roster={roster} onClose={() => setRun(null)} />
      </Page>
    </div>
  );
}

function Run({ run, roster, onClose }: { run: RunRow | null; roster: readonly AgentNode[]; onClose: () => void }) {
  const read = useRead(run ? () => admin.run(run.runId) : null, `run${run?.runId ?? ''}`, 60_000);
  const name = (n: string | null) => (n ? roster.find((a) => a.name === n)?.label ?? plain(n) : '');
  return (
    <SidePanel open={run !== null} title="One run" onClose={onClose}>
      {run && <><KeyValue items={[{ label: 'Started', value: when(run.startedAt) }, { label: 'Why', value: plain(run.trigger) }, { label: 'Market', value: run.symbol ?? NONE }, { label: 'Took', value: took(run.durationMs) }, { label: 'Result', value: run.status === 'error' ? 'Failed' : run.surfaced ? 'Shown' : 'Kept silent' }]} />{run.error && <p className="pt-2 text-down-text">{run.error}</p>}
        <Wait read={read} what="The steps">{(r) => <ol className="pt-3">{r.activity.map((a) => <li key={a.id} className="grid grid-cols-[62px_minmax(0,1fr)_auto] gap-2 border-b border-border py-1.5 text-[13px]"><time className="text-[12px] text-muted">{clock(a.createdAt, true)}</time><span>{name(a.agent)}: {(DOING[a.state] ?? plain(a.state)).toLowerCase()}{a.peer && ` (${name(a.peer)})`}{a.detail && <span className="block break-words text-[12px] text-muted">{a.detail}</span>}</span><span className="text-[12px] text-muted">{a.durationMs == null ? '' : took(a.durationMs)}</span></li>)}{r.activity.length === 0 && <li className="text-[13px] text-muted">No step was recorded.</li>}</ol>}</Wait></>}
    </SidePanel>
  );
}

function Feed({ d }: { d: MarketDistributionSnapshot }) {
  const r = d.bridge?.reported;
  if (!r) return <p className="text-[13px] text-muted">{d.bridgeNote ?? 'The feed has not reported.'}</p>;
  const live = r.liveness; const list = r.scripMaster; const left = r.credential?.minutesLeft; const paused = Object.entries(r.coordinator?.families ?? {}).filter(([, f]) => f.breakerOpen).map(([n]) => plain(n));
  return <div data-testid="feed-reliability"><KeyValue items={[
    { label: 'Last heard', value: <span data-testid="feed-last-heard">{live?.lastActivityAt ? ago(live.lastActivityAt) : '—'}</span> }, { label: 'Silent connections replaced', value: <span data-testid="feed-silence-reconnects">{live ? live.silenceReconnects : '—'}</span> },
    { label: 'Broker sign-in', value: <span data-testid="feed-token-left">{left == null ? 'Not measured' : left < 0 ? 'Ended' : `${long(left * 60_000)} left`}</span> }, { label: 'List of stocks', value: <span data-testid="feed-scrip-master">{!list?.source ? '—' : list.source === 'download' ? 'fresh download' : `saved copy, ${list.cacheAgeHours ?? '?'} h old`}</span> },
    { label: 'Option prices arriving', value: <span data-testid="feed-option-legs">{r.optionLegs ? r.optionLegs.streaming : '—'}</span> }, { label: 'Dhan requests', value: <span data-testid="feed-rest-budget">{!r.coordinator ? '—' : paused.length > 0 ? `Paused: ${paused.join(', ')}` : 'Inside the limit'}</span> }, { label: 'Rate-limit events', value: r.coordinator ? count(r.coordinator.rateLimitEvents) : 'Not measured' },
  ]} /></div>;
}

/** Any number of a run, a decision, an order or a trade, and everything that belongs to it. */
function Follow() {
  const [asked, setAsked] = useAddress('trace', '');
  const [id, setId] = useState(asked);
  const read = useRead<CorrelationTraceResponse>(asked ? () => admin.observability.trace(asked) : null, `trace${asked}`, 300_000);
  return <Section title="Follow one number" meta="A run, decision, order or trade"><form className="flex gap-2 pb-2" onSubmit={(e) => { e.preventDefault(); setAsked(id.trim()); }}><TextInput aria-label="Number" value={id} maxLength={120} onChange={(e) => setId(e.target.value)} /><Button type="submit" variant="outline">Follow</Button></form>{asked && <Wait read={read} what="This number">{(t) => <ol>{t.stages.map((s) => <li key={s.stage} className="grid grid-cols-[14px_minmax(0,1fr)_auto] gap-2 border-b border-border py-1.5 text-[13px]"><Orb tone={s.present ? 'good' : 'none'} className="mt-1" /><span><b className="font-semibold">{plain(s.stage)}</b><span className="block text-[12px] text-muted">{s.summary}</span></span><span className="text-[12px] text-muted">{s.at ? clock(s.at, true) : ''}</span></li>)}</ol>}</Wait>}</Section>;
}
