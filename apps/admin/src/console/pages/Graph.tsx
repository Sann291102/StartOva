'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, DataTable, Field, KeyValue, Section, SegmentedControl, SelectInput, Skeleton, Tag, TextInput } from '@startova/ui';
import type { GraphCanvasHandle } from '@/components/graph/GraphCanvas';
import { admin } from '@/lib/api';
import { KIND_LABEL, KNOWLEDGE_VIEW_KINDS, NEURAL_VIEW_KINDS, nodeColor, systemGraph, type GraphDomain, type GraphFilter, type GraphNodeDto, type NodeKind, type RelationType, type SignalPath } from '@/lib/graph';
import { useSystemGraph, type SystemGraphState } from '@/lib/useSystemGraph';
import { Columns, Figures, Page, State, Wait, useAsk, useRead, type Tone } from '../parts';
import { ago, clock, count, plain, share, took, when } from '../words';

const Canvas = dynamic(() => import('@/components/graph/GraphCanvas').then((m) => m.GraphCanvas), { ssr: false, loading: () => <Skeleton className="h-full w-full" /> });

const SINCE = [['', 'Any time'], ['1', '1 hour'], ['6', '6 hours'], ['24', '24 hours'], ['168', '7 days'], ['720', '30 days']] as const;
const DETAIL = [['0', 'Hubs only'], ['1', 'Middle'], ['2', 'Everything']] as const;
const HOW_MANY = [120, 260, 500, 900];

/** What is shown of the graph. The server does the choosing. */
function Filters({ graph, kinds }: { graph: SystemGraphState; kinds: readonly NodeKind[] }) {
  const f = graph.filter; const set = (change: Partial<GraphFilter>) => graph.setFilter({ ...f, ...change });
  const one = <T extends string>(label: string, value: string, options: ReadonlyArray<readonly [string, string]>, onChange: (v: T | '') => void) => <Field label={label}>{(c) => <SelectInput {...c} value={value} onChange={(e) => onChange(e.target.value as T | '')}>{options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</SelectInput>}</Field>;
  const slide = (label: string, key: 'minConfidence' | 'minImportance' | 'minActivity') => <Field label={`${label}${f[key] ? `: ${share(f[key]!)}` : ''}`}>{(c) => <input {...c} type="range" min={0} max={0.9} step={0.1} value={f[key] ?? 0} onChange={(e) => set({ [key]: Number(e.target.value) || undefined })} className="h-6 w-full accent-[var(--fill)]" />}</Field>;
  const m = graph.meta;
  return (
    <section aria-label="What is shown" className="flex flex-col gap-3">
      {one<NodeKind>('Type', f.kinds?.length === 1 ? f.kinds[0]! : '', [['', 'All types'], ...(m?.kinds ?? []).filter((k) => kinds.includes(k.id)).map((k) => [k.id, `${KIND_LABEL[k.id]} (${k.count})`] as const)], (v) => set({ kinds: v ? [v] : [...kinds] }))}
      {one<RelationType>('Connection', f.relations?.[0] ?? '', [['', 'All'], ...(m?.relations ?? []).filter((r) => r.count > 0).map((r) => [r.id, `${plain(r.label)} (${r.count})`] as const)], (v) => set({ relations: v ? [v] : undefined }))}
      {one<GraphDomain>('Area', f.domains?.[0] ?? '', [['', 'All areas'], ...(m?.domains ?? []).map((d) => [d.id, `${plain(d.id)} (${d.count})`] as const)], (v) => set({ domains: v ? [v] : undefined }))}
      {one('Seen in', f.sinceHours ? String(f.sinceHours) : '', SINCE, (v) => set({ sinceHours: v ? Number(v) : undefined }))}
      {slide('Confidence at least', 'minConfidence')}{slide('Importance at least', 'minImportance')}{slide('Activity at least', 'minActivity')}
      {one('Detail', String(f.maxTier ?? 2), DETAIL, (v) => set({ maxTier: Number(v) as 0 | 1 | 2 }))}
      {one('Most shown', String(f.limit ?? 260), HOW_MANY.map((n) => [String(n), String(n)] as const), (v) => set({ limit: Number(v) }))}
    </section>
  );
}

const shown = (v: unknown) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join(', ') : null);
/** Everything known about the selected part. */
function Picked({ id, onPick, onOpen }: { id: string; onPick: (id: string) => void; onOpen: (id: string) => void }) {
  const read = useRead(() => systemGraph.node(id), `node${id}`, 60_000);
  return (
    <Section title="Selected" divider={false}><Wait read={read} what="This part">{(d) => {
      const n = d.node; const links = [...d.outgoing.map((r) => ({ ...r, key: `o${r.edge.id}` })), ...d.incoming.map((r) => ({ ...r, key: `i${r.edge.id}` }))];
      return (
        <div data-testid="graph-picked">
          <h3 className="flex items-center gap-2 break-words pb-1 font-bold"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: nodeColor(n) }} />{n.label}</h3>{n.summary && <p className="pb-2 text-[13px] text-muted">{n.summary}</p>}
          <KeyValue items={[{ label: 'Kind', value: KIND_LABEL[n.kind] }, { label: 'Connections', value: count(n.degree) }, { label: 'Seen', value: n.lastSeen ? ago(n.lastSeen) : 'Not recorded' }, { label: 'Known from', value: { code: 'Running code', database: 'Saved records', vault: 'Written notes' }[n.source] }, ...(n.status ? [{ label: 'State', value: plain(n.status) }] : []), { label: 'Importance', value: share(n.importance) }, { label: 'Confidence', value: share(n.confidence) },
            ...Object.entries(n.detail ?? {}).flatMap(([k, v]) => { const t = shown(v); return t ? [{ label: plain(k.replace(/([a-z])([A-Z])/g, '$1 $2')), value: <span className="line-clamp-3 break-words font-normal">{t}</span> }] : []; }).slice(0, 8)]} />
          <Button variant="outline" className="mt-3" onClick={() => onOpen(n.id)}>Show neighbours</Button>
          {links.length > 0 && <><h3 className="pb-1 pt-4 text-[13px] font-semibold">Connected with</h3><ul className="max-h-[260px] overflow-auto">{links.slice(0, 60).map((r) => <li key={r.key}><button type="button" title={r.edge.evidence} onClick={() => onPick(r.node.id)} className="flex min-h-[32px] w-full justify-between gap-3 border-b border-border text-left text-[13px] hover:bg-hover"><span className="truncate">{r.node.label}</span><span className="shrink-0 text-[12px] text-muted">{r.label}</span></button></li>)}</ul></>}
          {d.events.length > 0 && <><h3 className="pb-1 pt-4 text-[13px] font-semibold">What happened</h3><ul>{d.events.slice(0, 8).map((e, i) => <li key={`${e.at}${i}`} className="flex justify-between gap-3 border-b border-border py-1 text-[13px]"><span className="truncate" title={e.detail}>{e.label}</span><span className="shrink-0 text-[12px] text-muted">{when(e.at)}</span></li>)}</ul></>}
        </div>
      );
    }}</Wait></Section>
  );
}

function Picture({ graph, kinds, first, children }: { graph: SystemGraphState; kinds: readonly NodeKind[]; first: 'force' | 'layered'; children?: ReactNode }) {
  const [mode, setMode] = useState(first);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<GraphNodeDto[] | null>(null);
  const [focusId, setFocus] = useState<string | null>(null);
  const canvas = useRef<GraphCanvasHandle | null>(null);
  const { setSelected, selected } = graph;
  const pick = useCallback((id: string) => { setSelected([id]); setFocus(id); setTimeout(() => setFocus(null), 400); }, [setSelected]);
  const find = async (e: FormEvent) => { e.preventDefault(); if (!q.trim()) return setHits(null); try { setHits(await systemGraph.search(q.trim(), 12, { kinds: [...kinds] })); } catch { setHits([]); } };
  return (
    <Columns side={<>{selected[0] && <Picked id={selected[0]} onPick={pick} onOpen={graph.expand} />}<Filters graph={graph} kinds={kinds} /></>}>
      <div>
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <SegmentedControl label="How it is drawn" options={[{ value: 'force', label: 'Graph' }, { value: 'layered', label: 'Neural' }]} value={mode} onChange={setMode} />
          <Button variant="outline" onClick={() => canvas.current?.fit()}>Fit</Button><Button variant="outline" onClick={() => { graph.collapseAll(); setSelected([]); canvas.current?.reset(); }}>Reset</Button><Button variant="outline" aria-pressed={graph.paused} onClick={() => graph.setPaused(!graph.paused)}>{graph.paused ? 'Go on' : 'Pause'}</Button>
          <form onSubmit={(e) => void find(e)} role="search" className="min-w-[200px] flex-1 max-w-[280px]"><TextInput aria-label="Find a part" placeholder="Find a part" value={q} maxLength={80} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setHits(null); }} /></form>
          <State tone={graph.live ? 'good' : 'wait'}>{graph.live ? 'Live' : 'Not live'}</State>
        </div>
        {hits && <ul aria-label="Found" className="mb-3 flex flex-wrap gap-1.5">{hits.length === 0 ? <li className="text-[13px] text-muted">No part has this name.</li> : hits.map((h) => <li key={h.id}><Button size="sm" variant="outline" onClick={() => pick(h.id)}>{h.label}<span className="text-[12px] text-muted">{KIND_LABEL[h.kind]}</span></Button></li>)}</ul>}
        {graph.error && <p role="alert" className="pb-2 text-down-text">{graph.error}</p>}
        <div className="h-[560px] overflow-hidden rounded-card border border-border max-[760px]:h-[380px]"><Canvas slice={graph.slice} mode={mode} selected={selected} onSelectionChange={setSelected} onExpand={graph.expand} onCollapse={graph.collapse} events={graph.events} truncated={graph.slice?.truncated ?? []} focusId={focusId} paused={graph.paused} onReady={(h) => { canvas.current = h; }} /></div>
        <p className="pt-2 text-[12px] text-muted">Drag to move, turn the wheel to come closer, press a part to see it, twice for its neighbours. Without a mouse: find a part by its name, then follow its connections in the list.</p>
      </div>
      {children}
    </Columns>
  );
}

function useMinute(graph: SystemGraphState) {
  const [n, setN] = useState(0);
  const { events } = graph;
  useEffect(() => { const look = () => setN(events.filter((e) => e.at >= Date.now() - 60_000).length); look(); const t = setInterval(look, 4_000); return () => clearInterval(t); }, [events]);
  return n;
}
const Missing = ({ graph }: { graph: SystemGraphState }) => (graph.meta && graph.meta.degraded.length > 0 ? <p role="status" className="mb-3 rounded-control bg-amber-bg px-3 py-2.5 text-amber">Not everything could be read: {graph.meta.degraded.join(', ')}. Those parts are missing here, which does not mean that they do not exist.</p> : null);

/** What the platform knows about itself (board "Admin-Knowledge"). */
export function Knowledge() {
  const graph = useSystemGraph({ maxTier: 1, limit: 260, kinds: [] });
  const m = graph.meta; const nodes = graph.slice?.nodes ?? []; const edges = graph.slice?.edges ?? [];
  return (
    <Page id="knowledge" title="Knowledge graph" context="What the platform knows about itself">
      <Missing graph={graph} />
      <Figures label="The graph" items={[{ label: 'Parts', value: m ? count(m.totals.nodes) : null, note: `${count(nodes.length)} loaded` }, { label: 'Connections', value: m ? count(m.totals.edges) : null, note: `${count(edges.length)} drawn` }, { label: 'Active now', value: graph.slice ? count(nodes.filter((n) => n.activity > 0.15).length) : null }, { label: 'Contradictions', value: graph.slice ? count(edges.filter((e) => e.state === 'contradiction').length) : null }, { label: 'Time to build', value: m ? took(m.buildMs) : null }]} />
      <div className="pt-4"><Picture graph={graph} kinds={KNOWLEDGE_VIEW_KINDS} first="force"><Section title="Just now"><ol>{graph.events.slice(0, 12).map((e) => <li key={e.id}><button type="button" disabled={!e.nodeIds[0]} onClick={() => graph.setSelected([e.nodeIds[0]!])} className="flex min-h-[32px] w-full justify-between gap-3 border-b border-border text-left text-[13px] enabled:hover:bg-hover"><span className={`truncate ${e.status === 'error' ? 'text-down-text' : ''}`}>{e.summary}</span><span className="shrink-0 text-[12px] text-muted">{clock(e.at, true)}</span></button></li>)}{graph.events.length === 0 && <li className="text-[13px] text-muted">Nothing happened yet.</li>}</ol></Section></Picture></div>
    </Page>
  );
}

const SENSOR: Record<string, [string, Tone]> = { healthy: ['Working', 'good'], stale: ['Late', 'wait'], failing: ['Failing', 'bad'], quarantined: ['Set aside', 'bad'], disabled: ['Switched off', 'none'] };

/** The perceptors and the four layers (board "Admin-Cognition"). It only ever proposes. */
export function Cognition() {
  const graph = useSystemGraph({ kinds: NEURAL_VIEW_KINDS, maxTier: 2, limit: 500 });
  const overview = useRead(admin.cognition.overview, 'overview', 10_000);
  const sensors = useRead(admin.cognition.perceptors, 'sensors', 15_000);
  const domains = useRead(() => admin.cognition.domains(24), 'domains', 30_000);
  const links = useRead(() => admin.cognition.synapses({ limit: 30 }), 'links', 30_000);
  const proposals = useRead(() => admin.cognition.proposals({ status: 'pending', limit: 50 }), 'proposals', 20_000);
  const passes = useRead(() => admin.cognition.episodes({ limit: 20, hours: 24 }), 'passes', 20_000);
  const act = useAsk(() => { overview.refresh(); sensors.refresh(); proposals.refresh(); passes.refresh(); });
  const minute = useMinute(graph);
  const o = overview.data; const s = sensors.data;
  return (
    <Page id="cognition" title="Cognition" context={o && s ? `${s.length} perceptors and ${o.layers.length} layers, along the real path of a signal` : undefined} actions={<Button variant="outline" disabled={!o?.enabled} onClick={() => act.ask({ title: 'Run a pass?', effect: 'Every perceptor that is on looks once. It may write proposals; it changes nothing.', action: 'Run it', danger: false, run: () => admin.cognition.run(), done: 'The pass ran.' })}>Run a pass</Button>}>
      {o && !o.enabled && <p role="status" className="mb-3 rounded-control bg-amber-bg px-3 py-2.5 text-amber">Switched off. The parts below exist, but no pass is running.</p>}
      {o?.enabled && !o.isLeader && <p role="status" className="mb-3 rounded-control bg-amber-bg px-3 py-2.5 text-amber">Another copy of the server runs the passes, so the counters of the layers are not here.</p>}
      <Missing graph={graph} />
      <Figures label="Now" items={[{ label: 'Parts', value: graph.meta ? count(graph.meta.totals.nodes) : null, note: `${count(graph.slice?.nodes.length ?? 0)} in view` }, { label: 'Perceptors', value: s ? count(s.length) : null, note: s && `${s.filter((x) => x.enabled).length} switched on` }, { label: 'Readings an hour', value: domains.data ? count(Math.round(domains.data.reduce((n, d) => n + d.perHour, 0))) : null }, { label: 'Links learned', value: o ? count(o.synapses.total) : null, note: o && `${count(o.synapses.proven)} proven` }, { label: 'Live events', value: graph.live ? count(minute) : null, note: 'A minute' }, { label: 'Errors seen', value: count(graph.events.filter((e) => e.status === 'error').length), note: `Of the last ${graph.events.length} events` }]} />
      <div className="pt-4"><Picture graph={graph} kinds={NEURAL_VIEW_KINDS} first="layered">
        <FollowRequest onPick={(id) => graph.setSelected([id])} />
        <Section title="Proposals" meta="The network never acts. It proposes, and somebody decides."><Wait read={proposals} what="The proposals">{(rows) => rows.length === 0 ? <p className="text-[13px] text-muted">Nothing is proposed.</p> : <ul>{rows.map((p) => <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border py-2.5"><span className="min-w-0 flex-1 basis-[280px]"><b className="font-semibold">{p.title}</b> <Tag>{plain(p.kind)}</Tag><span className="block text-[13px] text-muted">{p.rationale}</span><span className="text-[12px] text-muted">{share(p.confidence)} sure, {when(p.createdAt)}</span></span><span className="flex gap-2"><Button size="sm" variant="outline" onClick={() => act.ask({ title: 'Accept this proposal?', effect: 'It is marked as accepted. Doing it stays with people.', action: 'Accept', danger: false, reason: 'Why?', run: (r) => admin.cognition.resolveProposal(p.id, 'accepted', r), done: 'It is accepted.' })}>Accept</Button><Button size="sm" variant="outline" onClick={() => act.ask({ title: 'Dismiss this proposal?', effect: 'The network learns that this finding was wrong.', action: 'Dismiss', reason: 'Why was it wrong?', run: (r) => admin.cognition.resolveProposal(p.id, 'dismissed', r), done: 'It is dismissed.' })}>Dismiss</Button></span></li>)}</ul>}</Wait></Section>
        <Section title="Perceptors"><Wait read={sensors} what="The perceptors">{(rows) => <DataTable caption="Perceptors" maxHeight={520} rows={rows} rowKey={(x) => x.id} columns={[
          { key: 'name', label: 'Perceptor', cell: (x) => <button type="button" onClick={() => graph.setSelected([`perceptor:${x.id}`])} title={x.description} className="text-left font-semibold hover:text-accent">{x.label}</button> }, { key: 'reads', label: 'Reads', align: 'left', hideOnPhone: true, cell: (x) => plain(x.domain) }, { key: 'last', label: 'Last reading', cell: (x) => (x.health?.lastPerceptAt ? ago(x.health.lastPerceptAt) : 'None') }, { key: 'all', label: 'Readings', hideOnPhone: true, cell: (x) => count(x.health?.totalPercepts ?? 0) },
          { key: 'state', label: 'State', align: 'left', cell: (x) => { const [w, t] = !x.enabled ? SENSOR.disabled! : !o?.enabled ? ['Idle', 'none' as Tone] : x.health ? SENSOR[x.health.status] ?? ['Not measured', 'none'] : ['Not measured', 'none' as Tone]; return <span title={x.health?.lastError ?? undefined}><State tone={t}>{w}</State></span>; } },
          { key: 'do', label: <span className="sr-only">Change</span>, cell: (x) => <Button size="sm" variant="outline" onClick={() => act.ask({ title: `Switch ${x.label} ${x.enabled ? 'off' : 'on'}?`, effect: x.enabled ? 'It is left out from the next pass on.' : 'It looks again from the next pass on.', action: x.enabled ? 'Switch off' : 'Switch on', danger: false, reason: 'Why?', run: (r) => admin.cognition.setPerceptorEnabled(x.id, !x.enabled, r), done: 'It is changed.' })}>{x.enabled ? 'Switch off' : 'Switch on'}</Button> },
        ]} />}</Wait></Section>
        <div className="grid items-start gap-x-8 gap-y-6 min-[1200px]:grid-cols-2">
          <Section title="Layers"><Wait read={overview} what="The layers">{(d) => <DataTable caption="Layers" rows={d.layers} rowKey={(l) => l.id} columns={[{ key: 'name', label: 'Layer', cell: (l) => <span title={l.description}>{l.label}</span> }, { key: 'in', label: 'In', cell: (l) => count(l.inputs) }, { key: 'out', label: 'Out', cell: (l) => count(l.outputs) }, { key: 'passes', label: 'Passes', cell: (l) => count(l.passes) }]} />}</Wait></Section>
          <Section title="Links it learned" meta="Strongest first"><Wait read={links} what="The links">{(rows) => <DataTable caption="Links" maxHeight={300} rows={rows} rowKey={(l) => l.id} empty={<span className="text-[13px] text-muted">Nothing learned yet.</span>} columns={[{ key: 'link', label: 'From, to', cell: (l) => <span className="block max-w-[260px] truncate" title={`${l.source} to ${l.target}`}>{plain(l.source.split(':').pop())}, {plain(l.target.split(':').pop()).toLowerCase()}</span> }, { key: 'weight', label: 'Strength', cell: (l) => l.weight.toFixed(2) }, { key: 'proven', label: 'Proven', cell: (l) => count(l.reinforcements) }]} />}</Wait></Section>
          <Section title="Passes" meta="24 hours"><Wait read={passes} what="The passes">{(rows) => <DataTable caption="Passes" maxHeight={300} rows={rows} rowKey={(p) => p.id} empty={<span className="text-[13px] text-muted">None.</span>} columns={[{ key: 'when', label: 'Started', cell: (p) => when(p.startedAt) }, { key: 'state', label: 'Result', align: 'left', cell: (p) => <State tone={p.status === 'ok' ? 'good' : p.status === 'error' ? 'bad' : 'wait'}>{p.status === 'ok' ? 'Good' : plain(p.status)}</State> }, { key: 'read', label: 'Read', cell: (p) => count(p.perceptCount) }, { key: 'kept', label: 'Kept', cell: (p) => count(p.promotedCount) }]} />}</Wait></Section>
        </div>
      </Picture></div>
      {act.window}
    </Page>
  );
}

/** The path one real request took through the parts, from the call logs. */
function FollowRequest({ onPick }: { onPick: (id: string) => void }) {
  const [id, setId] = useState('');
  const [asked, setAsked] = useState('');
  const read = useRead<SignalPath | null>(() => systemGraph.path(asked ? { requestId: asked } : {}), `path${asked}`, 45_000);
  return <Section title="Follow one request" meta="Without a number: the newest one"><form className="flex gap-2 pb-2" onSubmit={(e) => { e.preventDefault(); setAsked(id.trim()); }}><TextInput aria-label="Request ID" placeholder="Request ID" value={id} maxLength={120} onChange={(e) => setId(e.target.value)} className="max-w-[260px]" /><Button type="submit" variant="outline">Follow</Button></form>
    {read.data === null && !read.error && !read.busy ? <p className="text-[13px] text-muted">{asked ? 'No record has this number.' : 'No request was recorded yet.'}</p> : <Wait read={read} what="The path" height="h-[60px]">{(p) => (p ? <ol className="flex flex-wrap gap-1.5">{p.steps.map((s, i) => <li key={`${s.nodeId}${i}`}><button type="button" title={s.evidence} onClick={() => onPick(s.nodeId)} className="min-h-[34px] rounded-control border border-border2 px-2.5 text-[13px] hover:bg-hover">{i + 1}. {s.label}</button></li>)}</ol> : null)}</Wait>}
    <p className="pt-2 text-[12px] text-muted">Shows the real path one request took, from the call logs.</p></Section>;
}
