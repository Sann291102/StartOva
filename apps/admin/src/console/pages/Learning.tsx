'use client';

import { useState } from 'react';
import { Button, DataTable, KeyValue, Section, SegmentedControl, Tag } from '@startova/ui';
import { admin, type LabEventKind, type LearningQualityFlag, type LearningQualityTemplate } from '@/lib/api';
import { Columns, DAYS, Figures, Page, State, Wait, useAddress, useAsk, useRead, useWindow, type Tone } from '../parts';
import { count, plain, share, took, when } from '../words';

const FLAG: Partial<Record<LearningQualityFlag, string>> = { 'too-easy': 'Too easy', 'too-hard': 'Too hard', 'gate-rejections': 'Refused often' };
const flags = (t: LearningQualityTemplate) => t.flags.map((f) => FLAG[f]).filter((f): f is string => !!f);
const LEVELS = ['', 'Foundation', 'Applied', 'Exam'];
const level = (n: number) => LEVELS[n] ?? `Level ${n}`;
type Row = LearningQualityTemplate & { seen?: { at: string; by: string | null } | null };

/** How learners did on each quiz template (board "Admin-Question-Quality"). No learner is named. */
export function Questions() {
  const span = useWindow(DAYS([7, 30, 90, 365]), '30');
  const [only, setOnly] = useAddress('only', '');
  const [picked, setPicked] = useAddress('question', '');
  const read = useRead(() => admin.learningQuality(span.value), String(span.value), 120_000);
  const act = useAsk(read.refresh);
  return (
    <Page id="learning-quality" title="Question quality" context="How learners did on each quiz template. No learner is named." actions={span.picker}>
      <Wait read={read} what="The questions" height="h-[420px]">{(d) => {
        const all = d.templates as Row[];
        const waiting = all.filter((t) => flags(t).length > 0 && !t.seen);
        const rows = only ? waiting : all;
        const q = rows.find((t) => t.templateId === picked) ?? waiting[0] ?? all[0];
        const levels = new Map<number, { answers: number; correct: number }>();
        for (const t of all) for (const x of t.byDifficulty) { const s = levels.get(x.difficulty) ?? { answers: 0, correct: 0 }; levels.set(x.difficulty, { answers: s.answers + x.answers, correct: s.correct + x.correct }); }
        return (
          <div className="flex flex-col gap-5">
            <Figures id="lq-totals" label="Totals" items={[{ label: 'Answers', value: count(d.totals.answers) }, { label: 'Accuracy', value: d.totals.accuracy == null ? 'None yet' : share(d.totals.accuracy) }, { label: 'Learners', value: count(d.totals.learners) }, { label: 'Quizzes', value: count(d.totals.attemptsStarted), note: `${count(d.totals.attemptsFinished)} finished` }, { label: 'To look at', value: `${waiting.length} of ${d.totals.templates}`, tone: waiting.length > 0 ? 'wait' : undefined }]} />
            <Columns side={q && <>
              <section data-testid="lq-sample" className="rounded-[12px] border border-border bg-card p-4">
                <h2 className="font-semibold">{q.lessonTitle}</h2><p className="pb-3 text-[12px] text-muted">{q.objective}</p>
                {q.sample ? <>{q.sample.scenario && <p className="pb-2 text-[13px] text-muted">{q.sample.scenario}</p>}<p className="pb-3">{q.sample.prompt}</p>
                  {q.sample.options && <ul className="pb-3">{q.sample.options.map((o) => <li key={o.text} data-correct={o.correct} className="flex justify-between gap-3 border-b border-border py-1.5 text-[13px]" title={o.explanation}><span>{o.text}</span>{o.correct && <State tone="good">Right</State>}</li>)}</ul>}
                  {q.sample.numeric && <KeyValue items={[{ label: 'Answer', value: `${q.sample.numeric.answer}${q.sample.numeric.unit ? ` ${q.sample.numeric.unit}` : ''}` }]} />}
                  {q.sample.ordering && <ol className="list-decimal pb-3 pl-5 text-[13px]">{q.sample.ordering.map((s) => <li key={s}>{s}</li>)}</ol>}
                  <p className="py-2 text-[12px] text-muted">{q.sample.explanation}</p></> : <p className="pb-2 text-muted">No sample could be made.</p>}
                <KeyValue items={[...q.byDifficulty.map((x) => ({ label: level(x.difficulty), value: x.accuracy == null ? 'No answers' : `${share(x.accuracy)} of ${x.answers}` })), { label: 'Refused by the check', value: `${q.gate.rejectedTries} of ${q.gate.requested + q.gate.rejectedTries}` }]} />
                {q.gate.problems.length > 0 && <p className="pt-2 text-[12px] text-muted">Why it was refused: {q.gate.problems.slice(0, 3).join('; ')}.</p>}
                {q.seen ? <p className="pt-3 text-[12px] text-muted">Looked at {when(q.seen.at)}{q.seen.by && ` by ${q.seen.by}`}. It comes back when its mark changes.</p> : flags(q).length > 0 && <Button variant="outline" className="mt-3" onClick={() => act.ask({ title: 'Mark as looked at?', effect: 'It leaves the list of things to look at until its mark changes. The question stays as it is.', action: 'Mark it', danger: false, run: () => admin.questionSeen(q.templateId), done: 'It is marked.' })}>Mark as looked at</Button>}
              </section>
              <Section title="How it is judged"><p className="text-[13px]">From {d.thresholds.minAnswers} answers. {share(d.thresholds.tooEasy)} or more is too easy, {share(d.thresholds.tooHard)} or less is too hard. More than {share(d.thresholds.gateRejection)} refused is flagged.</p></Section>
            </>}>
              <Section title="Templates" divider={false} actions={<label className="flex min-h-[34px] items-center gap-2 text-[13px]"><input type="checkbox" checked={!!only} onChange={(e) => setOnly(e.target.checked ? '1' : '')} className="h-[18px] w-[18px] accent-[var(--fill)]" />Only the ones to look at</label>}><DataTable caption="Templates" maxHeight={620} rows={rows} rowKey={(t) => t.templateId} selectedKey={q?.templateId} empty={<span className="text-[13px] text-muted">Nothing to look at.</span>} columns={[
                { key: 'lesson', label: 'Lesson and skill', cell: (t) => <button type="button" data-testid="lq-row" data-template={t.templateId} onClick={() => setPicked(t.templateId)} className="block max-w-[420px] text-left hover:text-accent"><b className="font-semibold">{t.lessonTitle}</b><span className="block truncate text-[12px] text-muted">{t.objective}</span></button>, sortBy: (t) => t.lessonTitle }, { key: 'kind', label: 'Kind', align: 'left', hideOnPhone: true, cell: (t) => plain(t.format) },
                { key: 'answers', label: 'Answers', cell: (t) => count(t.answers), sortBy: (t) => t.answers }, { key: 'right', label: 'Right', cell: (t) => share(t.accuracy), sortBy: (t) => t.accuracy }, { key: 'refused', label: 'Refused', hideOnPhone: true, cell: (t) => count(t.gate.rejectedTries), sortBy: (t) => t.gate.rejectedTries }, { key: 'flag', label: 'Mark', align: 'left', cell: (t) => flags(t).map((f) => <Tag key={f} tone={t.seen ? 'plain' : 'amber'} className="mr-1">{f}</Tag>) },
              ]} /></Section>
              <Section title="Accuracy by difficulty">{levels.size === 0 || d.totals.answers === 0 ? <p className="text-[13px] text-muted">No answers in this time.</p> : <ul>{Array.from(levels).sort((a, b) => a[0] - b[0]).map(([n, x]) => <li key={n} className="grid grid-cols-[100px_1fr_60px] items-center gap-3 py-1.5 text-[13px]"><span>{level(n)}</span><span aria-hidden="true" className="h-2.5 rounded-full bg-hover"><span className="block h-2.5 rounded-full bg-fill" style={{ width: `${x.answers > 0 ? (x.correct / x.answers) * 100 : 0}%` }} /></span><span className="text-right">{x.answers > 0 ? share(x.correct / x.answers) : 'None'}</span></li>)}</ul>}</Section>
            </Columns>
          </div>
        );
      }}</Wait>
      {act.window}
    </Page>
  );
}

const LAB_WINDOWS = [{ value: '1', label: '1h' }, { value: '4', label: '4h' }, { value: '24', label: '24h' }, { value: '168', label: '7d' }];
const KINDS: Record<string, readonly LabEventKind[]> = { observing: ['OBSERVING'], setups: ['SETUP_CANDIDATE', 'STRATEGY_SELECTED', 'TRADE_PROPOSAL'], rejected: ['SETUP_REJECTED', 'SETUP_INVALIDATED', 'SETUP_WEAKENING'], skipped: ['OBSERVATION_SKIPPED'], problems: ['HEALTH_DEGRADED', 'KILL_SWITCH', 'LAB_STOPPED'] };
const SHOW = [{ value: 'all', label: 'All' }, { value: 'observing', label: 'Observing' }, { value: 'setups', label: 'Possible setups' }, { value: 'rejected', label: 'Rejected' }, { value: 'skipped', label: 'Skipped' }, { value: 'problems', label: 'Problems' }];
const DEP: Record<string, [string, Tone]> = { ok: ['Up', 'good'], degraded: ['Late', 'wait'], unavailable: ['Not answering', 'bad'] };

/** What the agents see, and why they did or did not act (board "Admin-Lab"). */
export function Lab() {
  const span = useWindow(LAB_WINDOWS);
  const [show, setShow] = useAddress('show', 'all');
  const health = useRead(admin.lab.health, 'lab', 10_000);
  const events = useRead(() => admin.lab.events({ hours: span.value, limit: 200 }), `e${span.value}`, 15_000);
  const profiles = useRead(admin.lab.profiles, 'profiles', 30_000);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const look = async () => { setBusy(true); setSaid(null); try { await admin.lab.tick(); events.refresh(); health.refresh(); setSaid('It looked once.'); } catch (e) { setSaid(e instanceof Error ? e.message : 'It did not work.'); } finally { setBusy(false); } };
  const h = health.data;
  return (
    <Page id="lab" title="Agent lab" context="What agents see, and why they did or did not act" actions={<>{span.picker}<Button variant="outline" disabled={busy} onClick={() => void look()}>{busy ? 'Looking…' : 'Observe now'}</Button></>}>
      {said && <p role="status" className="pb-3 text-[13px]">{said}</p>}
      <Figures label="Now" items={[{ label: 'Lab', value: h ? { RUNNING: 'Running', WAITING: 'Waiting', STOPPED: 'Stopped' }[h.state] : null, tone: h?.state === 'RUNNING' ? 'good' : undefined, note: h && (h.canObserve ? 'It can observe' : 'It cannot observe') }, { label: 'Market', value: h ? (h.session.open ? 'Open' : 'Closed') : null, note: h && plain(h.session.reason.replace(':', ', ')) }, { label: 'Profiles watched', value: profiles.data ? count(profiles.data.length) : null }, { label: 'Can place orders', value: h ? (h.canExecute ? 'Yes' : 'No') : null, tone: h?.canExecute ? 'bad' : undefined, note: h && !h.canExecute ? 'It has no way to' : undefined }]} />
      <div className="pt-4"><Columns side={<>
        {h && h.blockedBy.length > 0 && <Section title="It is not observing because" divider={false}><ul className="list-disc pl-5 text-[13px]">{h.blockedBy.map((b) => <li key={b}>{b}</li>)}</ul></Section>}
        <Section title="What it needs" divider={!!h && h.blockedBy.length > 0}><Wait read={health} what="The lab">{(d) => <DataTable caption="What it needs" rows={d.dependencies} rowKey={(x) => x.name} columns={[{ key: 'name', label: 'Service', cell: (x) => <span title={x.detail}>{plain(x.name)}</span> }, { key: 'state', label: 'State', align: 'left', cell: (x) => <State tone={DEP[x.status]![1]}>{DEP[x.status]![0]}</State> }, { key: 'reply', label: 'Reply', cell: (x) => took(x.latencyMs) }]} />}</Wait></Section>
        <Section title="Lab profiles"><Wait read={profiles} what="The profiles">{(d) => <DataTable caption="Lab profiles" rows={d} rowKey={(p) => p.id} empty={<span className="text-[13px] text-muted">None. Turn on &quot;lab&quot; for an execution profile to have it watched.</span>} columns={[{ key: 'name', label: 'Profile', cell: (p) => <>{p.name}<span className="block text-[12px] text-muted">{p.strategyName ?? p.agent}</span></> }, { key: 'market', label: 'Market', align: 'left', cell: (p) => p.symbol }, { key: 'sure', label: 'Sure at least', cell: (p) => `${p.minConfidence}%` }]} />}</Wait></Section>
      </>}>
        <Section title="Timeline" divider={false}><SegmentedControl label="What to show" options={SHOW} value={show} onChange={setShow} className="mb-3" /><Wait read={events} what="The timeline" height="h-[320px]">{(d) => { const rows = d.rows.filter((e) => show === 'all' || KINDS[show]?.includes(e.kind) || (show === 'problems' && e.severity !== 'INFO')); return <><DataTable caption="Timeline" maxHeight={620} rows={rows} rowKey={(e) => e.id} empty={<span className="text-[13px] text-muted">Nothing in this window.</span>} columns={[
          { key: 'time', label: 'Time', cell: (e) => when(e.at) }, { key: 'what', label: 'What', align: 'left', cell: (e) => <State tone={e.severity === 'ERROR' ? 'bad' : e.severity === 'WARN' ? 'wait' : 'none'}>{plain(e.kind)}</State> }, { key: 'where', label: 'Market', align: 'left', hideOnPhone: true, cell: (e) => e.symbol ?? e.profile?.name ?? '' }, { key: 'why', label: 'Why', align: 'left', cell: (e) => <span className="block max-w-[520px] whitespace-normal">{e.dataAvailability?.insufficientReason ?? e.summary}</span> },
        ]} />{d.total > d.rows.length && <p className="pt-2 text-[12px] text-muted">The newest {d.rows.length} of {count(d.total)} are read.</p>}</>; }}</Wait></Section>
      </Columns></div>
    </Page>
  );
}

/** Not connected yet (board "Admin-Rules"): the page says so and shows no made-up rule. */
export function Rules() {
  const parts = [['Rules', 'Name, kind, state, conditions, actions, priority'], ['Waiting for approval', 'Waiting, approved, refused. Two people for a rule that can act.'], ['Versions', 'What changed, who changed it, go back in one step']];
  return (
    <Page id="rules" title="Rules" context="Learned rules, approval and versions">
      <p role="status" className="mb-5 rounded-control bg-amber-bg px-3 py-2.5 text-amber">Not connected yet. The three panels show the planned layout and hold no data.</p>
      <div className="grid gap-6 min-[1000px]:grid-cols-3">{parts.map(([title, what]) => <Section key={title} title={title} divider={false}><p className="text-[13px] text-muted">{what}</p><p className="mt-3 grid min-h-[90px] place-items-center rounded-card border border-dashed border-border2 text-[13px] text-muted">Waiting for a source</p></Section>)}</div>
    </Page>
  );
}
