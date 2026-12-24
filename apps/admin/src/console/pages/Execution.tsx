'use client';

import { useEffect, useRef } from 'react';
import { Button, DataTable, KeyValue, Section, Tag } from '@startova/ui';
import { admin, type LearningImprovementRow } from '@/lib/api';
import { useMe } from '../Frame';
import { Figures, Page, State, To, Wait, useAddress, useAsk, useRead, useWindow, type Tone } from '../parts';
import { ago, clock, count, long, plain, when } from '../words';

/** Asks before it stops the agents, and before it lets them go again. The one place where these words stand. */
export function useStop(after?: () => void) {
  const control = useRead(admin.execution.control, 'control', 10_000);
  const act = useAsk(() => { control.refresh(); after?.(); });
  const halted = control.data?.entriesHalted;
  const toggle = () => act.ask(halted
    ? { title: 'Allow new entries again?', effect: 'Armed agents may open new paper positions from their next pass on.', action: 'Allow new entries', danger: false, reason: 'Why is it safe again?', run: (r) => admin.execution.setHalt(false, r), done: 'New paper entries are allowed.' }
    : { title: 'Halt new entries?', effect: 'Agents open no new paper positions. Open ones are still managed. You can allow entries again at any time.', action: 'Halt new entries', run: () => admin.execution.setHalt(true, 'Emergency stop in the console'), done: 'New paper entries are halted.' });
  const flatten = () => act.ask({ title: 'Flatten all agent positions?', effect: 'Every open paper position of every agent is closed at the market price. It cannot be taken back. Halt new entries first, or an agent may open another one.', action: 'Flatten all', reason: 'Why?', type: 'FLATTEN', run: (r) => admin.execution.flatten(r), done: (a) => { const r = a as { requested: number; flattened: number; autonomous?: { requested: number; flattened: number } }; const asked = r.requested + (r.autonomous?.requested ?? 0); const closed = r.flattened + (r.autonomous?.flattened ?? 0); return asked === 0 ? 'No position was open.' : `${closed} of ${asked} positions are closed.`; } });
  return { control, halted, toggle, flatten, window: act.window };
}

const proposal = (i: LearningImprovementRow) => { for (const k of ['title', 'summary', 'hypothesis', 'description', 'rationale']) if (typeof i[k] === 'string' && i[k]) return i[k] as string; return plain(String(i.kind ?? i.parameter ?? 'Proposal')); };
const sample = (i: LearningImprovementRow) => { for (const k of ['sampleSize', 'sampleTrades', 'trades', 'evidenceCount']) if (typeof i[k] === 'number') return `${i[k] as number} closed trades`; return ''; };
const FEED: Record<string, [string, Tone]> = { ticking: ['Live', 'good'], silent: ['Connected, silent', 'bad'], disconnected: ['Not connected to Dhan', 'bad'], unreachable: ['Not answering', 'bad'] };

/** Why paper trades did or did not happen (board "Admin-Execution"). */
export function Execution() {
  const me = useMe();
  const span = useWindow();
  const [wanted, setWanted] = useAddress('do', '');
  const stop = useStop();
  const runtime = useRead(admin.execution.runtime, 'runtime', 60_000);
  const status = useRead(admin.execution.status, 'status', 10_000);
  const feed = useRead(admin.execution.feedHealth, 'feed', 15_000);
  const stats = useRead(() => admin.execution.stats(24), 'stats', 30_000);
  const activity = useRead(() => admin.execution.agentActivity(span.value), `activity${span.value}`, 20_000);
  const refusals = useRead(() => admin.execution.rejections(span.value), `refused${span.value}`, 30_000);
  const brain = useRead(() => admin.execution.brainRefusals(span.value), `brain${span.value}`, 30_000);
  const improvements = useRead(() => admin.execution.learningImprovements(25), 'improvements', 30_000);
  const cycles = useRead(() => admin.execution.learningCycles(10), 'cycles', 60_000);
  const learn = useAsk(() => { improvements.refresh(); cycles.refresh(); });

  // "Halt new entries" in the search brings you here with the question open.
  const asked = useRef(false);
  const ready = stop.control.data !== null;
  useEffect(() => { if (wanted !== 'halt' || !ready || asked.current) return; asked.current = true; if (!stop.halted) stop.toggle(); setWanted(''); }, [wanted, ready, stop, setWanted]);

  const rt = runtime.data;
  const withheld = activity.data?.skipped.reduce((n, s) => n + s.count, 0);
  const byAgent = Array.from(new Set(activity.data?.skipped.map((s) => s.agentName) ?? []));
  const reasons = (rows: ReadonlyArray<{ name: string; count: number; said: string | null }>, label: string) => <DataTable caption={label} rows={rows} rowKey={(r) => r.name} empty={<span className="text-[13px] text-muted">Nothing was withheld in this window.</span>} columns={[{ key: 'reason', label: 'Reason', cell: (r) => <span title={r.said ?? undefined}>{r.name}{r.said && <span className="block max-w-[560px] truncate text-[12px] text-muted">{r.said}</span>}</span> }, { key: 'count', label: 'Count', cell: (r) => count(r.count) }]} />;
  return (
    <Page id="execution" title="Execution" context="Why paper trades did or did not happen" actions={<>
      <Button variant={stop.halted ? 'primary' : 'danger'} disabled={!ready} onClick={stop.toggle}>{stop.halted ? 'Allow new entries' : 'Halt new entries'}</Button>
      <Button variant="danger" onClick={stop.flatten}>Flatten all positions</Button>
    </>}>
      {stop.control.error && <p role="alert" className="pb-3 text-down-text">Whether entries are halted cannot be read right now: {stop.control.error}</p>}
      <Figures label="Now" items={[
        { label: 'New entries', value: stop.control.data ? <span data-testid="entries">{stop.halted ? 'Halted' : 'Allowed'}</span> : null, tone: stop.halted ? 'bad' : 'good', note: stop.halted ? stop.control.data?.reason : 'Paper only' },
        { label: 'This run started', value: rt?.startedAt ? clock(rt.startedAt) : null, note: rt?.startedAt ? ago(rt.startedAt) : 'No mark was written' },
        { label: 'Off before this run', value: rt?.runs[0]?.offForMsBefore != null ? long(rt.runs[0].offForMsBefore) : null, note: 'Nothing ran then' },
        { label: 'Runs on record', value: rt ? count(rt.runs.length) : null, note: 'Newest 20 kept' },
        { label: 'Closed today', value: stats.data ? count(stats.data.closed) : null, note: 'Analysis agent' },
        { label: `Withheld, ${span.text}`, value: withheld === undefined ? null : count(withheld), note: 'Passes a check stopped' },
      ]} />
      <div className="flex flex-wrap items-center gap-3 py-4">{span.picker}<To href="/agent-trades">Which agent is trading now</To></div>
      <div className="grid items-start gap-x-8 gap-y-6 min-[1000px]:grid-cols-2">
        <Wait read={activity} what="What the agents withheld">{(a) => <>{byAgent.length === 0 ? <Section title="Why not, all agents" divider={false}><p className="text-[13px] text-muted">No check stopped a pass in this window.</p></Section> : byAgent.map((name) => <Section key={name} title={`Why not, ${name}`} meta="Its own checks" divider={false}>{reasons(a.skipped.filter((s) => s.agentName === name).map((s) => ({ name: s.label ?? 'Not recorded', count: s.count, said: s.lastReason })), `Why not, ${name}`)}</Section>)}</>}</Wait>
        <Section title="Why not, decisions already made" meta="Different checks, so counted apart" divider={false}><Wait read={refusals} what="The refusals">{(d) => reasons(d.buckets.map((b) => ({ name: b.label, count: b.count, said: b.lastReason })), 'Refused decisions')}</Wait></Section>
        <Section title="Autonomous Brain" meta={brain.data ? `${count(brain.data.accepted)} setups accepted, ${count(brain.data.executed)} became orders` : undefined} divider={false}><Wait read={brain} what="The refusals of the Brain">{(d) => <>{reasons(d.buckets.filter((b) => b.refusal !== null).map((b) => ({ name: b.label, count: b.count, said: b.lastDetail })), 'Refused by the Brain')}{d.lastTrace && d.lastTrace.checks.length > 0 && <details className="pt-2 text-[13px]"><summary className="cursor-pointer text-accent">Every check of the newest one, {d.lastTrace.symbol}</summary><ul className="pt-1">{d.lastTrace.checks.map((c) => <li key={c.id} className="flex gap-2 border-b border-border py-1.5"><State tone={c.passed ? 'good' : 'bad'}>{c.passed ? 'Held' : 'Stopped'}</State><span>{plain(c.id)}<span className="block text-[12px] text-muted">{c.detail}</span></span></li>)}</ul></details>}</>}</Wait></Section>
      </div>
      <div className="flex flex-col gap-6 pt-6">
        <Section title="What is running"><div className="grid gap-x-8 min-[1000px]:grid-cols-2">
          <Wait read={status} what="The timers">{(s) => <KeyValue items={[
            { label: 'Paper execution', value: <State tone={s.enabled ? 'good' : 'none'}>{s.enabled ? `On${s.intervalMs ? `, every ${long(s.intervalMs)}` : ''}` : 'Off'}</State> },
            { label: 'Last look for a trade', value: s.evaluating ? 'Now' : ago(s.lastEvaluateAt) }, { label: 'Last look at open positions', value: s.managing ? 'Now' : `${ago(s.lastManageAt)}${s.lastManage?.errors ? `, ${s.lastManage.errors} errors` : ''}` }, { label: 'Last check of the books', value: s.reconciling ? 'Now' : ago(s.lastReconcileAt) },
          ]} />}</Wait>
          <Wait read={feed} what="The price feed">{(f) => (f.read ? <KeyValue items={[
            { label: 'Price feed', value: <span title={f.read.detail}><State tone={f.sessionOpen || f.read.health === 'ticking' ? FEED[f.read.health]![1] : 'wait'}>{FEED[f.read.health]![0]}{f.read.health !== 'ticking' && !f.sessionOpen && ', market closed'}</State></span> },
            { label: 'Newest index price', value: f.read.ageMs == null ? 'Not measured' : `${long(f.read.ageMs)} old` }, { label: 'Broker sign-in', value: f.read.credentialSuspect ? <State tone="bad">Probably ended</State> : f.read.feedStatus == null ? 'Not measured' : 'Held' }, { label: 'Reported fault', value: f.alerting ? `${FEED[f.alerting]![0]}, since ${when(f.alertingSince)}` : 'None' },
          ]} /> : <p className="text-[13px] text-muted">The watch has not looked yet.</p>)}</Wait>
        </div></Section>
        <Section title="Runs and how each ended" meta={'"No stop recorded" is a normal restart, not a crash'}><Wait read={runtime} what="The runs">{(d) => <DataTable caption="Runs" rows={d.runs} rowKey={(r) => r.bootId} empty={<span className="text-[13px] text-muted">None recorded yet.</span>} columns={[
          { key: 'started', label: 'Started', cell: (r) => when(r.startedAt) },
          { key: 'ended', label: 'Ended', align: 'left', cell: (r) => (r.ending.kind === 'running' ? <State tone="good">Running now</State> : r.ending.kind === 'stopped-cleanly' ? `Stopped${r.ending.at ? `, ${when(r.ending.at)}` : ''}` : `No stop recorded${r.ending.lastSeenAt ? `, last seen ${clock(r.ending.lastSeenAt)}` : ''}`) },
          { key: 'off', label: 'Off before', cell: (r) => long(r.offForMsBefore) },
          { key: 'loops', label: 'Loops running', align: 'left', hideOnPhone: true, cell: (r) => Object.entries(r.loops).filter(([, on]) => on).map(([n]) => plain(n.replace(/([a-z])([A-Z])/g, '$1 $2'))).join(', ') || 'None: this run could not trade' },
        ]} />}</Wait></Section>
        <Section title="Learning from closed trades" meta="Changes it proposes stay proposals until someone validates them." actions={<><Button variant="outline" onClick={() => learn.ask({ title: 'Run a learning cycle?', effect: 'It looks at the closed paper trades of today and may write proposals. It changes no rule.', action: 'Run it', danger: false, run: admin.execution.learningRun, done: 'The cycle ran.' })}>Run a learning cycle</Button><Button variant="outline" onClick={() => learn.ask({ title: 'Validate the proposals?', effect: 'Each waiting proposal is tested on trades it was not made from. It changes no rule.', action: 'Validate', danger: false, run: admin.execution.learningValidate, done: 'The proposals were tested.' })}>Validate proposals</Button></>}>
          <Wait read={improvements} what="The proposals">{(rows) => <DataTable caption="Proposals" rows={rows} rowKey={(i) => i.id} empty={<span className="text-[13px] text-muted">No proposal yet.</span>} columns={[
            { key: 'what', label: 'Proposal', cell: (i) => proposal(i) }, { key: 'on', label: 'Tested on', align: 'left', hideOnPhone: true, cell: sample }, { key: 'state', label: 'State', align: 'left', cell: (i) => <Tag tone={/valid/i.test(i.status) ? 'accent' : 'plain'}>{plain(i.status)}</Tag> },
            { key: 'do', label: <span className="sr-only">Decide</span>, cell: (i) => /promot|reject/i.test(i.status) ? null : <span className="flex justify-end gap-2">{/validated/i.test(i.status) && me.may('arm') && <Button size="sm" variant="outline" onClick={() => learn.ask({ title: 'Promote this proposal?', effect: <>“{proposal(i)}” moves into the rules the agents use, from their next pass on.</>, action: 'Promote', reason: 'Why is it good enough?', run: (r) => admin.execution.promoteImprovement(i.id, r), done: 'It is in the rules now.' })}>Promote</Button>}<Button size="sm" variant="outline" onClick={() => learn.ask({ title: 'Refuse this proposal?', effect: <>“{proposal(i)}” is put aside and changes nothing.</>, action: 'Refuse', reason: 'Why?', run: (r) => admin.execution.rejectImprovement(i.id, r), done: 'It is refused.' })}>Refuse</Button></span> },
          ]} />}</Wait>
          <p className="pt-2 text-[12px] text-muted">Promote moves a validated proposal into the rules agents use. {me.may('arm') ? 'It asks for a reason first.' : 'Only an owner can do it.'} {cycles.data && (cycles.data[0] ? `The last cycle was for ${cycles.data[0].sessionDate}: ${cycles.data[0].tradesAnalysed} trades looked at.` : 'No cycle ran yet.')}</p>
        </Section>
      </div>
      {stop.window}{learn.window}
    </Page>
  );
}
