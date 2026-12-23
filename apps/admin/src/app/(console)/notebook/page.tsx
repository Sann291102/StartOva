'use client';

import { useState } from 'react';
import {
  admin,
  type DailyBriefRow,
  type NotebookEntryRow,
  verdictOutcome,
  type TraderCeoDecisionRow,
} from '@/lib/api';
import {
  Empty,
  MetricCard,
  Panel,
  Pill,
  SectionTitle,
  Table,
  Td,
  Th,
  ago,
  fmtNum,
  fmtTime,
  usePolling,
} from '@/components/ui';

function toneForOutcome(status: string | null): 'good' | 'warn' | 'bad' | 'info' | 'neutral' {
  switch (status) {
    case 'TARGET_HIT':
    case 'AVOIDED_LOSS':
      return 'good';
    case 'STOP_HIT':
    case 'MISSED_OPPORTUNITY':
      return 'bad';
    case 'PENDING':
      return 'warn';
    default:
      return 'neutral';
  }
}

function toneForVerdict(verdict: string): 'good' | 'warn' | 'bad' | 'info' | 'neutral' {
  switch (verdict) {
    case 'TRADE':
      return 'good';
    case 'WAIT':
      return 'warn';
    case 'REJECT':
    case 'HALTED':
      return 'bad';
    default:
      return 'neutral';
  }
}

export default function NotebookAndQualityPage() {
  const [tab, setTab] = useState<'brief' | 'entries' | 'decisions' | 'quality'>('brief');
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedDecision, setSelectedDecision] = useState<Record<string, unknown> | null>(null);

  const today = usePolling(() => admin.notebook.today(), [], 20_000);
  const briefs = usePolling(() => admin.notebook.briefs(14), [], 60_000);
  const ceoStatus = usePolling(() => admin.traderCeo.status(), [], 15_000);
  const ceoDecisions = usePolling(() => admin.traderCeo.decisions({ limit: 80 }), [], 20_000);
  const quality = usePolling(() => admin.notebook.quality(days), [days], 30_000);
  const session = usePolling(() => admin.session.status(), [], 30_000);

  const brief: DailyBriefRow | undefined = today.data?.brief;
  const entries: NotebookEntryRow[] = today.data?.entries ?? [];
  const decisions: TraderCeoDecisionRow[] = ceoDecisions.data?.items ?? [];
  const q = quality.data;

  async function refreshBrief() {
    setBusy(true);
    setNotice(null);
    try {
      await admin.notebook.refresh();
      await today.refresh();
      setNotice('Daily Intelligence Brief rebuilt from latest observations and outcomes.');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Failed to refresh brief.');
    } finally {
      setBusy(false);
    }
  }

  async function reconcileOutcomes() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await admin.notebook.reconcile();
      await today.refresh();
      setNotice(`Reconciled ${res.reconciled} post-hoc outcome(s) cleanly without altering decision-time reasoning.`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Reconciliation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function inspectDecision(id: string) {
    try {
      const trace = await admin.traderCeo.trace(id);
      setSelectedDecision(trace);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not load decision trace.');
    }
  }

  return (
    <div className="mx-auto max-w-[1650px] space-y-5 p-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">Intelligence Notebook &amp; Performance</h1>
          <p className="text-[12px] text-muted">
            Trader CEO consolidated daily briefing, immutable decision reasoning vs. post-hoc outcomes, and attribution metrics.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void reconcileOutcomes()}
            className="rounded-md border border-white/15 px-3 py-1.5 text-[11.5px] font-medium hover:border-accent disabled:opacity-50"
          >
            Reconcile Outcomes
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void refreshBrief()}
            className="rounded-md bg-accent px-3 py-1.5 text-[11.5px] font-semibold text-accent-on hover:opacity-90 disabled:opacity-50"
          >
            {busy ? 'Working…' : 'Rebuild Daily Brief'}
          </button>
        </div>
      </header>

      {notice && (
        <div className="rounded-md border border-accent bg-accent-bg px-3 py-2 text-[12px] text-text">{notice}</div>
      )}

      {/* Session & CEO Header */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <MetricCard
          label="Trader CEO Mode"
          accent="purple"
          value={ceoStatus.data ? ceoStatus.data.mode.toUpperCase() : '—'}
          sub={ceoStatus.data ? `Engine ${ceoStatus.data.engineEnabled ? 'ARMED' : 'OFF'}` : undefined}
        />
        <MetricCard
          label="Session Phase (NSE)"
          accent="violet"
          value={session.data?.expected?.NSE ?? '—'}
          sub={brief ? `Brief: ${brief.phaseReached}` : undefined}
        />
        <MetricCard
          label="Opportunities"
          accent="slate"
          value={brief ? fmtNum(brief.opportunitiesIdentified) : '—'}
          sub={brief ? `${brief.opportunitiesTaken} traded · ${brief.waitCount} WAIT/withheld` : undefined}
        />
        <MetricCard
          label="Precision (Win Rate)"
          accent="green"
          value={q?.outcomes.winRate != null ? `${(q.outcomes.winRate * 100).toFixed(1)}%` : '—'}
          sub={q ? `${q.outcomes.closedTrades} closed · ${q.outcomes.falsePositives} false pos` : undefined}
        />
        <MetricCard
          label="Counterfactuals"
          accent="amber"
          value={q ? `${q.outcomes.avoidedLosses} avoided / ${q.outcomes.missedOpportunities} missed` : '—'}
          sub={`${days}d window`}
        />
      </div>

      {/* View Switcher */}
      <div className="flex flex-wrap gap-2 border-b border-white/[0.08] pb-2">
        {(
          [
            ['brief', 'Daily Consolidated Brief (9 Questions)'],
            ['entries', `Notebook Entries (${entries.length})`],
            ['decisions', `Trader CEO Verdicts (${decisions.length})`],
            ['quality', 'Performance Intelligence & Calibration'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors ${
              tab === k ? 'bg-accent-bg text-accent border border-accent' : 'text-muted hover:text-text border border-white/[0.06]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'brief' && (
        <div className="space-y-4">
          {brief ? (
            <>
              <Panel title={`Daily Brief · ${brief.sessionDate}`} subtitle={`Phase ${brief.phaseReached} · updated ${ago(brief.updatedAt)}`}>
                <div className="space-y-4 p-4 text-[12.5px]">
                  <div>
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-accent">1. What happened in the market &amp; 6. Trader CEO conclusion</div>
                    <p className="mt-1 text-text">{brief.marketNarrative}</p>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="rounded-lg border border-white/[0.06] bg-black/20 p-3">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">2. Agent observations today</div>
                      <ul className="mt-2 space-y-1 text-[11.5px]">
                        {brief.agentHighlights.sentinelObservations.length === 0 ? (
                          <li className="text-faint">No Sentinel observations recorded today.</li>
                        ) : (
                          brief.agentHighlights.sentinelObservations.map((o, i) => (
                            <li key={i} className="flex justify-between">
                              <span className="font-mono text-text">{o.agent} ({o.category})</span>
                              <span className="num text-muted">{fmtNum(o.count)}</span>
                            </li>
                          ))
                        )}
                      </ul>
                    </div>

                    <div className="rounded-lg border border-white/[0.06] bg-black/20 p-3">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">3 &amp; 4. Opportunities taken vs. rejected / withheld</div>
                      <div className="mt-2 grid grid-cols-2 gap-2 text-[11.5px]">
                        <div>Identified: <b>{brief.opportunitiesIdentified}</b></div>
                        <div>Taken (traded): <b>{brief.opportunitiesTaken}</b></div>
                        <div>Scanner rejected: <b>{brief.opportunitiesRejected}</b></div>
                        <div>CEO WAIT / withheld: <b>{brief.waitCount}</b></div>
                      </div>
                      {Object.keys(brief.agentHighlights.refusalBreakdown).length > 0 && (
                        <div className="mt-2 border-t border-white/[0.06] pt-2 text-[11px] text-faint">
                          Top refusals:{' '}
                          {Object.entries(brief.agentHighlights.refusalBreakdown)
                            .sort((a, b) => b[1] - a[1])
                            .slice(0, 4)
                            .map(([k, v]) => `${k} (${v})`)
                            .join(', ')}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="rounded-lg border border-white/[0.06] bg-black/20 p-3">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">5. Disagreements &amp; conflicts</div>
                      {brief.majorConflicts.length === 0 ? (
                        <p className="mt-2 text-[11.5px] text-faint">No inter-agent conflicts flagged today.</p>
                      ) : (
                        <ul className="mt-2 space-y-1.5 text-[11.5px]">
                          {brief.majorConflicts.slice(0, 6).map((c) => (
                            <li key={c.decisionId} className="rounded border border-white/[0.05] px-2 py-1.5">
                              <span className="font-semibold text-amber">{c.symbol}</span> — {c.summary}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="rounded-lg border border-white/[0.06] bg-black/20 p-3">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">8 &amp; 9. Post-trade outcomes &amp; learning</div>
                      {brief.postTradeOutcomes ? (
                        <div className="mt-2 grid grid-cols-2 gap-2 text-[11.5px]">
                          <div>Closed trades: <b>{brief.postTradeOutcomes.closedTrades}</b> ({brief.postTradeOutcomes.openTrades} open)</div>
                          <div>Net P&amp;L: <b>₹{fmtNum(brief.postTradeOutcomes.netPnl)}</b> ({brief.postTradeOutcomes.totalR.toFixed(2)}R)</div>
                          <div>Avoided losses: <b className="text-up">{brief.postTradeOutcomes.avoidedLosses}</b></div>
                          <div>Missed winners: <b className="text-amber">{brief.postTradeOutcomes.missedOpportunities}</b></div>
                        </div>
                      ) : (
                        <p className="mt-2 text-[11.5px] text-faint">No outcomes reconciled yet.</p>
                      )}
                      {brief.learningSummary && (
                        <div className="mt-2 border-t border-white/[0.06] pt-2 text-[11px] text-muted">
                          Learning cycles today: {brief.learningSummary.cyclesCount}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </Panel>

              {briefs.data && briefs.data.items.length > 0 && (
                <Panel title="Recent daily briefs archive" subtitle={`${briefs.data.items.length} trading days`}>
                  <Table head={<><Th>Session Date</Th><Th>Phase</Th><Th className="text-right">Identified</Th><Th className="text-right">Taken</Th><Th className="text-right">WAIT</Th><Th>Narrative</Th></>}>
                    {briefs.data.items.map((b) => (
                      <tr key={b.id} className="hover:bg-white/[0.03]">
                        <Td className="font-mono">{b.sessionDate}</Td>
                        <Td><Pill tone="info">{b.phaseReached}</Pill></Td>
                        <Td className="num text-right">{fmtNum(b.opportunitiesIdentified)}</Td>
                        <Td className="num text-right">{fmtNum(b.opportunitiesTaken)}</Td>
                        <Td className="num text-right">{fmtNum(b.waitCount)}</Td>
                        <Td className="max-w-xl truncate text-muted">{b.marketNarrative}</Td>
                      </tr>
                    ))}
                  </Table>
                </Panel>
              )}
            </>
          ) : (
            <Panel><Empty>{today.loading ? 'Building daily brief…' : today.error ?? 'No daily brief yet.'}</Empty></Panel>
          )}
        </div>
      )}

      {tab === 'entries' && (
        <Panel title="Chronological Intelligence Notebook Entries" subtitle="Decision-time reasoning stays immutable; post-hoc outcomes fill separate columns">
          {entries.length > 0 ? (
            <Table head={<><Th>Time</Th><Th>Kind</Th><Th>Agent</Th><Th>Symbol</Th><Th>Entry Reasoning / Verdict</Th><Th>Post-Hoc Outcome</Th></>}>
              {entries.map((e) => (
                <tr key={e.id} className="hover:bg-white/[0.03]">
                  <Td className="num text-muted">{fmtTime(e.createdAt)}</Td>
                  <Td><Pill tone="neutral">{e.entryKind}</Pill></Td>
                  <Td className="font-mono text-[11px]">{e.agentId}</Td>
                  <Td className="font-medium">{e.symbol ?? '—'}</Td>
                  <Td className="max-w-lg">
                    <div className="font-medium text-text">{e.title}</div>
                    <div className="text-[11px] text-muted">{e.reasoning}</div>
                  </Td>
                  <Td className="max-w-xs">
                    {e.outcomeStatus ? (
                      <div>
                        <Pill tone={toneForOutcome(e.outcomeStatus)}>{e.outcomeStatus}</Pill>
                        {e.postHocSummary && <div className="mt-1 text-[11px] text-faint">{e.postHocSummary}</div>}
                      </div>
                    ) : (
                      <span className="text-faint">pending evaluation</span>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty>No notebook entries recorded for today yet.</Empty>
          )}
        </Panel>
      )}

      {tab === 'decisions' && (
        <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
          <Panel title="Trader CEO Verdicts" subtitle="Click any verdict to inspect contributors, conflicts, and outcome">
            {decisions.length > 0 ? (
              <Table head={<><Th>Time</Th><Th>Symbol</Th><Th>Path</Th><Th>Verdict</Th><Th>What happened</Th><Th>Support / Oppose</Th><Th>Summary</Th></>}>
                {decisions.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => void inspectDecision(d.id)}
                    className="cursor-pointer hover:bg-white/[0.04]"
                  >
                    <Td className="num text-muted">{fmtTime(d.decidedAt)}</Td>
                    <Td className="font-medium">{d.symbol}</Td>
                    <Td className="text-muted">Path {d.path}</Td>
                    <Td><Pill tone={toneForVerdict(d.verdict)}>{d.verdict}</Pill></Td>
                    <Td className="max-w-[240px] truncate" title={d.execution?.reason ?? undefined}>{verdictOutcome(d)}</Td>
                    <Td className="num">{d.supporting} / {d.opposing}</Td>
                    <Td className="max-w-md truncate text-muted">{d.summary}</Td>
                  </tr>
                ))}
              </Table>
            ) : (
              <Empty>No Trader CEO decisions recorded yet.</Empty>
            )}
          </Panel>

          <Panel title="Decision Trace" subtitle={selectedDecision ? 'Contributors & post-trade audit' : 'Select a decision on the left'}>
            {selectedDecision ? (
              <pre className="max-h-[540px] overflow-auto p-3 text-[11px] leading-relaxed text-muted">
                {JSON.stringify(selectedDecision, null, 2)}
              </pre>
            ) : (
              <Empty>Click a row to inspect full contributor votes, conflict resolution, and linked trade outcome.</Empty>
            )}
          </Panel>
        </div>
      )}

      {tab === 'quality' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <SectionTitle>Attribution &amp; Confidence Calibration ({days}d)</SectionTitle>
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="rounded-md border border-white/10 bg-black/40 px-2.5 py-1 text-[12px] outline-none focus:border-accent"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
          </div>

          {q ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard label="Closed Trades" accent="purple" value={fmtNum(q.outcomes.closedTrades)} sub={`${q.outcomes.wins}W / ${q.outcomes.losses}L`} />
                <MetricCard label="False Positive Rate" accent="red" value={q.outcomes.falsePositiveRate != null ? `${(q.outcomes.falsePositiveRate * 100).toFixed(1)}%` : '—'} sub={`${q.outcomes.falsePositives} losing entries`} />
                <MetricCard label="Total Realized R" accent="green" value={`${q.outcomes.totalR >= 0 ? '+' : ''}${q.outcomes.totalR}R`} sub={`₹${fmtNum(q.outcomes.totalPnl)} net`} />
                <MetricCard label="Brier Score" accent="violet" value={q.confidenceCalibration.brierScore != null ? String(q.confidenceCalibration.brierScore) : '—'} sub={`${q.confidenceCalibration.sample} calibrated sample(s)`} />
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Strategy & Regime Attribution" subtitle="Actual closed paper trades (excluding synthetic verification runs)">
                  {q.strategyAttribution.length > 0 ? (
                    <Table head={<><Th>Strategy</Th><Th>Regime</Th><Th className="text-right">Trades</Th><Th className="text-right">Win %</Th><Th className="text-right">Avg R</Th><Th className="text-right">P&amp;L</Th></>}>
                      {q.strategyAttribution.map((s) => (
                        <tr key={`${s.setupId}-${s.regime}`} className="hover:bg-white/[0.03]">
                          <Td className="font-medium">{s.setupName}</Td>
                          <Td className="text-muted">{s.regime}</Td>
                          <Td className="num text-right">{s.trades}</Td>
                          <Td className="num text-right">{s.winRate != null ? `${(s.winRate * 100).toFixed(0)}%` : '—'}</Td>
                          <Td className="num text-right">{s.avgR != null ? `${s.avgR}R` : '—'}</Td>
                          <Td className="num text-right">₹{fmtNum(s.totalPnl)}</Td>
                        </tr>
                      ))}
                    </Table>
                  ) : (
                    <Empty>No closed strategy trades in this window.</Empty>
                  )}
                </Panel>

                <Panel title="Confidence Calibration Bins" subtitle="Predicted Setup Quality vs Empirical Win Rate">
                  <Table head={<><Th>Confidence Bin</Th><Th className="text-right">Sample</Th><Th className="text-right">Predicted</Th><Th className="text-right">Observed Win %</Th></>}>
                    {q.confidenceCalibration.bins.map((b) => (
                      <tr key={b.label} className="hover:bg-white/[0.03]">
                        <Td className="font-mono">{b.label}</Td>
                        <Td className="num text-right">{b.sample}</Td>
                        <Td className="num text-right">{b.avgPredicted != null ? `${(b.avgPredicted * 100).toFixed(1)}%` : '—'}</Td>
                        <Td className="num text-right">{b.empiricalWinRate != null ? `${(b.empiricalWinRate * 100).toFixed(1)}%` : '—'}</Td>
                      </tr>
                    ))}
                  </Table>
                </Panel>
              </div>
            </>
          ) : (
            <Panel><Empty>{quality.loading ? 'Computing attribution…' : quality.error ?? 'Unavailable.'}</Empty></Panel>
          )}
        </div>
      )}
    </div>
  );
}

