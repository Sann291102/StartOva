'use client';

import { useEffect, useMemo, useState } from 'react';
import type { PipelineRun, PipelineView, WorkstationAgent, WorkstationCore } from '@/lib/intelligence/api';
import {
  PASS_AGENTS,
  PIPELINE,
  agentCode,
  coreCounts,
  feedFreshness,
  fmtDuration,
  replaySteps,
  replayViews,
  stageViews,
  type StageView,
  type StructureFunnel,
} from '@/lib/intelligence/model';
import { Badge, INTEL, Unavailable, fmtTimeIst } from './ui';

type Mode = 'live' | 'last' | 'replay';
type StageKey = (typeof PIPELINE)[number]['key'];

/** How long each replay step stays on screen. The replay is labelled as compressed. */
const REPLAY_STEP_MS = 1400;

/**
 * The Intelligence core: the eight stages of one Intelligence pass, the agents
 * beside each, and the funnel of that pass.
 *
 * Everything drawn here comes from a recorded pass (GET /workstation/pipeline)
 * or from an agent's own telemetry (GET /workstation/agents):
 *  - While a pass runs, the stage it is in is active, its counts move with each
 *    poll, and a pulse travels to the agents working that stage.
 *  - Between passes the last pass is shown as it finished. Nothing animates.
 *  - "Replay last pass" steps through the stages of the last good pass in the
 *    order they ran, with that pass's own counts. It is labelled REPLAY, says the
 *    time is compressed, and never changes an agent's state.
 * From stage 04 the agents right of the spine are Sentinel research agents. They
 * are not part of the pass and light only when their own telemetry says they are running.
 */
export function IntelligenceCore({
  agents,
  core,
  agentsFailed,
  coreFailed,
  pipeline,
  pipelineFailed,
  feedStatus,
  feedTickAt,
  onOpenAgent,
  structure,
}: {
  agents: WorkstationAgent[] | undefined;
  core: WorkstationCore | undefined;
  agentsFailed: boolean;
  coreFailed: boolean;
  pipeline: PipelineView | undefined;
  pipelineFailed: boolean;
  /** The live-feed bridge's status, from the shared feed connection. */
  feedStatus: string;
  /** The newest tick time the bridge reported for the headline indices. */
  feedTickAt: string | null;
  onOpenAgent: (name: string) => void;
  /** Structure states over the board rows; null when no row has a structure read. */
  structure?: StructureFunnel | null;
}) {
  const [clock, setClock] = useState(() => Date.now());
  const [replay, setReplay] = useState<{ run: PipelineRun; step: number } | null>(null);

  // A one-second clock for feed freshness only. It draws nothing else.
  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const steps = useMemo(() => (replay ? replaySteps(replay.run.stages) : []), [replay]);
  useEffect(() => {
    if (!replay) return;
    // After the last step the finished pass stays on screen briefly, then the replay ends by itself.
    const t =
      replay.step > steps.length
        ? setTimeout(() => setReplay(null), 2500)
        : setTimeout(() => setReplay((r) => (r ? { ...r, step: r.step + 1 } : r)), REPLAY_STEP_MS);
    return () => clearTimeout(t);
  }, [replay, steps.length]);

  const counts = agents ? coreCounts(agents) : null;
  const byName = useMemo(() => new Map((agents ?? []).map((a) => [a.name, a])), [agents]);

  const ok = pipeline?.status === 'ok' ? pipeline : null;
  const latest = ok?.latest ?? null;
  const lastOk = ok?.lastOk ?? null;
  const liveRun = latest?.status === 'running' ? latest : null;

  const mode: Mode = replay ? 'replay' : liveRun ? 'live' : 'last';
  const run: PipelineRun | null = replay ? replay.run : (liveRun ?? latest);
  const views: Record<StageKey, StageView> | null = replay
    ? replayViews(steps, replay.step)
    : run
      ? stageViews(run.stages, mode === 'live')
      : null;
  const byStage = new Map((run?.stages ?? []).map((s) => [s.key, s]));
  const activeStage = PIPELINE.find((s) => views?.[s.key] === 'active') ?? null;

  const status: { label: string; tone: 'bull' | 'amber' | 'bear' | 'muted' | 'cyan' } = pipelineFailed || pipeline?.status === 'unavailable'
    ? { label: 'unavailable', tone: 'bear' }
    : liveRun
      ? { label: 'pass running', tone: 'cyan' }
      : latest && latest.status !== 'ok'
        ? { label: latest.status === 'credential' ? 'feed credential fault' : latest.status === 'abandoned' ? 'last pass abandoned' : 'last pass failed', tone: 'amber' }
        : latest
          ? { label: 'operational', tone: 'bull' }
          : pipeline
            ? { label: 'no pass yet', tone: 'muted' }
            : { label: 'loading', tone: 'muted' };

  return (
    <section
      data-testid="intel-core"
      data-mode={mode}
      className="relative overflow-hidden rounded-2xl border border-[#9A86FF]/25 bg-[radial-gradient(ellipse_at_50%_35%,rgba(154,134,255,0.12),transparent_60%),#0A1022] p-4"
    >
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className={`text-[13px] uppercase tracking-[0.1em] ${INTEL.heading}`}>Intelligence core</h2>
          <Badge tone={status.tone} testId="intel-core-status">
            {liveRun && <span className="h-1.5 w-1.5 rounded-full bg-[#39DCEB] motion-safe:animate-pulse" aria-hidden />}
            {status.label}
          </Badge>
        </div>
        {replay ? (
          <button
            type="button"
            onClick={() => setReplay(null)}
            className="rounded-full border border-[#9A86FF]/50 bg-[#9A86FF]/15 px-2.5 py-0.5 text-[11px] text-[#C9BEFF]"
            data-testid="intel-core-replay-stop"
          >
            Stop replay
          </button>
        ) : (
          <button
            type="button"
            disabled={!lastOk || !!liveRun}
            onClick={() => lastOk && setReplay({ run: lastOk, step: 0 })}
            title={liveRun ? 'A pass is running now: watch it live' : lastOk ? `Replay the pass of ${fmtTimeIst(lastOk.startedAt)} IST` : 'No finished pass to replay yet'}
            className="rounded-full border border-white/10 px-2.5 py-0.5 text-[11px] text-slate-300 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
            data-testid="intel-core-replay"
          >
            ▶ Replay last pass
          </button>
        )}
      </header>

      {(pipelineFailed || pipeline?.status === 'unavailable') && <Unavailable what="The Intelligence pass record" />}
      {agentsFailed && <Unavailable what="Agent state" />}

      {replay && (
        <div
          role="status"
          data-testid="intel-core-replay-banner"
          className="mb-3 rounded-lg border border-[#9A86FF]/40 bg-[#9A86FF]/10 px-3 py-1.5 text-[11px] text-[#C9BEFF]"
        >
          REPLAY of the recorded pass at {fmtTimeIst(replay.run.startedAt)} IST, with its own counts. Time is compressed. This is not live.
        </div>
      )}

      <div className="grid grid-cols-3 gap-1.5">
        <Stat
          label="Last good pass"
          value={lastOk?.finishedAt ? fmtTimeIst(lastOk.finishedAt) : '—'}
          sub={lastOk ? `took ${fmtDuration(lastOk.finishedAt ? Date.parse(lastOk.finishedAt) - Date.parse(lastOk.startedAt) : null)}` : 'none yet'}
          testId="intel-core-last-ok"
        />
        <Stat
          label="Feed freshness"
          value={feedFreshness(feedStatus, feedTickAt, clock)}
          sub={feedStatus === 'live' ? 'since the newest index tick' : feedStatus}
          tone={feedStatus === 'unreachable' ? 'bear' : undefined}
          testId="intel-core-feed"
        />
        <Stat
          label="Stage"
          value={activeStage ? activeStage.label : mode === 'last' && latest ? 'idle' : '—'}
          sub={
            mode === 'replay'
              ? 'replay'
              : liveRun
                ? `pass started ${fmtTimeIst(liveRun.startedAt)}`
                : latest
                  ? 'next pass at the next 5-minute close'
                  : 'waiting for the first pass'
          }
          tone={activeStage ? 'cyan' : undefined}
          testId="intel-core-stage"
        />
      </div>

      <ol className="relative mt-4" aria-label="Stages of one Intelligence pass" data-testid="intel-core-spine">
        {PIPELINE.map((stage, i) => {
          const view: StageView = views?.[stage.key] ?? 'idle';
          const recorded = byStage.get(stage.key);
          const showCount = !!recorded && (view === 'done' || (view === 'active' && mode === 'live') || (mode === 'last' && !!recorded.finishedAt));
          const next = PIPELINE[i + 1];
          // A pass agent lights while its stage is active in a live pass or a replay; a
          // Sentinel research agent only when its own telemetry says it is running.
          const litOf = (name: string) => (PASS_AGENTS.has(name) ? view === 'active' && mode !== 'last' : byName.get(name)?.state === 'running');
          const neverSeen = (names: string[]) => names.every((n) => !PASS_AGENTS.has(n) && !byName.get(n)?.lastSeen);
          const nextView: StageView = next ? (views?.[next.key] ?? 'idle') : 'idle';
          return (
            <li key={stage.key} className="relative">
              <div className="grid grid-cols-[minmax(0,1fr)_188px_minmax(0,1fr)] items-center">
                <div className="flex items-center justify-end">
                  {stage.left.map((name) => (
                    <AgentNode key={name} name={name} agent={byName.get(name)} onOpen={onOpenAgent} lit={litOf(name)} replay={mode === 'replay' && litOf(name)} />
                  ))}
                  <Connector active={stage.left.some(litOf)} done={view === 'done'} dashed={neverSeen(stage.left)} dir="ltr" />
                </div>
                <div
                  data-testid={`intel-stage-${stage.n}`}
                  data-view={view}
                  className={`relative z-10 flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition-colors duration-300 ${
                    view === 'active'
                      ? 'border-[#39DCEB]/70 bg-[#0B2230] shadow-[0_0_0_3px_rgba(57,220,235,0.12)]'
                      : view === 'done'
                        ? 'border-[#39DCEB]/25 bg-[#060A14]/80'
                        : 'border-white/10 bg-[#060A14]/80'
                  }`}
                >
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-300">
                    <span className={`mr-1.5 ${view === 'active' ? 'text-[#9EF2F9]' : 'text-slate-500'}`}>{stage.n}</span>
                    {stage.label}
                  </span>
                  <span
                    className={`text-[11px] ${INTEL.mono} ${showCount ? 'text-[#9EF2F9]' : 'text-slate-500'}`}
                    title={pipeline?.status === 'ok' ? pipeline.stages.find((s) => s.key === stage.key)?.counts : undefined}
                    data-testid={`intel-stage-${stage.n}-count`}
                  >
                    {showCount && recorded ? `${recorded.count}${recorded.of !== null ? `/${recorded.of}` : ''}` : view === 'active' ? '…' : '—'}
                  </span>
                </div>
                <div className="flex items-center">
                  <Connector
                    active={stage.right.some(litOf)}
                    done={view === 'done' && stage.right.every((n) => PASS_AGENTS.has(n))}
                    dashed={neverSeen(stage.right)}
                    dir="rtl"
                  />
                  {stage.right.map((name) => (
                    <AgentNode key={name} name={name} agent={byName.get(name)} onOpen={onOpenAgent} lit={litOf(name)} replay={mode === 'replay' && PASS_AGENTS.has(name) && litOf(name)} />
                  ))}
                </div>
              </div>
              {next && (
                <div className="flex justify-center" aria-hidden>
                  <span
                    className={`block h-2.5 w-[2px] ${
                      view === 'done' && nextView === 'active' ? 'tw-core-flow' : view === 'done' && nextView === 'done' ? 'bg-[#39DCEB]/50' : 'bg-white/10'
                    }`}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <p className="mt-3 text-[11px] leading-snug text-slate-500" data-testid="intel-core-caption">
        {mode === 'live'
          ? 'Live: a pass is running now. The highlighted stage and its counts come from the pass record and update every few seconds.'
          : mode === 'replay'
            ? 'Replay of a recorded pass: the stages in the order they ran, with the counts they recorded.'
            : 'The last pass, as it finished. A pass runs on every closed 5-minute candle while the market is open.'}{' '}
        Stages 01–03 have a pass agent on both sides. From stage 04 the agents on the right (OPT, HIS, NWS, EMO, CMP, ORC, LRN) are Sentinel
        research agents: they are not part of the pass, light only when their own run is reported, and a dashed line means none in the last 24
        hours.
      </p>

      <RunStrip history={ok?.history ?? []} />

      {run && <PassFunnel run={run} />}
      {run?.outcome && <OutcomeCards outcome={run.outcome} />}

      <div className="mt-3 grid grid-cols-3 gap-1.5">
        <Stat label="Agents on roster" value={counts ? `${counts.built}` : '—'} testId="intel-core-built" />
        <Stat label="Agent runs today" value={coreFailed ? 'unavailable' : core ? `${core.runsToday}` : '—'} testId="intel-core-runs" />
        <Stat label="Agent errors" value={counts ? `${counts.errors}` : '—'} tone={counts && counts.errors > 0 ? 'bear' : undefined} />
      </div>

      {structure ? (
        <StructureBars f={structure} />
      ) : (
        <p className="mt-3 text-[11px] leading-snug text-slate-500" data-testid="intel-structure-funnel-empty">
          Structure states appear here once the scan has read the board rows. None is read right now, so nothing is shown.
        </p>
      )}
    </section>
  );
}

/** The connector between a stage and its agents. The pulse runs only while the stage or agent is really active. */
function Connector({ active, done, dashed, dir }: { active: boolean; done: boolean; dashed: boolean; dir: 'ltr' | 'rtl' }) {
  return (
    <span className="relative mx-1 block h-3 w-6 sm:w-10" aria-hidden>
      <span
        className={`absolute inset-x-0 top-1/2 block -translate-y-1/2 border-t ${
          dashed ? 'border-dashed border-white/15' : active ? 'border-[#39DCEB]/70' : done ? 'border-[#39DCEB]/30' : 'border-white/15'
        }`}
      />
      {active && <span className={`tw-core-pulse ${dir === 'rtl' ? 'tw-rtl' : ''}`} />}
    </span>
  );
}

function AgentNode({
  agent,
  name,
  onOpen,
  lit,
  replay,
}: {
  agent: WorkstationAgent | undefined;
  name: string;
  onOpen: (n: string) => void;
  /** True only while the agent is working in a live pass, its own telemetry says running, or in a labelled replay. */
  lit: boolean;
  replay: boolean;
}) {
  const state = agent?.state ?? 'idle';
  const seen = !!agent?.lastSeen;
  const ring = replay
    ? 'border-[#9A86FF] text-[#E2DBFF] shadow-[0_0_0_3px_rgba(154,134,255,0.22)]'
    : lit
      ? 'border-[#39DCEB] text-[#9EF2F9] shadow-[0_0_0_3px_rgba(57,220,235,0.2)]'
      : state === 'error'
        ? 'border-[#FF5470] text-[#FF9AAB]'
        : seen
          ? 'border-[#9A86FF]/50 text-[#C9BEFF]'
          : 'border-dashed border-white/20 text-slate-500';
  const detail = agent
    ? `${agent.label} · ${state}${agent.lastSeen ? ` · last seen ${fmtTimeIst(agent.lastSeen)} IST` : ' · not seen in 24 h'}${agent.detail ? ` · ${agent.detail}` : ''}`
    : `${name} · not on the roster`;
  return (
    <button
      type="button"
      onClick={() => onOpen(name)}
      title={replay ? `${detail} (replay)` : detail}
      data-testid={`intel-node-${name}`}
      data-state={state}
      data-lit={lit ? 'true' : 'false'}
      className={`mx-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full border bg-[#0A1022] text-[9px] font-bold transition-shadow duration-300 ${ring}`}
    >
      {agentCode(name)}
    </button>
  );
}

function RunStrip({ history }: { history: PipelineView['history'] }) {
  if (history.length === 0) return null;
  const shown = history.slice(0, 16).reverse();
  return (
    <div className="mt-3" data-testid="intel-core-history">
      <div className={INTEL.label}>Recent passes</div>
      <div className="mt-1 flex flex-wrap gap-1">
        {shown.map((h) => (
          <span
            key={h.runId}
            title={`${fmtTimeIst(h.startedAt)} IST · ${h.status} · read ${h.read}${h.setups !== null ? ` · ${h.setups} open setups` : ''}`}
            className={`block h-2.5 w-4 rounded-sm ${
              h.status === 'ok' ? 'bg-[#2FD68B]/60' : h.status === 'running' ? 'bg-[#39DCEB] motion-safe:animate-pulse' : h.status === 'abandoned' ? 'bg-slate-600' : 'bg-amber-400/70'
            }`}
          />
        ))}
      </div>
    </div>
  );
}

/** The funnel of one pass, every bar a count the pass recorded. */
function PassFunnel({ run }: { run: PipelineRun }) {
  const count = (key: string) => run.stages.find((s) => s.key === key)?.count ?? null;
  const top = Math.max(1, count('market_scan') ?? 1);
  const bars: Array<{ id: string; label: string; n: number | null; tone: string }> = [
    { id: 'scan', label: 'in the pass (F&O stocks and indices)', n: count('market_scan'), tone: 'bg-[#9A86FF]/70' },
    { id: 'read', label: 'read from closed candles', n: count('market_structure'), tone: 'bg-[#9A86FF]/50' },
    { id: 'zone', label: 'with an unbroken zone or open gap', n: count('zone_detect'), tone: 'bg-[#39DCEB]/50' },
    { id: 'mtf', label: '15-minute and 1-hour trend agree', n: count('timeframes'), tone: 'bg-[#39DCEB]/40' },
    { id: 'setup', label: 'open evidence records', n: count('setup'), tone: 'bg-[#2FD68B]/40' },
    { id: 'risk', label: 'passing every gating check', n: count('risk'), tone: 'bg-[#2FD68B]/55' },
    { id: 'decision', label: 'retesting now, every gating check passed', n: count('decision'), tone: 'bg-[#2FD68B]/75' },
  ];
  return (
    <div className="mt-3 space-y-1" data-testid="intel-funnel">
      <div className={INTEL.label}>
        Funnel · pass at {fmtTimeIst(run.startedAt)} IST{run.status === 'running' ? ' · running' : ''}
      </div>
      {bars.map((b) => (
        <div key={b.id} className="flex items-center gap-2 text-[11px]" data-testid={`intel-funnel-${b.id}`}>
          <span className={`h-4 rounded transition-[width] duration-500 ${b.tone}`} style={{ width: `${Math.max(3, ((b.n ?? 0) / top) * 55)}%` }} />
          <span className={`text-slate-200 ${INTEL.mono}`}>{b.n ?? '—'}</span>
          <span className="truncate text-slate-500" title={b.label}>
            {b.label}
          </span>
        </div>
      ))}
    </div>
  );
}

/** What the pass left open. Evidence states, not trade calls (ADR-002). */
function OutcomeCards({ outcome }: { outcome: NonNullable<PipelineRun['outcome']> }) {
  const cards: Array<{ id: string; label: string; n: number; tone: string }> = [
    { id: 'retesting', label: 'Retesting, every gating check passed', n: outcome.ready, tone: 'border-[#2FD68B]/30 text-[#7CF0B8]' },
    { id: 'waiting', label: 'Waiting for a retest', n: outcome.waiting, tone: 'border-amber-400/30 text-amber-200' },
    { id: 'invalidated', label: 'Invalidated today', n: outcome.invalidatedToday, tone: 'border-orange-400/30 text-orange-200' },
  ];
  return (
    <div className="mt-3">
      <div className="grid grid-cols-3 gap-1.5">
        {cards.map((c) => (
          <div key={c.id} className={`rounded-lg border bg-[#060A14]/60 p-2 ${c.tone}`} data-testid={`intel-outcome-${c.id}`}>
            <div className={`text-[18px] font-semibold ${INTEL.mono}`}>{c.n}</div>
            <div className="text-[10px] leading-tight text-slate-400">{c.label}</div>
          </div>
        ))}
      </div>
      <p className="pt-1 text-[11px] leading-snug text-slate-500">Evidence records, not a list of trades. StartOva does not tell you what to buy or sell.</p>
    </div>
  );
}

/** Zone states over the board rows, each row counted once on its own side. */
function StructureBars({ f }: { f: StructureFunnel }) {
  const top = Math.max(1, f.rows);
  const bars: Array<{ label: string; n: number; tone: string; id: string }> = [
    { id: 'read', label: `rows scanned (of ${f.rows})`, n: f.read, tone: 'bg-[#9A86FF]/70' },
    { id: 'active', label: 'unbroken zone', n: f.activeZone, tone: 'bg-[#39DCEB]/60' },
    { id: 'retesting', label: 'retest in progress', n: f.retesting, tone: 'bg-[#2FD68B]/60' },
    { id: 'broken', label: 'zone broken today', n: f.broken, tone: 'bg-[#FFB27A]/60' },
  ];
  return (
    <div className="mt-3 space-y-1" data-testid="intel-structure-funnel">
      <div className={INTEL.label}>Structure on the boards · latest closed-candle scan</div>
      {bars.map((b) => (
        <div key={b.id} className="flex items-center gap-2 text-[11px]" data-testid={`intel-structure-funnel-${b.id}`}>
          <span className={`h-4 rounded ${b.tone}`} style={{ width: `${Math.max(4, (b.n / top) * 45)}%` }} />
          <span className={`text-slate-200 ${INTEL.mono}`}>{b.n}</span>
          <span className="truncate text-slate-500" title={b.label}>
            {b.label}
          </span>
        </div>
      ))}
    </div>
  );
}

function Stat({ label, value, sub, tone, testId }: { label: string; value: string; sub?: string; tone?: 'bear' | 'cyan'; testId?: string }) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-[#060A14]/60 p-2" data-testid={testId}>
      <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-500">{label}</div>
      <div className={`mt-0.5 truncate text-[13px] ${INTEL.mono} ${tone === 'bear' ? 'text-[#FF9AAB]' : tone === 'cyan' ? 'text-[#9EF2F9]' : 'text-slate-200'}`}>{value}</div>
      {sub && <div className="truncate text-[10px] text-slate-500">{sub}</div>}
    </div>
  );
}
