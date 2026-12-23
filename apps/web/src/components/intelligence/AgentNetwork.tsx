'use client';

import { useEffect, useState } from 'react';
import { useAgentDetail, useWorkstationActivity, type WorkstationAgent, type WorkstationAgentDetail } from '@/lib/intelligence/api';
import { PROPOSED_AGENTS, agentCode, type ProposedAgent } from '@/lib/intelligence/model';
import { Badge, INTEL, Panel, Unavailable, fmtAge, fmtTimeIst } from './ui';

type Filter = 'all' | 'built' | 'proposed' | 'errors';

/**
 * Every agent on the server roster (from the component registry, via
 * `GET /workstation/agents`), plus the roles the design asks for that do not
 * exist yet, drawn dashed. Clicking a card opens the drawer.
 */
export function AgentNetwork({
  agents,
  failed,
  loading,
  openAgent,
  onOpenAgent,
  onClose,
}: {
  agents: WorkstationAgent[] | undefined;
  failed: boolean;
  loading: boolean;
  openAgent: string | null;
  onOpenAgent: (name: string) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const list = agents ?? [];
  const errors = list.filter((a) => a.state === 'error');
  const showBuilt = filter === 'all' || filter === 'built' ? list : filter === 'errors' ? errors : [];
  const showProposed = filter === 'all' || filter === 'proposed' ? PROPOSED_AGENTS : [];

  const selectedBuilt = openAgent ? list.find((a) => a.name === openAgent) : undefined;
  const selectedProposed = openAgent ? PROPOSED_AGENTS.find((p) => p.code === openAgent) : undefined;

  return (
    <Panel
      testId="intel-agent-network"
      title={
        <span>
          Agent network{' '}
          <span className="ml-1 font-normal normal-case tracking-normal text-slate-500">
            Every agent comes from the server roster, with its state from its own telemetry.
            {PROPOSED_AGENTS.length > 0 && ' Dashed cards are proposed: they do not exist in the repository yet.'}
          </span>
        </span>
      }
      aside={
        <div className="flex gap-1" role="group" aria-label="Filter agents">
          {(
            [
              ['all', `All ${list.length + PROPOSED_AGENTS.length}`],
              ['built', `Built ${list.length}`],
              ['proposed', `Proposed ${PROPOSED_AGENTS.length}`],
              ['errors', `Errors ${errors.length}`],
            ] as const
          )
            .filter(([id]) => id !== 'proposed' || PROPOSED_AGENTS.length > 0)
            .map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
                filter === id ? 'border-[#9A86FF]/60 bg-[#9A86FF]/15 text-[#C9BEFF]' : 'border-white/10 text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      }
    >
      {failed && <Unavailable what="The agent roster" />}
      {loading && <div className="h-32 animate-pulse rounded-xl bg-white/[0.04]" />}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {showBuilt.map((a) => (
          <BuiltCard key={`${a.system}|${a.name}`} agent={a} onOpen={onOpenAgent} />
        ))}
        {showProposed.map((p) => (
          <ProposedCard key={p.code} agent={p} onOpen={onOpenAgent} />
        ))}
      </div>
      {(selectedBuilt || selectedProposed) && (
        <AgentDrawer built={selectedBuilt} proposed={selectedProposed} onClose={onClose} />
      )}
    </Panel>
  );
}

function stateBadge(a: WorkstationAgent) {
  if (a.state === 'running') return <Badge tone="cyan">Running</Badge>;
  if (a.state === 'error') return <Badge tone="bear">Error</Badge>;
  if (a.lastSeen === null) return <Badge tone="muted">Quiet 24 h</Badge>;
  return <Badge tone="bull">Online · idle</Badge>;
}

function BuiltCard({ agent, onOpen }: { agent: WorkstationAgent; onOpen: (n: string) => void }) {
  return (
    <button
      type="button"
      data-testid={`intel-agent-card-${agent.name}`}
      onClick={() => onOpen(agent.name)}
      className={`flex min-h-[150px] flex-col rounded-xl border p-3 text-left transition-colors hover:border-white/25 ${
        agent.state === 'error' ? 'border-[#FF5470]/40 bg-[#FF5470]/[0.03]' : agent.system === 'autonomous' ? 'border-[#39DCEB]/25 bg-[#0A1022]' : 'border-white/[0.07] bg-[#0A1022]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[#9A86FF]/40 text-[9px] font-bold text-[#C9BEFF]">{agentCode(agent.name)}</span>
          <div>
            <div className="text-[13px] font-semibold leading-tight text-slate-100">{agent.label}</div>
            <div className={`text-[10px] text-slate-500 ${INTEL.mono}`}>{agent.name}</div>
          </div>
        </div>
        {stateBadge(agent)}
      </div>
      <p className="mt-2 line-clamp-2 text-[11.5px] text-slate-400">{agent.role}</p>
      <p className="mt-1 text-[11px] text-slate-500">{SYSTEM_LABEL[agent.system]}</p>
      {agent.detail && <p className="mt-1 line-clamp-2 text-[11.5px] text-slate-200">{agent.detail}</p>}
      <p className={`mt-auto pt-2 text-[10px] text-slate-500 ${INTEL.mono}`}>
        last seen {agent.lastSeen ? `${fmtTimeIst(agent.lastSeen)} (${fmtAge(agent.lastSeen)} ago)` : '—'} · {agent.transitions24h} transitions / 24 h
      </p>
    </button>
  );
}

function ProposedCard({ agent, onOpen }: { agent: ProposedAgent; onOpen: (n: string) => void }) {
  return (
    <button
      type="button"
      data-testid={`intel-proposed-card-${agent.code}`}
      onClick={() => onOpen(agent.code)}
      className="flex min-h-[150px] flex-col rounded-xl border border-dashed border-white/15 bg-white/[0.01] p-3 text-left hover:border-white/25"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-dashed border-white/20 text-[9px] font-bold text-slate-500">{agent.code}</span>
          <div>
            <div className="text-[13px] font-semibold leading-tight text-slate-300">{agent.label}</div>
            <div className={`text-[10px] text-slate-600 ${INTEL.mono}`}>{agent.id}</div>
          </div>
        </div>
        <Badge tone="violet">Proposed</Badge>
      </div>
      <p className="mt-2 text-[11.5px] text-slate-400">Proposed for {agent.stage.toLowerCase()}</p>
      <p className="mt-1 text-[11px] text-slate-500">Inputs: {agent.inputs}</p>
      <p className={`mt-auto pt-2 text-[10px] text-slate-600 ${INTEL.mono}`}>not in repository</p>
    </button>
  );
}

function AgentDrawer({ built, proposed, onClose }: { built?: WorkstationAgent; proposed?: ProposedAgent; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50" onClick={onClose} role="presentation">
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Agent details"
        data-testid="intel-agent-drawer"
        onClick={(e) => e.stopPropagation()}
        className="h-full w-full max-w-md overflow-y-auto border-l border-white/10 bg-[#0A1022] p-5"
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className={`text-[15px] ${INTEL.heading}`}>{built?.label ?? proposed?.label}</h3>
          <button type="button" onClick={onClose} className="rounded-md border border-white/10 px-2 py-0.5 text-[12px] text-slate-300" aria-label="Close">
            Close
          </button>
        </div>
        {built && (
          <dl className="space-y-3 text-[12.5px]">
            <Row k="Agent id" v={built.name} mono />
            <Row k="System" v={SYSTEM_LABEL[built.system]} />
            <Row k="Role" v={built.role} />
            <Row k="State now" v={built.state} />
            <Row k="Last seen" v={built.lastSeen ? `${fmtTimeIst(built.lastSeen)} IST (${fmtAge(built.lastSeen)} ago)` : 'No transition in the last 24 h'} />
            <Row k="Last detail" v={built.detail ?? '—'} />
            <Row k="Transitions, 24 h" v={`${built.transitions24h}`} mono />
            <Row k="Inputs" v={built.inputs.length ? built.inputs.join(' · ') : '—'} />
            <Row k="Outputs" v={built.outputs.length ? built.outputs.join(' · ') : '—'} />
            <AgentDetailSections system={built.system} agent={built.name} />
            <AgentRuns system={built.system} agent={built.name} />
            <p className="rounded-lg border border-white/[0.06] p-3 text-[11.5px] text-slate-500">
              Upstream and downstream dependencies are not recorded for agents yet. Read-only: nothing here can start, stop or steer an agent.
            </p>
          </dl>
        )}
        {proposed && (
          <dl className="space-y-3 text-[12.5px]">
            <Row k="Status" v="Proposed. Not in the repository." />
            <Row k="Proposed id" v={proposed.id} mono />
            <Row k="Pipeline stage" v={proposed.stage} />
            <Row k="Inputs" v={proposed.inputs} />
            <Row k="Contract" v={proposed.needs} />
          </dl>
        )}
      </aside>
    </div>
  );
}

const SYSTEM_LABEL: Record<WorkstationAgent['system'], string> = {
  intelligence: 'Intelligence pass',
  sentinel: 'Research agents',
  autonomous: 'Autonomous paper loop',
};

/** Run history: the last 24 runs this agent took part in (24 h), from the same activity API. */
function AgentRuns({ system, agent }: { system: 'intelligence' | 'sentinel' | 'autonomous'; agent: string }) {
  const q = useWorkstationActivity({ system, agent, limit: 24 });
  const runs = q.data?.pages[0]?.items ?? [];
  return (
    <div data-testid="intel-agent-runs">
      <dt className={INTEL.label}>Run history · last 24 runs (24 h)</dt>
      <dd className="mt-1">
        {q.isLoading && <div className="h-10 animate-pulse rounded-md bg-white/[0.04]" />}
        {q.isError && <p className="text-[11.5px] text-slate-500">Run history is unavailable right now. Nothing is shown in its place.</p>}
        {!q.isLoading && !q.isError && runs.length === 0 && <p className="text-[11.5px] text-slate-500">No runs in the last 24 hours.</p>}
        {runs.length > 0 && (
          <>
            <div className="mb-1.5 flex gap-[3px]" aria-hidden>
              {[...runs].reverse().map((r) => (
                <span
                  key={r.runId}
                  title={`${fmtTimeIst(r.startedAt)} · ${r.failed ? 'failed' : r.status}`}
                  className={`h-3 flex-1 rounded-sm ${r.failed ? 'bg-[#FF5470]/70' : r.status === 'running' ? 'bg-amber-400/60' : 'bg-[#2FD68B]/60'}`}
                />
              ))}
            </div>
            <ul className="space-y-0.5 text-[11.5px]">
              {runs.slice(0, 8).map((r) => (
                <li key={r.runId} className="flex justify-between gap-2 text-slate-400">
                  <span className="truncate">
                    {fmtTimeIst(r.startedAt)} · {r.symbol ?? 'market-wide'}
                  </span>
                  <span className={r.failed ? 'text-[#FF9AAB]' : 'text-slate-300'}>{r.failed ? 'failed' : r.status}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </dd>
    </div>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div>
      <dt className={INTEL.label}>{k}</dt>
      <dd className={`mt-0.5 text-slate-200 ${mono ? INTEL.mono : ''}`}>{v}</dd>
    </div>
  );
}

const HEALTH_TONE: Record<WorkstationAgentDetail['health']['status'], 'bull' | 'bear' | 'amber' | 'muted'> = {
  reporting: 'bull',
  failing: 'bear',
  overdue: 'amber',
  quiet: 'muted',
};

function fmtCadence(ms: number | null): string {
  if (!ms) return 'When something asks for it (no fixed interval)';
  const min = ms / 60_000;
  return min >= 1 ? `Every ${min % 1 === 0 ? min : min.toFixed(1)} min` : `Every ${Math.round(ms / 1000)} s`;
}

function fmtMs(ms: number | null): string {
  if (ms === null) return '—';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/**
 * What the agent is doing and why, from its own runs: health over 24 h, its
 * schedule, what it reported, and (pipeline agents) how it voted in the last
 * pass. Nothing here is inferred from the schedule alone.
 */
function AgentDetailSections({ system, agent }: { system: WorkstationAgent['system']; agent: string }) {
  const q = useAgentDetail(system, agent);
  if (q.isError && !q.data) return <p className="text-[11.5px] text-slate-500">Agent health is unavailable right now. Nothing is shown in its place.</p>;
  const d = q.data;
  if (!d) return <div className="h-16 animate-pulse rounded-md bg-white/[0.04]" />;
  const h = d.health;
  return (
    <>
      <div data-testid="intel-agent-health" data-status={h.status}>
        <dt className={INTEL.label}>Health · last 24 h, from its own runs</dt>
        <dd className="mt-1 space-y-1">
          <Badge tone={HEALTH_TONE[h.status]}>{h.status}</Badge> <span className="text-[11.5px] text-slate-300">{h.statusLabel}</span>
          <p className={`text-[11.5px] text-slate-400 ${INTEL.mono}`} data-testid="intel-agent-health-counts">
            {h.runs24h} runs · {h.ok24h} ok · {h.failed24h} failed{h.running ? ` · ${h.running} running` : ''} · median {fmtMs(h.medianMs)}
          </p>
          <p className="text-[11.5px] text-slate-500">
            last run {h.lastRunAt ? `${fmtTimeIst(h.lastRunAt)} IST` : '—'} · last ok {h.lastOkAt ? `${fmtTimeIst(h.lastOkAt)} IST` : '—'}
            {h.lastFailedAt ? ` · last failure ${fmtTimeIst(h.lastFailedAt)} IST` : ''}
          </p>
        </dd>
      </div>
      <div data-testid="intel-agent-schedule">
        <dt className={INTEL.label}>Schedule</dt>
        <dd className="mt-0.5 text-slate-200">
          {fmtCadence(d.schedule.cadenceMs)}
          {d.schedule.sessionBound ? ', in market hours' : ''}
          {d.schedule.sessionBound && !d.inSession ? ' (market closed now, so no run is due)' : ''}
          {d.schedule.trigger && <span className="block text-[11.5px] text-slate-500">{d.schedule.trigger}</span>}
        </dd>
      </div>
      {d.produces && <Row k="Produces" v={d.produces} />}
      {d.votes && (
        <div data-testid="intel-agent-votes" data-setups={d.votes.setups}>
          <dt className={INTEL.label}>Votes in the last pass · {d.votes.setups} open setups</dt>
          <dd className="mt-1 space-y-1 text-[11.5px]">
            {d.votes.byCheck.map((c) => (
              <p key={c.check} className="text-slate-300" data-testid={`intel-agent-vote-${c.check}`}>
                {c.label}
                {c.gating ? <span className="text-slate-500"> (gating)</span> : null}:{' '}
                <span className={`text-[#7CF0B8] ${INTEL.mono}`}>{c.agree}</span> agree ·{' '}
                <span className={`text-[#FF9AAB] ${INTEL.mono}`}>{c.disagree}</span> disagree · <span className={INTEL.mono}>{c.abstain}</span> no input
              </p>
            ))}
            <p className="text-slate-500">
              Pass on the {fmtTimeIst(d.votes.pass.candleAt, false)} IST candle. A vote is this agent&apos;s check on each open setup; it is a count, not a
              probability.
            </p>
          </dd>
        </div>
      )}
      {d.afterVerdict && (
        <div data-testid="intel-agent-after-verdict">
          <dt className={INTEL.label}>What each verdict led to · last 24 h (admins only)</dt>
          <dd className="mt-1 space-y-1.5 text-[11.5px]">
            <p className="text-slate-500">A verdict is not a trade. TRADE lets the setup try the execution gates, which can still refuse it.</p>
            {d.afterVerdict.length === 0 && <p className="text-slate-500">No verdicts in the last 24 hours.</p>}
            {d.afterVerdict.map((v, i) => (
              <div key={`${v.at}-${i}`} data-testid="intel-verdict-outcome" data-stage={v.stage}>
                <p className="text-slate-300">
                  <span className={`text-slate-500 ${INTEL.mono}`}>{fmtTimeIst(v.at)}</span> {v.symbol} · verdict {v.verdict} ·{' '}
                  <span className={v.stage === 'OPEN' ? 'text-[#7CF0B8]' : v.stage === 'FAILED' ? 'text-[#FF9AAB]' : 'text-slate-100'}>{v.label}</span>
                  {v.contract ? ` · ${v.contract}` : ''}
                </p>
                {v.reason && <p className="text-slate-500">{v.reason}</p>}
              </div>
            ))}
          </dd>
        </div>
      )}
      <div data-testid="intel-agent-findings">
        <dt className={INTEL.label}>What it reported · newest first</dt>
        <dd className="mt-1">
          {d.findings.length === 0 ? (
            <p className="text-[11.5px] text-slate-500">
              {d.findingsWithheld ? 'This agent works on StartOva’s own paper trades, so its reports are not shown.' : 'No report lines in the last 24 hours that you can see.'}
            </p>
          ) : (
            <ul className="space-y-0.5 text-[11.5px]">
              {d.findings.map((f, i) => (
                <li key={`${f.at}-${i}`} className="flex gap-2 text-slate-300" data-testid="intel-agent-finding">
                  <span className={`shrink-0 text-slate-500 ${INTEL.mono}`}>{fmtTimeIst(f.at)}</span>
                  <span className={f.state === 'done' ? '' : 'text-slate-400'}>{f.detail}</span>
                </li>
              ))}
            </ul>
          )}
        </dd>
      </div>
    </>
  );
}
