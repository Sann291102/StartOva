'use client';

import { useState } from 'react';
import { useWorkstationActivity } from '@/lib/intelligence/api';
import { RAIL_MARKETS, agentCode, triggerLabel } from '@/lib/intelligence/model';
import { Badge, INTEL, Panel, Unavailable, fmtTimeIst } from './ui';

type SystemFilter = 'all' | 'intelligence' | 'sentinel' | 'autonomous';

/**
 * Live AI activity: real agent runs from `GET /workstation/activity`, newest
 * first. Market-wide runs plus the signed-in user's own; nobody else's.
 *
 * The design's finding-shaped events ("Liquidity sweep detected HDFCBANK")
 * need the structure engine and decision records. Until they exist this list
 * shows runs as they are: what started them, which agents reported, and how
 * they ended. Filters: system, market (the run's instrument) and agent (one
 * that took part in the run); the market and agent filters cover 24 h.
 */
export function ActivityStream({ agents }: { agents: Array<{ name: string; label: string }> }) {
  const [system, setSystem] = useState<SystemFilter>('all');
  const [symbol, setSymbol] = useState('');
  const [agent, setAgent] = useState('');
  const q = useWorkstationActivity({ system, agent: agent || undefined, symbol: symbol || undefined });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = !!(agent || symbol);
  const selectCls =
    'rounded-lg border border-white/10 bg-[#060A14] px-2 py-1 text-[11px] text-slate-300 focus:border-[#9A86FF]/50 focus:outline-none';

  return (
    <Panel
      testId="intel-activity"
      title={
        <span>
          Live AI activity <span className="ml-1 font-normal normal-case tracking-normal text-slate-500">{q.data ? `${items.length} runs loaded` : ''}</span>
        </span>
      }
      aside={
        <div className="flex gap-1" role="group" aria-label="Filter by system">
          {(['all', 'intelligence', 'sentinel', 'autonomous'] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={system === s}
              onClick={() => setSystem(s)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] capitalize ${
                system === s ? 'border-[#9A86FF]/60 bg-[#9A86FF]/15 text-[#C9BEFF]' : 'border-white/10 text-slate-400 hover:text-slate-200'
              }`}
            >
              {s === 'all' ? 'All' : s === 'intelligence' ? 'Intelligence' : s === 'sentinel' ? 'Research agents' : 'Autonomous (paper)'}
            </button>
          ))}
        </div>
      }
    >
      <div className="mb-2 flex flex-wrap gap-2">
        <select aria-label="Filter by market" data-testid="intel-activity-market" value={symbol} onChange={(e) => setSymbol(e.target.value)} className={selectCls}>
          <option value="">All markets</option>
          {RAIL_MARKETS.filter((m) => !m.disabledReason).map((m) => (
            <option key={m.symbol} value={m.symbol}>
              {m.label}
            </option>
          ))}
        </select>
        <select aria-label="Filter by agent" data-testid="intel-activity-agent" value={agent} onChange={(e) => setAgent(e.target.value)} className={selectCls}>
          <option value="">All agents</option>
          {agents.map((a) => (
            <option key={a.name} value={a.name}>
              {a.label}
            </option>
          ))}
        </select>
      </div>
      {q.isError && <Unavailable what="Agent activity" />}
      {q.isLoading && (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-lg bg-white/[0.04]" />
          ))}
        </div>
      )}
      {!q.isLoading && !q.isError && items.length === 0 && filtered && (
        <p data-testid="intel-activity-empty-filtered" className="rounded-lg border border-white/[0.06] p-4 text-[12px] text-slate-400">
          No runs match these filters in the last 24 hours.
        </p>
      )}
      {!q.isLoading && !q.isError && items.length === 0 && !filtered && (
        <p data-testid="intel-activity-empty" className="rounded-lg border border-white/[0.06] p-4 text-[12px] text-slate-400">
          No agent runs recorded yet. Runs appear here as soon as the research agents or the paper agents report one; nothing is shown in their place.
        </p>
      )}
      <ul className="max-h-[440px] space-y-1.5 overflow-y-auto pr-1">
        {items.map((r) => (
          <RunRow key={r.runId} run={r} />
        ))}
      </ul>
      {q.hasNextPage && (
        <button
          type="button"
          onClick={() => q.fetchNextPage()}
          disabled={q.isFetchingNextPage}
          className="mt-2 w-full rounded-lg border border-white/10 py-1.5 text-[12px] text-slate-300 hover:border-white/20"
        >
          {q.isFetchingNextPage ? 'Loading…' : 'Load older runs'}
        </button>
      )}
    </Panel>
  );
}

function RunRow({ run }: { run: import('@/lib/intelligence/api').WorkstationRun }) {
  const [open, setOpen] = useState(false);
  const dot = run.failed ? 'bg-[#FF5470]' : run.status === 'running' ? 'bg-[#39DCEB]' : 'bg-[#2FD68B]';
  return (
    <li data-testid="intel-run-row" className="rounded-lg border border-white/[0.05] bg-white/[0.015]">
      <button type="button" onClick={() => setOpen((o) => !o)} className="grid w-full grid-cols-[64px_1fr_auto] items-start gap-2 p-2 text-left" aria-expanded={open}>
        <span className={`pt-0.5 text-[11px] text-slate-500 ${INTEL.mono}`}>{fmtTimeIst(run.startedAt)}</span>
        <span>
          <span className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-slate-200">
            <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
            {triggerLabel(run.trigger)}
            {run.symbol && <span className={`text-[10px] text-slate-400 ${INTEL.mono}`}>{run.symbol}</span>}
            {run.own && <Badge tone="violet">Yours</Badge>}
          </span>
          <span className="mt-0.5 block text-[11px] text-slate-500">
            {run.system === 'autonomous' ? 'Autonomous (paper)' : run.system === 'intelligence' ? 'Intelligence pass' : 'Research agents'} · {run.agentsRan.length} agents reported ·{' '}
            {run.failed ? <span className="text-[#FF9AAB]">failed</span> : run.status === 'running' ? <span className="text-[#9EF2F9]">running</span> : <span className="text-[#7CF0B8]">completed</span>}
            {run.durationMs !== null ? ` · ${(run.durationMs / 1000).toFixed(1)} s` : ''}
          </span>
        </span>
        <span className="text-[11px] text-slate-500">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className={`border-t border-white/[0.05] px-2 py-2 text-[11px] text-slate-400 ${INTEL.mono}`}>
          <div>› Run {run.runId.slice(0, 8)} · {run.surfaced ? 'produced user-facing copy' : 'stayed silent (normal outcome)'}</div>
          <div className="mt-1 flex flex-wrap gap-1">
            {run.agentsRan.length === 0 ? (
              <span>› No agent transitions recorded for this run</span>
            ) : (
              run.agentsRan.map((a) => (
                <span key={a} title={a} className="rounded border border-white/10 px-1 text-[10px] text-slate-300">
                  {agentCode(a)}
                </span>
              ))
            )}
          </div>
        </div>
      )}
    </li>
  );
}
