'use client';

import { useState } from 'react';
import { Button, DataTable, Section, SidePanel, Tabs } from '@startova/ui';
import { admin, verdictOutcome, type ClaudeReviewStatus, type DailyBriefRow, type NotebookEntryRow, type ReviewScorecard, type TraderCeoDecisionRow } from '@/lib/api';
import { Columns, Figures, Page, State, Wait, useAddress, useAsk, useRead, type Tone } from '../parts';
import { NONE, count, date, plain, rupees, share, when } from '../words';

const day = (d: string) => date(`${d.slice(0, 10)}T12:00:00Z`);
const sure = (v: number | null) => (v == null ? '' : share(v > 1 ? v / 100 : v));
const many = (n: number, one: string, more: string) => `${count(n)} ${n === 1 ? one : more}`;

/** The nine questions of a day, answered only from what was recorded. */
function answers(b: DailyBriefRow, mode: string, engine: boolean): ReadonlyArray<[string, string]> {
  const seen = b.agentHighlights.sentinelObservations; const refused = Object.entries(b.agentHighlights.refusalBreakdown).sort((a, c) => c[1] - a[1]);
  const v = Object.entries(b.ceoConclusions.verdicts); const last = b.ceoConclusions.recentDecisions[0]; const t = b.postTradeOutcomes; const l = b.learningSummary;
  return [
    ['What happened in the market?', b.marketNarrative || 'Nothing was recorded.'],
    ['What did the agents see?', seen.length === 0 ? 'No observation was recorded.' : `${seen.slice(0, 4).map((s) => `${plain(s.agent)}: ${s.count} (${plain(s.category).toLowerCase()})`).join('; ')}.`],
    ['Which opportunities were found?', `${many(b.opportunitiesIdentified, 'was', 'were')} recorded.`],
    ['Which were taken, and which refused?', `${many(b.opportunitiesTaken, 'was', 'were')} taken on paper, ${count(b.opportunitiesRejected)} refused, ${count(b.waitCount)} left to wait.${refused.length > 0 ? ` Mostly: ${refused.slice(0, 3).map(([k, n]) => `${plain(k).toLowerCase()} (${n})`).join(', ')}.` : ''}`],
    ['Where did the agents disagree?', b.majorConflicts.length === 0 ? 'No conflict was flagged.' : b.majorConflicts.slice(0, 3).map((c) => `${c.symbol}: ${c.summary}`).join(' ')],
    ['What did the Trader CEO conclude?', v.length === 0 ? 'It gave no verdict.' : `${v.map(([k, n]) => `${plain(k)} ${n}`).join(', ')}.${mode === 'shadow' ? ' Shadow mode: it records what it would decide and acts on nothing.' : ''}`],
    ['Why?', last ? `${last.symbol}: ${last.summary}` : engine ? 'No decision was recorded.' : 'The engine is off, so there was nothing to decide.'],
    ['What came of it?', !t || t.totalTrades === 0 ? 'No trade was made.' : `${many(t.closedTrades, 'trade', 'trades')} closed, ${count(t.openTrades)} open. Paper result ${rupees(t.netPnl)}, ${t.totalR.toFixed(2)} R. ${many(t.avoidedLosses, 'loss', 'losses')} avoided, ${many(t.missedOpportunities, 'winner', 'winners')} missed.`],
    ['What was learned?', !l || l.cyclesCount === 0 ? 'No learning cycle ran.' : `${many(l.cyclesCount, 'cycle', 'cycles')}: ${l.cycles.slice(0, 3).map((c) => `${plain(c.agent)} looked at ${many(c.tradesAnalysed, 'trade', 'trades')}`).join('; ')}.`],
  ];
}

const VERDICT: Record<string, Tone> = { TRADE: 'good', WAIT: 'wait', REJECT: 'bad' };
const VIEWS = ['brief', 'entries', 'verdicts', 'performance'];

type Review = TraderCeoDecisionRow['claude'];
function ClaudeSays({ review }: { review: Review }) {
  if (!review) return <span className="text-muted">Not reviewed</span>;
  if (!review.verdict) return <span className="text-muted">{review.status === 'PENDING' ? 'Not finished' : 'No answer'}</span>;
  return <span><State tone={VERDICT[review.verdict] ?? 'none'}>{plain(review.verdict)}</State>{review.confidence != null && <span className="block text-[12px] text-muted">{share(review.confidence / 100)} sure</span>}</span>;
}

/** What each reviewer's yes would have returned, over the same settled setups. */
function ClaudeAgainstRules({ read }: { read: ReturnType<typeof useRead<ClaudeReviewStatus>> }) {
  return <Wait read={read} what="The comparison">{(d) => {
    const c = d.comparison; const done = d.last24h.DONE ?? 0; const failed = d.last24h.FAILED ?? 0;
    const state = d.mode === 'off' ? 'Claude is off' : d.hasKey ? `Recording only, ${count(done)} reviewed in 24 h${failed > 0 ? `, ${count(failed)} failed` : ''}` : 'On, but no API key is set';
    return (
      <Section title="Claude against the rules" meta={state} divider={false} data-testid="claude-against-rules">
        <DataTable caption="Claude against the rules" rows={[['Rules said trade', c.rules], ['Claude said trade', c.claude], ['Every setup', c.everySetup]] as Array<[string, ReviewScorecard]>} rowKey={(x) => x[0]} columns={[{ key: 'who', label: 'If you had taken', cell: (x) => x[0] }, { key: 'n', label: 'Setups', cell: (x) => count(x[1].taken) }, { key: 'hit', label: 'Reached target', cell: (x) => (x[1].taken > 0 ? share(x[1].targetHits / x[1].taken) : NONE) }, { key: 'avg', label: 'Average, R', cell: (x) => x[1].avgR?.toFixed(2) ?? NONE }, { key: 'total', label: 'Total, R', cell: (x) => (x[1].taken > 0 ? x[1].totalR.toFixed(2) : NONE) }]} />
        <p className="pb-4 pt-2 text-[12px] text-muted">{c.enough ? `${count(c.resolved)} settled setups.` : `${count(c.resolved)} settled setups so far. At least 30 are needed before this means anything.`} R is the amount risked on a setup. Claude changes no trade.</p>
      </Section>
    );
  }}</Wait>;
}

/** The Trader CEO's daily brief and what came of it (boards "Admin-Notebook…"). Never shown to customers. */
export function Notebook() {
  const [asked] = useAddress('view', 'brief');
  const view = VIEWS.includes(asked) ? asked : 'brief';
  const [onDay, setDay] = useAddress('day', '');
  const status = useRead(admin.traderCeo.status, 'ceo', 20_000);
  const today = useRead(() => (onDay ? admin.notebook.brief(onDay) : admin.notebook.today()), `brief${onDay}`, 30_000);
  const quality = useRead(() => admin.notebook.quality(30), 'quality', 60_000);
  const briefs = useRead(view === 'brief' ? () => admin.notebook.briefs(30) : null, 'briefs', 60_000);
  const entries = useRead(view === 'entries' ? () => admin.notebook.entries({ limit: 100 }) : null, 'entries', 20_000);
  const verdicts = useRead(view === 'verdicts' ? () => admin.traderCeo.decisions({ limit: 100 }) : null, 'verdicts', 15_000);
  const claude = useRead(view === 'verdicts' ? admin.traderCeo.claude : null, 'claude', 60_000);
  const [entry, setEntry] = useState<NotebookEntryRow | null>(null);
  const act = useAsk(() => { today.refresh(); quality.refresh(); entries.refresh(); briefs.refresh(); });
  const b = today.data?.brief; const q = quality.data; const s = status.data;
  const href = (v: string) => (v === 'brief' ? '/notebook' : `/notebook?view=${v}`);
  return (
    <Page id="notebook" title="Notebook" context="The Trader CEO's daily brief and what came of it" actions={<>
      <Button variant="outline" onClick={() => act.ask({ title: 'Reconcile outcomes?', effect: 'The end of every closed paper trade is written beside the entry it belongs to. No entry is changed.', action: 'Reconcile', danger: false, run: admin.notebook.reconcile, done: (a) => `${many((a as { reconciled: number }).reconciled, 'entry', 'entries')} got an outcome.` })}>Reconcile outcomes</Button>
      <Button variant="outline" onClick={() => act.ask({ title: "Rebuild today's brief?", effect: 'It is written again from what was recorded today.', action: 'Rebuild', danger: false, run: admin.notebook.refresh, done: 'The brief is new.' })}>Rebuild today&apos;s brief</Button>
    </>}>
      <Figures label="Now" items={[
        { label: 'Mode', value: s ? plain(s.mode) : null, note: s && `Engine ${s.engineEnabled ? 'on' : 'off'}` }, { label: 'Market phase', value: b ? plain(b.phaseReached) : null, note: b && day(b.sessionDate) }, { label: 'Opportunities', value: b ? count(b.opportunitiesIdentified) : null, note: b && `${count(b.opportunitiesTaken)} traded, ${count(b.opportunitiesRejected + b.waitCount)} withheld` },
        { label: 'Won', value: q ? (q.outcomes.closedTrades === 0 ? 'None yet' : `${q.outcomes.wins} of ${q.outcomes.closedTrades}`) : null, note: '30 days' }, { label: 'Losses avoided', value: q ? count(q.outcomes.avoidedLosses) : null, note: '30 days' }, { label: 'Winners missed', value: q ? count(q.outcomes.missedOpportunities) : null, note: '30 days' },
      ]} />
      <Tabs label="Notebook" current={href(view)} className="mb-4 mt-1" items={[{ href: href('brief'), label: 'Daily brief' }, { href: href('entries'), label: 'Entries' }, { href: href('verdicts'), label: 'Verdicts' }, { href: href('performance'), label: 'Performance' }]} />
      {view === 'brief' && (
        <Columns side={<Section title="Earlier briefs" divider={false}><Wait read={briefs} what="Earlier briefs">{(d) => <DataTable caption="Earlier briefs" rows={d.items} rowKey={(x) => x.id} selectedKey={b?.id} empty={<span className="text-[13px] text-muted">None yet.</span>} columns={[{ key: 'day', label: 'Day', cell: (x) => <button type="button" onClick={() => setDay(x.sessionDate.slice(0, 10))} className="text-accent hover:underline">{day(x.sessionDate)}</button> }, { key: 'found', label: 'Found', cell: (x) => count(x.opportunitiesIdentified) }, { key: 'taken', label: 'Taken', cell: (x) => count(x.opportunitiesTaken) }]} />}</Wait>{onDay && <Button variant="outline" className="mt-3" onClick={() => setDay('')}>Back to today</Button>}</Section>}>
          <Wait read={today} what="The brief" height="h-[420px]">{(d) => <ol aria-label={`Brief of ${day(d.brief.sessionDate)}`}>{answers(d.brief, s?.mode ?? '', !!s?.engineEnabled).map(([question, answer], i) => <li key={question} className="grid grid-cols-[30px_minmax(0,1fr)] border-b border-border py-3"><span className="text-muted">{i + 1}</span><span><h2 className="font-semibold">{question}</h2><p>{answer}</p></span></li>)}</ol>}</Wait>
        </Columns>
      )}
      {view === 'entries' && <Wait read={entries} what="The entries" height="h-[360px]">{(d) => <><DataTable caption="Entries" rows={d.items} rowKey={(e) => e.id} empty={<span className="text-[13px] text-muted">No entry yet.</span>} columns={[
        { key: 'time', label: 'Time', cell: (e) => when(e.createdAt) }, { key: 'stock', label: 'Stock', align: 'left', cell: (e) => <b className="font-semibold">{e.symbol ?? NONE}</b> }, { key: 'agent', label: 'Agent', align: 'left', hideOnPhone: true, cell: (e) => plain(e.agentId) }, { key: 'kind', label: 'Kind', align: 'left', cell: (e) => plain(e.entryKind) },
        { key: 'note', label: 'Note', align: 'left', cell: (e) => <button type="button" onClick={() => setEntry(e)} className="block max-w-[520px] truncate text-left hover:text-accent">{e.title || e.summary}</button> }, { key: 'later', label: 'What came of it', align: 'left', hideOnPhone: true, cell: (e) => (e.outcomeStatus ? `${plain(e.outcomeStatus)}${e.realizedR != null ? `, ${e.realizedR.toFixed(2)} R` : ''}` : '') },
      ]} /><p className="pt-2 text-[12px] text-muted">An entry is never changed after it is written. What happened later is added beside it.</p></>}</Wait>}
      {view === 'verdicts' && <ClaudeAgainstRules read={claude} />}
      {view === 'verdicts' && <Wait read={verdicts} what="The verdicts" height="h-[360px]">{(d) => <><DataTable caption="Verdicts" rows={d.items} rowKey={(v) => v.id} empty={<span className="text-[13px] text-muted">No verdict yet.</span>} columns={[
        { key: 'time', label: 'Time', cell: (v) => when(v.decidedAt) }, { key: 'stock', label: 'Stock', align: 'left', cell: (v) => <><b className="font-semibold">{v.symbol}</b>{v.setupName && <span className="block text-[12px] text-muted">{v.setupName}</span>}</> }, { key: 'verdict', label: 'Verdict', align: 'left', cell: (v) => <State tone={VERDICT[v.verdict] ?? 'none'}>{plain(v.verdict)}</State> },
        { key: 'claude', label: 'Claude', align: 'left', cell: (v) => <ClaudeSays review={v.claude} /> }, { key: 'for', label: 'For, against', cell: (v) => `${v.supporting}, ${v.opposing}` }, { key: 'reason', label: 'Reason', align: 'left', cell: (v) => <span className="block max-w-[420px] whitespace-normal">{v.summary}{v.claude?.summary && <span className="block text-[12px] text-muted">Claude: {v.claude.summary}</span>}</span> }, { key: 'then', label: 'What happened', align: 'left', hideOnPhone: true, cell: (v) => verdictOutcome(v) },
      ]} /><p className="pt-2 text-[12px] text-muted">{s?.mode === 'shadow' ? 'Shadow mode: recorded only. ' : ''}Never shown to customers.</p></>}</Wait>}
      {view === 'performance' && <Wait read={quality} what="The results" height="h-[360px]">{(d) => (
        <div className="grid items-start gap-x-8 gap-y-6 min-[1000px]:grid-cols-2">
          <Section title="Is it as right as it is sure?" meta={`${count(d.confidenceCalibration.sample)} closed trades`} divider={false}><DataTable caption="How sure, and how often right" rows={d.confidenceCalibration.bins} rowKey={(x) => x.label} empty={<span className="text-[13px] text-muted">Too few closed trades.</span>} columns={[{ key: 'bin', label: 'Said it was', cell: (x) => x.label }, { key: 'sample', label: 'Trades', cell: (x) => count(x.sample) }, { key: 'said', label: 'Sure on average', cell: (x) => (x.sample > 0 ? sure(x.avgPredicted) : '') }, { key: 'right', label: 'Really won', cell: (x) => (x.sample > 0 ? sure(x.empiricalWinRate) : 'None yet') }]} /></Section>
          <Section title="By kind of setup" divider={false}><DataTable caption="Results by setup" rows={d.strategyAttribution} rowKey={(x) => `${x.setupId}${x.regime}`} empty={<span className="text-[13px] text-muted">No closed trade yet.</span>} columns={[{ key: 'setup', label: 'Setup', cell: (x) => <>{x.setupName}<span className="block text-[12px] text-muted">{plain(x.regime)}</span></> }, { key: 'closed', label: 'Closed', cell: (x) => count(x.trades) }, { key: 'won', label: 'Won', cell: (x) => sure(x.winRate) || NONE }, { key: 'r', label: 'Average, R', cell: (x) => x.avgR?.toFixed(2) ?? NONE }, { key: 'net', label: 'Net', cell: (x) => rupees(x.totalPnl) }]} /></Section>
          <Section title="From finding to verdict" meta="30 days"><DataTable caption="Findings" rows={[['Scans', d.findings.scans], ['Setups made', d.findings.candidatesGenerated], ['Accepted', d.findings.candidatesAccepted], ['Refused', d.findings.candidatesRejected], ...Object.entries(d.findings.ceoVerdicts).map(([k, n]) => [`Trader CEO: ${plain(k).toLowerCase()}`, n] as [string, number])] as Array<[string, number]>} rowKey={(x) => x[0]} columns={[{ key: 'what', label: 'What', cell: (x) => x[0] }, { key: 'n', label: 'Count', cell: (x) => count(x[1]) }]} /></Section>
        </div>
      )}</Wait>}
      <SidePanel open={entry !== null} title={entry?.symbol ?? 'Entry'} onClose={() => setEntry(null)}>{entry && <div className="flex flex-col gap-3"><p className="text-[12px] text-muted">{when(entry.createdAt)}, {plain(entry.agentId)}{entry.confidence != null && `, ${sure(entry.confidence)} sure`}</p><h3 className="font-semibold">{entry.title}</h3><p className="whitespace-pre-wrap">{entry.summary}</p>{entry.reasoning && <><h3 className="font-semibold">Why</h3><p className="whitespace-pre-wrap">{entry.reasoning}</p></>}<h3 className="font-semibold">What came of it</h3><p>{entry.postHocSummary ?? 'Nothing was added yet.'}</p></div>}</SidePanel>
      {act.window}
    </Page>
  );
}
