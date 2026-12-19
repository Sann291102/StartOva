'use client';

import type { WorkstationAgent, WorkstationCore } from '@/lib/intelligence/api';
import { PIPELINE, PROPOSED_AGENTS, agentCode, coreCounts } from '@/lib/intelligence/model';
import { Badge, INTEL, NotBuiltYet, Unavailable, fmtTimeIst } from './ui';

/**
 * The centre of the triptych: core stats, the eight-stage pipeline with its
 * agents, and the funnel.
 *
 * A node shows the running ring only while that agent reports running in the
 * server's telemetry (polled every 10 s). Nothing animates on a timer. The
 * travelling pulses of the design need a live SSE frame naming both ends and
 * arrive with the stream in a later milestone.
 */
export function SentinelCore({
  agents,
  core,
  agentsFailed,
  coreFailed,
  onOpenAgent,
}: {
  agents: WorkstationAgent[] | undefined;
  core: WorkstationCore | undefined;
  agentsFailed: boolean;
  coreFailed: boolean;
  onOpenAgent: (name: string) => void;
}) {
  const counts = agents ? coreCounts(agents) : null;
  const byName = new Map((agents ?? []).map((a) => [a.name, a]));
  const status = agentsFailed ? 'unavailable' : counts && counts.errors > 0 ? 'degraded' : counts ? 'operational' : 'loading';

  return (
    <section
      data-testid="intel-sentinel-core"
      className="relative overflow-hidden rounded-2xl border border-[#9A86FF]/25 bg-[radial-gradient(ellipse_at_50%_35%,rgba(154,134,255,0.12),transparent_60%),#0A1022] p-4"
    >
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className={`text-[13px] uppercase tracking-[0.1em] ${INTEL.heading}`}>Sentinel core</h2>
          <Badge tone={status === 'operational' ? 'bull' : status === 'degraded' ? 'amber' : status === 'unavailable' ? 'bear' : 'muted'} testId="intel-core-status">
            {status}
          </Badge>
        </div>
      </header>

      {agentsFailed && <Unavailable what="Agent state" />}

      <div className="grid grid-cols-3 gap-1.5">
        <Stat label="Agents on roster" value={counts ? `${counts.built}` : '—'} testId="intel-core-built" />
        <Stat label="Processing" value={counts ? `${counts.running} agents` : '—'} testId="intel-core-running" />
        <Stat label="Proposed" value={`${PROPOSED_AGENTS.length} not built`} />
        <Stat label="Runs today" value={coreFailed ? 'unavailable' : core ? `${core.runsToday}` : '—'} testId="intel-core-runs" />
        <Stat label="Failed runs" value={coreFailed ? 'unavailable' : core ? `${core.failedToday}` : '—'} tone={core && core.failedToday > 0 ? 'bear' : undefined} />
        <Stat label="Agent errors" value={counts ? `${counts.errors}` : '—'} tone={counts && counts.errors > 0 ? 'bear' : undefined} />
        <Stat label="Last run" value={core?.lastRunAt ? fmtTimeIst(core.lastRunAt) : '—'} />
        <Stat label="Last good run" value={core?.lastOkAt ? fmtTimeIst(core.lastOkAt) : '—'} />
        <Stat label="Seen in 24 h" value={counts ? `${counts.seen24h} / ${counts.built}` : '—'} />
      </div>

      <ol className="mt-4 space-y-1.5" aria-label="Pipeline stages">
        {PIPELINE.map((stage) => (
          <li key={stage.n} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <div className="flex justify-end gap-1">
              {stage.agents.slice(0, 2).map((name) => (
                <AgentNode key={name} agent={byName.get(name)} name={name} onOpen={onOpenAgent} />
              ))}
            </div>
            <div className="flex min-w-[168px] items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#060A14]/80 px-2.5 py-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-300">
                <span className="mr-1.5 text-slate-500">{stage.n}</span>
                {stage.label}
              </span>
              <span className={`text-[11px] text-slate-500 ${INTEL.mono}`} title="Stage counts arrive with the ranking engine (milestone 2)">
                —
              </span>
            </div>
            <div className="flex gap-1">
              {stage.agents.slice(2).map((name) => (
                <AgentNode key={name} agent={byName.get(name)} name={name} onOpen={onOpenAgent} />
              ))}
              {stage.proposed.map((code) => (
                <span
                  key={code}
                  title={`${code}: proposed, not in the repository`}
                  className="grid h-8 w-8 place-items-center rounded-full border border-dashed border-white/15 text-[9px] font-bold text-slate-600"
                >
                  {code}
                </span>
              ))}
            </div>
          </li>
        ))}
      </ol>

      <p className="mt-3 text-[11px] leading-snug text-slate-500">
        A node lights only while its agent reports running. Stage counts and the funnel need the ranking engine.
      </p>

      <div className="mt-3">
        <NotBuiltYet
          what="Today's funnel: names scanned, contenders, picks, live zones; qualified, waiting and rejected counts."
          needs="the universe ranking snapshot and persisted decision records."
          milestone="Milestones 2 and 4"
        />
      </div>
    </section>
  );
}

function Stat({ label, value, tone, testId }: { label: string; value: string; tone?: 'bear'; testId?: string }) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-[#060A14]/60 p-2" data-testid={testId}>
      <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-500">{label}</div>
      <div className={`mt-0.5 truncate text-[12px] ${INTEL.mono} ${tone === 'bear' ? 'text-[#FF9AAB]' : 'text-slate-200'}`}>{value}</div>
    </div>
  );
}

function AgentNode({ agent, name, onOpen }: { agent: WorkstationAgent | undefined; name: string; onOpen: (n: string) => void }) {
  const state = agent?.state ?? 'idle';
  const ring =
    state === 'running'
      ? 'border-[#39DCEB] text-[#9EF2F9] shadow-[0_0_0_3px_rgba(57,220,235,0.18)] motion-safe:animate-pulse'
      : state === 'error'
        ? 'border-[#FF5470] text-[#FF9AAB]'
        : 'border-[#9A86FF]/50 text-[#C9BEFF]';
  return (
    <button
      type="button"
      onClick={() => onOpen(name)}
      title={`${agent?.label ?? name} · ${state}`}
      data-testid={`intel-node-${name}`}
      data-state={state}
      className={`grid h-8 w-8 place-items-center rounded-full border bg-[#0A1022] text-[9px] font-bold ${ring}`}
    >
      {agentCode(name)}
    </button>
  );
}
