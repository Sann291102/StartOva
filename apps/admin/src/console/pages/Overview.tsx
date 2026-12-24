'use client';

import { Button, DataTable, KeyValue, Section, UiLink, cn } from '@startova/ui';
import { admin, type AttentionItem, type TimeseriesRow } from '@/lib/api';
import { useMe } from '../Frame';
import { LiveLine, Room, isNow, useNow, type RoomLine, type RoomNode } from '../Room';
import { Bars, Columns, Orb, State, Tile, Tiles, To, Wait, useRead, useWindow, type Tone } from '../parts';
import { ago, auditWhat, auditWho, clock, count, long, many, plain, share, took, usd, when } from '../words';
import { useStop } from './Execution';

const WHERE: Record<AttentionItem['kind'], [string, string]> = { service_down: ['/system', 'Open health'], entries_halted: ['/execution', 'Open execution'], webhook_failed: ['/billing', 'Try again'], payment_disputed: ['/billing?status=disputed', 'Open billing'], question_flagged: ['/learning-platform', 'Open'], not_known: ['/system', 'Open health'] };

export const hourBars = (rows: TimeseriesRow[]) => rows.map((r) => ({ at: r.bucket, name: when(r.bucket), good: Number(r.ok ?? 0) + Number(r.client ?? 0), bad: Number(r.server ?? 0) }));

/** What is wrong, what waits, and what the platform does right now (boards "Admin-Live" and "Phone-Admin"). */
export function Overview() {
  const me = useMe();
  const agents = me.may('agents');
  const span = useWindow();
  const now = useNow();
  const stop = useStop(now.control.refresh);
  const attention = useRead(admin.attention, 'attention', 20_000);
  const o = useRead(() => admin.overview(span.value), `o${span.value}`, 15_000);
  // What passed in the last 15 minutes: only that makes a line move.
  const recent = useRead(() => admin.overview(0.25), 'recent', 15_000);
  const traffic = useRead(() => admin.apiTimeseries(span.value), `t${span.value}`, 60_000);
  const runs = useRead(() => admin.runs({ hours: span.value, limit: 8 }), `r${span.value}`, 15_000);
  const ceo = useRead(admin.traderCeo.status, 'ceo', 20_000);
  const cognition = useRead(agents ? admin.cognition.overview : null, 'cognition', 30_000);
  const audience = useRead(() => admin.audience(1), 'audience', 300_000);
  const actions = useRead(me.may('audit') ? () => admin.auditLog({ eventType: 'admin.action', hours: 168 }) : null, 'actions', 30_000);

  const items = attention.data?.items ?? [];
  const down = items.filter((i) => i.tone === 'down');
  const halted = now.control.data?.entriesHalted;
  const headline = !attention.data ? (attention.error ? 'The state cannot be read.' : 'Looking…') : down.length > 0 ? `${down.length === 1 ? 'One thing is' : `${down.length} things are`} down.` : items.length > 0 ? `${items.length === 1 ? 'One thing needs' : `${items.length} things need`} you.` : 'Nothing needs you.';
  const second = halted === undefined ? '' : halted ? 'New paper entries are halted.' : 'New paper entries are allowed.';

  const d = o.data; const q = recent.data;
  const bridge = now.distribution.data?.bridge;
  const analysis = now.processes?.find((p) => p.id === 'sentinel');
  const cog = cognition.data; const cogOn = !!cog?.enabled;
  const cogNode = (id: string, x: number, title: string, live: string): RoomNode => ({ id, x, y: 62, title, sub: !agents ? 'Not shown to your role' : !cog ? 'Not measured' : cogOn ? live : 'Switched off', tone: cogOn ? 'good' : 'none' });
  const feedTone: Tone = !bridge ? 'none' : bridge.status !== 'ok' ? 'bad' : now.ticks == null ? 'none' : now.ticks > 0 ? 'good' : 'wait';
  const runNow = !!q && q.agents.runs > 0; const orderNow = !!q && q.orders.total > 0; const ceoNow = isNow(ceo.data?.lastDecision?.decidedAt);
  const nodes: RoomNode[] = [
    cogNode('perceptors', 250, 'Perceptors', `${count(cog?.perceptors.length)} of them`), cogNode('context', 450, 'Context', `${count(cog?.synapses.totalActivations)} uses`), cogNode('layers', 650, 'Neural layers', `${count(cog?.synapses.total)} links`),
    { id: 'feed', x: 100, y: 230, title: 'Market data', sub: !bridge ? 'Not measured' : bridge.status !== 'ok' ? 'Not answering' : now.ticks == null ? 'Not measured' : `${count(now.ticks)} a minute`, tone: feedTone },
    { id: 'analysis', x: 230, y: 402, title: 'Analysis', sub: analysis?.status === 'up' ? 'Answering' : analysis?.status === 'down' ? 'Not answering' : 'Not measured', tone: analysis?.status === 'up' ? 'good' : analysis?.status === 'down' ? 'bad' : 'none' },
    { id: 'risk', x: 690, y: 230, title: 'Risk and safety', sub: halted === undefined ? 'Not measured' : halted ? 'Entries halted' : 'Entries allowed', tone: halted === undefined ? 'none' : halted ? 'bad' : 'good' },
    { id: 'orders', x: 868, y: 230, title: 'Paper orders', sub: d ? `${count(d.orders.total)} in ${span.text}` : 'Not measured', tone: !d ? 'none' : orderNow ? 'good' : 'wait' },
    { id: 'ceo', x: 690, y: 402, title: 'Trader CEO', sub: !ceo.data ? 'Not measured' : ceo.data.mode === 'off' ? 'Off' : `${plain(ceo.data.mode)}${ceo.data.engineEnabled ? '' : ', engine off'}`, tone: !ceo.data ? 'none' : ceoNow ? 'good' : 'wait' },
    { id: 'notebook', x: 868, y: 402, title: 'Notebook', sub: now.session.data ? `Day ${now.session.data.sessionDate}` : 'Not measured', tone: now.session.data ? 'wait' : 'none' },
  ];
  const lines: RoomLine[] = [
    { from: 'feed', to: 'hub', live: !!now.ticks && runNow }, { from: 'feed', to: 'perceptors', live: false }, { from: 'perceptors', to: 'context', live: false }, { from: 'context', to: 'layers', live: false }, { from: 'layers', to: 'hub', live: false },
    { from: 'analysis', to: 'hub', live: runNow && analysis?.status === 'up', bad: analysis?.status === 'down' }, { from: 'hub', to: 'risk', live: orderNow }, { from: 'risk', to: 'orders', live: orderNow }, { from: 'hub', to: 'ceo', live: ceoNow }, { from: 'orders', to: 'notebook', live: false },
  ];
  const age = now.report?.lastTickAgeMs;
  return (
    <div data-testid="overview" className="px-5 pb-10 text-[14px] text-text max-[760px]:px-4 max-[760px]:pb-6">
      <LiveLine now={now} />
      <div className="grid items-center gap-x-6 gap-y-4 border-b border-border py-5 min-[1100px]:grid-cols-[340px_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 max-[760px]:hidden"><span className="text-[13px] text-muted">Now, and the last</span>{span.picker}</div>
          <h1 className="pb-1.5 pt-3 text-[32px] font-bold leading-10 max-[760px]:pt-1 max-[760px]:text-[22px] max-[760px]:leading-7">{headline}<br />{second}</h1>
          <Wait read={attention} what="What needs you" height="h-[120px]">{() => (
            <ul aria-label="Needs you" className="pt-2">
              {items.map((i, n) => { const [href, text] = WHERE[i.kind]; return <li key={i.kind + n}><UiLink href={href} className="flex min-h-[42px] items-center gap-2.5 border-t border-border px-1 hover:bg-hover"><Orb tone={i.tone === 'down' ? 'bad' : 'wait'} /><span className="min-w-0 flex-1">{i.text}</span>{i.since && <span className="text-[12px] text-muted">{long(Date.now() - new Date(i.since).getTime())}</span>}<span className="shrink-0 text-[12px] text-accent">{text}</span></UiLink></li>; })}
              {items.length === 0 && <li className="border-t border-border py-3 text-muted">Every service answers, and nothing waits for a decision.</li>}
            </ul>
          )}</Wait>
        </div>
        <section aria-labelledby="travels" className="min-w-0 max-[760px]:hidden"><h2 id="travels" className="pb-1 text-[14px] font-semibold">How a decision travels</h2><Room label="How a decision travels" hub={{ title: 'Agents', sub: d ? many(d.agents.runs, 'pass', 'passes') : 'Not measured', live: runNow }} nodes={nodes} lines={lines} /></section>
      </div>
      <div className="flex flex-col gap-6 pt-5">
        <Tiles label="Figures">
          <Tile label={`Requests, ${span.text}`} href="/system" value={d ? count(d.api.total) : null} note={d && `${share(d.api.errorRate, 1)} failed`} />
          <Tile label="Price age" href="/price-display" value={age == null ? null : long(age)} note={bridge ? (bridge.status === 'ok' ? plain(now.report?.feedStatus) : 'The feed does not answer') : undefined} tone={feedTone === 'bad' ? 'bad' : undefined} />
          <Tile label={`Paper orders, ${span.text}`} href={agents ? '/orders' : undefined} value={d ? count(d.orders.total) : null} note={d && `${count(d.orders.trades)} fills, ${count(d.orders.rejected)} rejected`} />
          <Tile label={`Agent runs, ${span.text}`} href={agents ? '/ai' : undefined} value={d ? count(d.agents.runs) : null} note={runs.data?.[0] ? `Last ${ago(runs.data[0].startedAt)}` : runs.data ? 'None in this window' : undefined} />
          <Tile label={`AI cost, ${span.text}`} href={agents ? '/ai' : undefined} value={d && d.ai.calls > 0 ? usd(d.ai.costUsd) : null} note={d && (d.ai.calls > 0 ? many(d.ai.calls, 'call', 'calls') : 'No report arrived')} />
          <Tile label="Customers" href={me.may('people') ? '/people' : undefined} value={d ? count(d.users.total) : null} note={d && `${count(d.users.new)} new in ${span.text}`} />
        </Tiles>
        <Columns side={<>
          <section aria-labelledby="stop" className="rounded-[14px] border border-down bg-card p-[18px]">
            <div className="flex items-center justify-between gap-3"><h2 id="stop" className="text-[16px] font-bold">Emergency stop</h2><State tone={halted === undefined ? 'none' : halted ? 'bad' : 'good'}>{halted === undefined ? 'Not known' : halted ? 'Entries halted' : 'Entries allowed'}</State></div>
            <p className="pb-3.5 pt-2 text-[13px] text-muted">{halted ? `Halted ${ago(now.control.data?.haltedAt)}. ${now.control.data?.reason ?? ''}` : 'Agents open no new paper positions. Open ones are still managed. You can undo it.'}</p>
            {agents ? <Button variant={halted ? 'outline' : 'danger'} disabled={halted === undefined} onClick={stop.toggle} className="!min-h-[52px] w-full !text-[15px] font-bold">{halted ? 'Allow new entries' : 'Halt new entries'}</Button> : <p className="text-[12px] text-muted">An owner or somebody with the role Agents can use it.</p>}
          </section>
          <Section title="Now" divider={false} actions={<To href="/price-display">Price display</To>}><KeyValue items={[
            { label: 'Trader CEO', value: ceo.data ? `${plain(ceo.data.mode)}, engine ${ceo.data.engineEnabled ? 'on' : 'off'}` : 'Not measured' }, { label: 'Market session', value: now.session.data?.indianSession ? plain(now.session.data.indianSession.state) : 'Not measured' },
            { label: 'Main services', value: now.processes ? `${now.up} of ${now.known.length} up` : 'Not measured' }, { label: 'Components', value: now.registry.data ? `${count((now.registry.data.counts.failing ?? 0) + (now.registry.data.counts.failed ?? 0))} failed, ${count(now.registry.data.counts.stale ?? 0)} late` : 'Not measured' },
            { label: 'How prices are shown', value: audience.data ? (audience.data.policy.mode === 'live' ? 'Live' : `Late by ${audience.data.policy.delayMinutes} minutes`) : 'Not measured' },
          ]} /></Section>
          {me.may('audit') && <Section title="Last operator actions" actions={<To href="/audit?group=operators">Audit</To>}><Wait read={actions} what="The actions">{(a) => <DataTable caption="Last operator actions" rows={a.rows.slice(0, 6)} rowKey={(r) => r.id} empty={<span className="text-[13px] text-muted">None in seven days.</span>} columns={[{ key: 'when', label: 'When', cell: (r) => when(r.createdAt) }, { key: 'what', label: 'What', align: 'left', cell: (r) => <span title={auditWho(r)}>{auditWhat(r)}</span> }]} />}</Wait></Section>}
        </>}>
          <Section title="What the agents just did" divider={false} actions={agents && <To href="/ai">All runs</To>}><Wait read={runs} what="The runs">{(rows) => rows.length === 0 ? <p className="text-[13px] text-muted">Nothing in this window.</p> : <ol>{rows.map((r, i) => <li key={r.runId} className={cn('grid min-h-[38px] grid-cols-[66px_12px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-border text-[13px]', i === 0 && isNow(r.startedAt) && 'bg-accent-bg')}><time className="pl-1 text-[12px] text-muted">{clock(r.startedAt, true)}</time><Orb tone={r.status === 'error' ? 'bad' : r.status === 'ok' ? 'good' : 'wait'} beat={i === 0 && isNow(r.startedAt)} /><span className="truncate">{plain(r.system)}, {plain(r.trigger).toLowerCase()}{r.symbol && `, ${r.symbol}`}{r.error && `: ${r.error}`}</span><span className="text-[12px] text-muted">{took(r.durationMs)}</span></li>)}</ol>}</Wait></Section>
          <Section title="Requests by hour" actions={<To href="/system">Health</To>}><Wait read={traffic} what="The requests">{(rows) => <Bars rows={hourBars(rows)} label="Requests by hour" />}</Wait></Section>
        </Columns>
      </div>
      {stop.window}
    </div>
  );
}
