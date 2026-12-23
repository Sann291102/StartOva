'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  admin,
  subscribeToAgentStream,
  type AiCallRow,
  type AiModelRow,
  type ConnectionViewRow,
  type CorrelationTraceResponse,
  type ObservabilityAgentRow,
  type ObservabilityEventRow,
  type RegistryComponentRow,
  verdictOutcome,
  type TraderCeoDecisionRow,
} from '@/lib/api';
import { OrchestratorNetwork } from '@/components/orchestrator/OrchestratorNetwork';
import {
  ActivityFeed, BarChart, Donut, Empty, MetricCard, Panel, Pill, SectionTitle, Sparkline,
  StatusIndicator, SystemHealthList, Table, Td, Th, WindowPicker, fmtMs, fmtNum, fmtTime, fmtUsd, usePolling,
} from '@/components/ui';

const MODEL_COLORS = ['#2dd4bf', '#8b9dff', '#38bdf8', '#f0a53c', '#34d399', '#64748b'];

function compStatusTone(s: string): 'good' | 'warn' | 'bad' | 'neutral' {
  if (s === 'running' || s === 'active' || s === 'operational' || s === 'processing') return 'good';
  if (s === 'waiting' || s === 'stale' || s === 'degraded' || s === 'disabled') return 'warn';
  if (s === 'failing' || s === 'failed') return 'bad';
  return 'neutral';
}

function edgeStatusTone(s: string): 'good' | 'warn' | 'bad' | 'neutral' {
  if (s === 'healthy' || s === 'active') return 'good';
  if (s === 'stale' || s === 'degraded' || s === 'idle') return 'warn';
  if (s === 'failing') return 'bad';
  return 'neutral';
}

function phaseTone(phase: ObservabilityAgentRow['operationalPhase']): 'good' | 'warn' | 'bad' | 'info' | 'neutral' {
  if (phase === 'PAPER_TRADING' || phase === 'DECIDING') return 'good';
  if (phase === 'ANALYSING' || phase === 'RECEIVING_DATA') return 'info';
  if (phase === 'BLOCKED' || phase === 'HEARTBEAT_ONLY') return 'warn';
  if (phase === 'ERROR' || phase === 'STOPPED') return 'bad';
  return 'neutral';
}

function sessionTone(state?: string): 'good' | 'warn' | 'bad' | 'info' | 'neutral' {
  if (state === 'ACTIVE_MARKET' || state === 'OPENING') return 'good';
  if (state === 'PREPARING' || state === 'PRE_OPEN' || state === 'POST_MARKET') return 'info';
  if (state === 'DATA_DEGRADED') return 'warn';
  if (state === 'AUTHENTICATION_FAILED') return 'bad';
  return 'neutral';
}

const STAGE_COLS: Array<{ key: keyof ObservabilityAgentRow['stages']; short: string; label: string }> = [
  { key: 'processRunning', short: 'Proc', label: 'Process running' },
  { key: 'agentInitialized', short: 'Init', label: 'Agent initialized' },
  { key: 'heartbeatReceived', short: 'HB', label: 'Heartbeat received' },
  { key: 'marketDataReceived', short: 'Data', label: 'Market data received' },
  { key: 'analysisPerformed', short: 'Anly', label: 'Analysis performed' },
  { key: 'strategyEvaluated', short: 'Strat', label: 'Strategy evaluated' },
  { key: 'setupDetected', short: 'Setup', label: 'Setup detected' },
  { key: 'decisionGenerated', short: 'Dec', label: 'Decision generated' },
  { key: 'executionRequested', short: 'Req', label: 'Execution requested' },
  { key: 'paperOrderFilled', short: 'Fill', label: 'Paper order filled' },
];

export default function AdminAiPage() {
  const [hours, setHours] = useState(24);
  const [system, setSystem] = useState('sentinel');
  const [callFilter, setCallFilter] = useState('');
  const [compFilter, setCompFilter] = useState('');
  const [eventTypeFilter, setEventTypeFilter] = useState('');
  const [eventSymbolFilter, setEventSymbolFilter] = useState('');
  const [selectedAgentTimeline, setSelectedAgentTimeline] = useState<{
    agent: ObservabilityAgentRow;
    timeline: ObservabilityEventRow[];
  } | null>(null);
  const [traceQuery, setTraceQuery] = useState('');
  const [traceResult, setTraceResult] = useState<CorrelationTraceResponse | null>(null);
  const [traceError, setTraceError] = useState<string | null>(null);
  const [selectedCompId, setSelectedCompId] = useState<string | null>(null);
  const [selectedCompDetail, setSelectedCompDetail] = useState<RegistryComponentRow | null>(null);
  const [selectedDecisionTrace, setSelectedDecisionTrace] = useState<Record<string, unknown> | null>(null);
  const [sessionRunning, setSessionRunning] = useState(false);
  const [stamp, setStamp] = useState<number | null>(null);

  const overview = usePolling(() => admin.overview(hours), [hours], 10_000);
  const ecosystem = usePolling(() => admin.observability.agents(hours), [hours], 10_000);
  const domainEvents = usePolling(
    () =>
      admin.observability.events({
        hours,
        limit: 80,
        eventType: eventTypeFilter || undefined,
        symbol: eventSymbolFilter || undefined,
      }),
    [hours, eventTypeFilter, eventSymbolFilter],
    8_000,
  );
  const byAgent = usePolling(() => admin.aiByAgent(hours), [hours], 15_000);
  const byModel = usePolling(() => admin.aiByModel(hours), [hours], 20_000);
  const series = usePolling(() => admin.aiTimeseries(hours), [hours], 30_000);
  const pulse = usePolling(() => admin.apiPulse(30), [], 15_000);
  const health = usePolling(() => admin.health(), [], 15_000);
  const states = usePolling(() => admin.agentStates(system), [system], 10_000);
  const runs = usePolling(() => admin.runs({ hours, system, limit: 40 }), [hours, system], 10_000);
  const calls = usePolling(() => admin.aiCalls({ hours, status: callFilter || undefined, limit: 150 }), [hours, callFilter], 10_000);
  const registry = usePolling(() => admin.registry.snapshot(), [], 15_000);
  const connections = usePolling(() => admin.connections.list(), [], 15_000);
  const distribution = usePolling(() => admin.connections.distribution(), [], 15_000);
  const traderCeo = usePolling(() => admin.traderCeo.status(), [], 15_000);
  const ceoDecisions = usePolling(() => admin.traderCeo.decisions({ limit: 15 }), [], 15_000);
  const session = usePolling(() => admin.session.status(), [], 20_000);

  useEffect(() => { if (overview.data) setStamp(Date.now()); }, [overview.data]);
  useEffect(() => {
    return subscribeToAgentStream({
      onSession: () => {
        session.refresh();
        ecosystem.refresh();
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = new URLSearchParams(window.location.search).get('trace');
    if (t) void runCorrelationTrace(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function inspectAgentTimeline(agent: ObservabilityAgentRow) {
    try {
      const res = await admin.observability.timeline(agent.id, hours);
      setSelectedAgentTimeline({ agent: res.state ?? agent, timeline: res.timeline });
    } catch {
      setSelectedAgentTimeline({ agent, timeline: [] });
    }
  }

  async function runCorrelationTrace(id: string) {
    const clean = id.trim();
    if (!clean) return;
    setTraceQuery(clean);
    setTraceError(null);
    try {
      const res = await admin.observability.trace(clean);
      setTraceResult(res);
    } catch (e) {
      setTraceResult(null);
      setTraceError(e instanceof Error ? e.message : 'Correlation ID not found');
    }
  }

  async function inspectComponent(id: string) {
    setSelectedCompId(id);
    try {
      const detail = await admin.registry.component(id);
      setSelectedCompDetail(detail);
    } catch {
      const fallback = (registry.data?.components ?? []).find((c) => c.id === id) ?? null;
      setSelectedCompDetail(fallback);
    }
  }

  async function inspectCeoTrace(id: string) {
    try {
      const trace = await admin.traderCeo.trace(id);
      setSelectedDecisionTrace(trace);
    } catch {
      setSelectedDecisionTrace(null);
    }
  }

  async function triggerSessionTick() {
    setSessionRunning(true);
    try {
      await admin.session.run();
      await session.refresh();
    } finally {
      setSessionRunning(false);
    }
  }

  const o = overview.data;
  const agents = byAgent.data ?? [];
  const totalCalls = agents.reduce((s, a) => s + a.calls, 0);
  const totalFailures = agents.reduce((s, a) => s + a.failures, 0);
  const weightedLatency = totalCalls ? Math.round(agents.reduce((s, a) => s + a.avgLatencyMs * a.calls, 0) / totalCalls) : null;
  const successRate = totalCalls ? ((totalCalls - totalFailures) / totalCalls) * 100 : null;

  const roster = states.data ?? [];
  const activeAgents = roster.filter((a) => a.state !== 'idle').length;
  // "Online" used to mean "emitted any activity in the window" — so agents
  // that think-and-send all day with no result anyone uses counted the same as
  // the one producing trade plans. The headline now counts only agents whose
  // own evidence shows a DECISION or a paper trade. ANALYSING is shown beneath
  // but not counted: it is derived partly from activity transitions, so an
  // agent that only "thinks" can still read as analysing.
  const ecoRows = ecosystem.data?.agents ?? [];
  const working = ecoRows.filter((a) => a.operationalPhase === 'DECIDING' || a.operationalPhase === 'PAPER_TRADING').length;
  const analysing = ecoRows.filter((a) => a.operationalPhase === 'ANALYSING').length;
  const aliveOnly = ecoRows.filter((a) => a.operationalPhase === 'HEARTBEAT_ONLY' || a.operationalPhase === 'RECEIVING_DATA').length;
  const erroring = ecoRows.filter((a) => a.operationalPhase === 'ERROR' || a.operationalPhase === 'BLOCKED').length;

  const anyDown = health.data?.services.some((s) => s.status === 'down') ?? false;
  const streamTone = overview.error || anyDown ? 'bad' : o ? 'good' : 'idle';
  const streamLabel = overview.error ? 'Degraded' : anyDown ? 'Service down' : o ? 'Live' : 'Connecting…';

  // Model usage: real GROUP BY, top 5 + Other. Segments only from real calls.
  const modelSegments = useMemo(() => {
    const rows = (byModel.data ?? []).slice();
    const top = rows.slice(0, 5);
    const otherCalls = rows.slice(5).reduce((s, r) => s + r.calls, 0);
    const segs: Array<{ label: string; value: number; color: string; row: AiModelRow | null }> =
      top.map((r, i) => ({ label: `${r.provider}/${r.model}`, value: r.calls, color: MODEL_COLORS[i], row: r }));
    if (otherCalls > 0) segs.push({ label: 'Other', value: otherCalls, color: MODEL_COLORS[5], row: null });
    return segs;
  }, [byModel.data]);
  const modelCallTotal = modelSegments.reduce((s, x) => s + x.value, 0);

  const pulseRows = pulse.data ?? [];

  return (
    <div className="mx-auto max-w-[1700px] space-y-4 p-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold uppercase tracking-tight">AI &amp; Sentinel Command Center</h1>
          <p className="text-[12px] text-muted">Live agent activity, model spend, and every call the AI made.</p>
        </div>
        <div className="flex items-center gap-3">
          <StatusIndicator label={streamLabel} tone={streamTone} pulse={streamTone === 'good'} />
          <span className="num text-[11px] text-faint">updated {stamp ? fmtTime(stamp) : '—'}</span>
          <select value={system} onChange={(e) => setSystem(e.target.value)}
            className="rounded-md border border-white/10 bg-black/40 px-2 py-1 text-[11.5px] outline-none focus:border-accent">
            <option value="sentinel">Sentinel</option>
            {/*
              The parallel brain. Listed because it is the only system here
              whose agents actually place orders — and until its loops wrote
              AgentActivity, both of its tables were empty and this orbit had
              nothing to draw for them.
            */}
            <option value="autonomous">Autonomous Brain</option>
            <option value="startova-ai">StartOva AI</option>
          </select>
          <WindowPicker hours={hours} onChange={setHours} />
        </div>
      </header>

      {/* Indian Market Session & Dhan Data Integration Banner */}
      {(ecosystem.data?.indianSession || session.data?.indianSession) && (() => {
        const ind = ecosystem.data?.indianSession ?? session.data?.indianSession!;
        const dhan = ecosystem.data?.dhanReadiness ?? session.data?.dhanReadiness;
        const scope = ecosystem.data?.marketScope;
        const preOpen = ecosystem.data?.preOpenSnapshot ?? session.data?.preOpenSnapshot;
        return (
          <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] p-3.5 text-[11.5px] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone={sessionTone(ind.state)}>
                  {ind.state}{ind.preOpenSubPhase ? ` · ${ind.preOpenSubPhase}` : ''}
                </Pill>
                <span className="font-medium text-ink">{ind.reason}</span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-muted">
                <span>Clock: <b className="text-ink">{ind.istTime}</b></span>
                <span>Next: <b className="text-accent">{ind.nextPhase}</b> @ {ind.nextTransitionIst}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-muted">
              <span>
                Autonomous Indian Scope:{' '}
                <b className="text-ink">{(scope?.activeAutonomousInstruments ?? ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']).join(', ')}</b>
              </span>
              <span>·</span>
              <span>
                BTCUSDT / GOLD: <b className="text-faint">context-only (autonomous scanning disabled)</b>
              </span>
              {dhan && (
                <>
                  <span>·</span>
                  <span>
                    Dhan Auth:{' '}
                    <b className={dhan.authenticated ? 'text-up' : 'text-down'}>
                      {dhan.authenticated ? `OK (${dhan.remainingMinutes ?? '?'}m left)` : 'FAILED'}
                    </b>
                    {' '}· Data API:{' '}
                    <b className={dhan.dataEntitled ? 'text-up' : 'text-down'}>{dhan.dataPlan ?? 'Unknown'}</b>
                  </span>
                </>
              )}
            </div>
            {preOpen && (
              <div className="border-t border-white/[0.06] pt-2 text-[10.5px] text-muted space-y-1">
                <div>
                  <b className="text-accent">Pre-Open Observation ({preOpen.subPhase})</b> ·{' '}
                  {preOpen.indicativeOrderBook.reason}
                </div>
                <div className="flex flex-wrap gap-3">
                  {preOpen.indices.map((idx) => (
                    <span key={idx.symbol}>
                      <b>{idx.symbol}</b> prev={idx.previousClose.value ?? '—'}
                      {idx.indicativePrice.value != null ? ` ind=${idx.indicativePrice.value}` : ''}
                      <span className="text-faint"> ({idx.previousClose.source})</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Header KPIs — real values, no fabricated deltas. */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <MetricCard
          label="Agents deciding / trading"
          accent={erroring > 0 ? 'amber' : 'purple'}
          live={working > 0}
          value={ecoRows.length ? `${working}/${ecoRows.length}` : '—'}
          sub={ecoRows.length ? `${analysing} analysing · ${aliveOnly} alive only · ${erroring} blocked/error · ${activeAgents} emitting activity` : 'made a decision or a paper trade'}
          tone={erroring > 0 ? 'warn' : 'neutral'}
        />
        <MetricCard label="AI calls" accent="violet" value={o ? fmtNum(o.ai.calls) : '—'} sub={`${hours >= 24 ? hours / 24 + 'd' : hours + 'h'} window`} />
        <MetricCard label="Avg latency" accent={weightedLatency && weightedLatency > 8000 ? 'red' : 'purple'} value={weightedLatency != null ? fmtMs(weightedLatency) : '—'} tone={weightedLatency && weightedLatency > 8000 ? 'warn' : 'neutral'} />
        <MetricCard label="Model spend" accent="green" value={o ? fmtUsd(o.ai.costUsd) : '—'} sub="local rate card" />
        <MetricCard label="Success rate" accent={successRate != null && successRate < 95 ? 'amber' : 'green'} value={successRate != null ? `${successRate.toFixed(1)}%` : '—'} sub={totalCalls ? `${fmtNum(totalFailures)} failed` : undefined} tone={successRate != null && successRate < 95 ? 'warn' : 'good'} />
        <MetricCard label="Tokens" accent="slate" value={o ? fmtNum(o.ai.promptTokens + o.ai.completionTokens) : '—'} />
      </div>

      {/*
        The centrepiece: every registered agent, wired as the code wires them,
        coloured only by what was measured (roster, runs, SSE). Nodes stay
        unmeasured until their process forwards telemetry to POST /internal/telemetry/ingest.
      */}
      <OrchestratorNetwork system={system} />

      {/* Agent performance + model usage + sentinel health. */}
      <div className="grid gap-3 xl:grid-cols-3">
        <Panel title="Agent performance" subtitle="Per-agent volume, success and latency">
          {agents.length ? (
            <Table head={<><Th>Agent</Th><Th className="text-right">Calls</Th><Th className="text-right">Success</Th><Th className="text-right">Avg</Th><Th className="text-right">Fails</Th></>}>
              {agents.map((a) => {
                const succ = a.calls ? ((a.calls - a.failures) / a.calls) * 100 : 0;
                return (
                  <tr key={`${a.system}-${a.agent}`} className="hover:bg-white/[0.03]">
                    <Td className="font-medium">{a.agent}</Td>
                    <Td className="num text-right">{fmtNum(a.calls)}</Td>
                    <Td className={`num text-right ${succ < 95 ? 'text-amber' : 'text-up'}`}>{succ.toFixed(1)}%</Td>
                    <Td className="num text-right text-muted">{fmtMs(a.avgLatencyMs)}</Td>
                    <Td className="num text-right">{a.failures ? <span className="text-down">{a.failures}</span> : <span className="text-faint">0</span>}</Td>
                  </tr>
                );
              })}
            </Table>
          ) : <Empty>{byAgent.loading ? 'Loading…' : 'No AI calls in this window.'}</Empty>}
        </Panel>

        <Panel title="Model usage" subtitle="Real GROUP BY on the AI call log">
          {modelCallTotal > 0 ? (
            <div className="flex items-center gap-4 p-4">
              <Donut segments={modelSegments} centerValue={fmtNum(modelCallTotal)} centerLabel="calls" />
              <ul className="min-w-0 flex-1 space-y-1.5">
                {modelSegments.map((s) => (
                  <li key={s.label} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: s.color }} />
                      <span className="truncate">{s.label}</span>
                    </span>
                    <span className="num shrink-0 text-muted">{((s.value / modelCallTotal) * 100).toFixed(1)}% · {s.row ? fmtNum(s.row.promptTokens + s.row.completionTokens) : '—'} tok</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : <Empty>{byModel.loading ? 'Loading…' : 'No AI calls in this window.'}</Empty>}
        </Panel>

        <Panel title="Runtime Processes & Market-Data" subtitle="Real probes, bridge freshness & session lifecycle">
          <SystemHealthList services={health.data?.services ?? []} />
          <div className="border-t border-white/[0.06] px-4 py-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[9.5px] uppercase tracking-[0.13em] text-faint">Runtime processes</span>
              <button
                type="button"
                disabled={sessionRunning}
                onClick={triggerSessionTick}
                className="rounded border border-accent bg-accent-bg px-2 py-0.5 text-[10px] text-accent hover:bg-accent-bg disabled:opacity-50"
              >
                {sessionRunning ? 'Running tick…' : 'Run session tick'}
              </button>
            </div>
            <div className="space-y-1">
              {(registry.data?.processes ?? []).map((p) => {
                const label = p.name ?? p.label ?? p.id;
                const status = p.status ?? p.probeStatus ?? 'unknown';
                const detail = p.reason ?? p.probeDetail ?? '';
                return (
                  <div key={p.id} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate text-muted" title={detail}>{label}</span>
                    <span className="flex items-center gap-1.5">
                      {p.probeLatencyMs != null && <span className="num text-[10px] text-faint">{p.probeLatencyMs}ms</span>}
                      <Pill tone={status === 'up' || status === 'ok' ? 'good' : status === 'degraded' ? 'warn' : status === 'down' || status === 'error' ? 'bad' : 'neutral'}>
                        {status}
                      </Pill>
                    </span>
                  </div>
                );
              })}
            </div>
            {distribution.data?.bridge && (
              <div className="rounded border border-white/[0.06] bg-white/[0.02] p-2 text-[10.5px]">
                <div className="flex items-center justify-between font-medium">
                  <span>Dhan Market Bridge</span>
                  <span className="text-accent">{distribution.data.bridge.reported?.feedStatus ?? distribution.data.bridge.status}</span>
                </div>
                <div className="mt-0.5 text-muted">
                  Ticks/min: {distribution.data.bridge.reported?.ticksLastMinute ?? 0} · Credential:{' '}
                  {distribution.data.bridge.reported?.credential?.healthy === false ? 'faulted' : 'ok'}
                </div>
                <FeedReliability report={distribution.data.bridge.reported} />
              </div>
            )}
            {session.data && (
              <div className="text-[10.5px] text-muted">
                Session {session.data.sessionDate}: NSE <span className="text-ink">{session.data.expected?.NSE ?? '—'}</span> · MCX{' '}
                <span className="text-ink">{session.data.expected?.MCX ?? '—'}</span>
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* Trader CEO + Live Connection Edge Matrix */}
      <div className="grid gap-3 xl:grid-cols-3">
        <Panel
          title="Trader CEO · Central Verdicts"
          subtitle={traderCeo.data ? `Mode: ${traderCeo.data.mode.toUpperCase()} · ${traderCeo.data.effect}` : 'Loading Trader CEO…'}
          right={<Link href="/notebook" className="text-[11px] text-accent hover:underline">Full notebook →</Link>}
        >
          {ceoDecisions.data && ceoDecisions.data.items.length > 0 ? (
            <div className="divide-y divide-white/[0.05]">
              {ceoDecisions.data.items.slice(0, 8).map((d: TraderCeoDecisionRow) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => inspectCeoTrace(d.id)}
                  className="flex w-full items-start justify-between gap-2 px-4 py-2 text-left text-[11px] hover:bg-white/[0.03]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold">{d.symbol}</span>
                      <span className="text-faint">· {d.path}</span>
                      {d.setupName && <span className="truncate text-muted">· {d.setupName}</span>}
                    </div>
                    <p className="mt-0.5 truncate text-muted">{d.summary}</p>
                    <p className="mt-0.5 text-[10.5px]" title={d.execution?.reason ?? undefined}>{verdictOutcome(d)}</p>
                    <p className="mt-0.5 text-[10px] text-faint">
                      +{d.supporting} support / -{d.opposing} oppose · {fmtTime(d.decidedAt)}
                    </p>
                  </div>
                  <Pill tone={d.verdict === 'TRADE' ? 'info' : d.verdict === 'REJECT' ? 'bad' : 'warn'}>verdict {d.verdict}</Pill>
                </button>
              ))}
            </div>
          ) : (
            <Empty>{ceoDecisions.loading ? 'Loading verdicts…' : 'No Trader CEO verdicts recorded yet.'}</Empty>
          )}
          {selectedDecisionTrace && (
            <div className="border-t border-white/[0.08] bg-black/40 p-3 text-[10.5px]">
              <div className="mb-1 flex items-center justify-between">
                <span className="font-semibold text-accent">Selected Verdict Reasoning Trace</span>
                <button type="button" onClick={() => setSelectedDecisionTrace(null)} className="text-faint hover:text-ink">Close</button>
              </div>
              <pre className="max-h-44 overflow-auto whitespace-pre-wrap text-[10px] text-muted">
                {JSON.stringify(selectedDecisionTrace, null, 2)}
              </pre>
            </div>
          )}
        </Panel>

        <Panel
          title="Live Connection Edge Matrix"
          subtitle={connections.data ? `${connections.data.counts.healthy ?? 0} healthy · ${connections.data.counts.active ?? 0} active · ${connections.data.counts.failing ?? 0} failing · ${connections.data.counts.stale ?? 0} stale` : 'Measuring edges…'}
          className="xl:col-span-2"
        >
          {connections.data && connections.data.items.length > 0 ? (
            <Table head={<><Th>Connection</Th><Th>Transport</Th><Th>State</Th><Th className="text-right">24h Msg</Th><Th className="text-right">Fail</Th><Th className="text-right">Latency</Th><Th>Last Success</Th></>}>
              {connections.data.items.map((edge: ConnectionViewRow) => (
                <tr key={edge.id} className="hover:bg-white/[0.03]">
                  <Td>
                    <div className="font-medium">{edge.from} → {edge.to}</div>
                    <div className="max-w-[260px] truncate text-[10px] text-faint" title={edge.lastError ?? edge.reason}>{edge.lastError ?? edge.reason}</div>
                  </Td>
                  <Td className="text-muted">{edge.transport}</Td>
                  <Td><Pill tone={edgeStatusTone(edge.status)}>{edge.status}</Pill></Td>
                  <Td className="num text-right">{fmtNum(edge.messages24h)}</Td>
                  <Td className="num text-right">{edge.failures24h ? <span className="text-down">{edge.failures24h}</span> : <span className="text-faint">0</span>}</Td>
                  <Td className="num text-right text-muted">{edge.latencyMeanMs15m != null ? fmtMs(edge.latencyMeanMs15m) : '—'}</Td>
                  <Td className="num text-muted">{edge.lastSuccessAt ? fmtTime(edge.lastSuccessAt) : 'never'}</Td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty>{connections.loading ? 'Loading edges…' : 'No connections registered.'}</Empty>
          )}
        </Panel>
      </div>

      {/* Ecosystem Observability System Overview */}
      {ecosystem.data && (
        <Panel
          title="Ecosystem Observability Control Room"
          subtitle={`Intended Indian markets: ${ecosystem.data.marketScope.intendedVenues.join(', ')} (${ecosystem.data.marketScope.indianOpen ? 'MARKET OPEN' : 'MARKET CLOSED'}) · ${ecosystem.data.summary.totalComponents} discovered components`}
          right={
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
              <Pill tone={ecosystem.data.summary.infraHealth.api === 'up' ? 'good' : 'warn'}>API: {ecosystem.data.summary.infraHealth.api}</Pill>
              <Pill tone={ecosystem.data.summary.infraHealth.database === 'up' ? 'good' : 'bad'}>DB: {ecosystem.data.summary.infraHealth.database}</Pill>
              <Pill tone={ecosystem.data.summary.infraHealth.marketFeed === 'live' || ecosystem.data.summary.infraHealth.marketFeed === 'connected' ? 'good' : 'warn'}>
                Feed: {ecosystem.data.summary.infraHealth.marketFeed}
              </Pill>
              <Pill tone={ecosystem.data.summary.infraHealth.orchestrator === 'failing' ? 'bad' : 'good'}>
                Orchestrator: {ecosystem.data.summary.infraHealth.orchestrator}
              </Pill>
            </div>
          }
        >
          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
            <MetricCard label="Registered Agents" value={fmtNum(ecosystem.data.summary.totalRegisteredAgents)} accent="purple" />
            <MetricCard label="Process & Init OK" value={fmtNum(ecosystem.data.summary.runningAgents)} sub={`${ecosystem.data.summary.stoppedAgents} stopped · ${ecosystem.data.summary.dormantAgents ?? 0} dormant`} accent="green" />
            <MetricCard label="Analysing Markets" value={fmtNum(ecosystem.data.summary.analysingMarkets)} accent="purple" />
            <MetricCard label="Waiting / Blocked" value={fmtNum(ecosystem.data.summary.waitingForOpportunities)} accent="amber" />
            <MetricCard label="Setups Detected" value={fmtNum(ecosystem.data.summary.processingSetups)} accent="violet" />
            <MetricCard label="Paper Execution" value={fmtNum(ecosystem.data.summary.executingPaperTrades)} accent="green" />
            <MetricCard label="Errors" value={fmtNum(ecosystem.data.summary.experiencingErrors)} accent="red" tone={ecosystem.data.summary.experiencingErrors > 0 ? 'bad' : 'neutral'} />
            <MetricCard label="Workers Active" value={`${ecosystem.data.summary.activeWorkers}/${ecosystem.data.summary.backgroundWorkers}`} accent="slate" />
          </div>
          {ecosystem.data.degradedAlerts.length > 0 && (
            <div className="border-t border-white/[0.06] bg-amber/[0.05] px-4 py-2 text-[11px] space-y-1">
              <div className="font-semibold text-amber uppercase tracking-wider text-[10px]">Degraded Services &amp; Operational Blockers</div>
              <div className="flex flex-wrap gap-2">
                {ecosystem.data.degradedAlerts.slice(0, 8).map((a) => (
                  <span key={a.componentId} className="rounded border border-amber/30 bg-black/30 px-2 py-0.5 text-[10.5px]" title={a.detail}>
                    <b className="text-amber">{a.componentId}</b> ({a.status}): {a.detail}
                  </span>
                ))}
              </div>
            </div>
          )}
        </Panel>
      )}

      {/* Agent Lifecycle 10-Stage Evidence Matrix & Timeline Drawer */}
      {ecosystem.data && (
        <Panel
          title="Agent Lifecycle Proof & Chronological Timelines"
          subtitle="Distinguishes process alive, heartbeat, market data, analysis, strategy evaluation, setup, decision, execution, and fills · click any agent to inspect timeline"
        >
          <div className="grid gap-3 lg:grid-cols-3">
            <div className={selectedAgentTimeline ? 'lg:col-span-2' : 'lg:col-span-3'}>
              <Table
                head={
                  <>
                    <Th>Agent</Th>
                    <Th>Phase / Session</Th>
                    <Th>Exchange &amp; Instruments</Th>
                    <Th>10-Stage Proof (Proc → Fill)</Th>
                    <Th>Last Exec / Market Data</Th>
                    <Th>Why Active / Dormant</Th>
                  </>
                }
              >
                {ecosystem.data.agents
                  .filter((a) => a.kind.includes('agent') || a.kind === 'intelligence-engine' || a.kind === 'orchestrator' || a.kind === 'strategy-module')
                  .map((a) => (
                    <tr
                      key={a.id}
                      onClick={() => inspectAgentTimeline(a)}
                      className={`cursor-pointer hover:bg-white/[0.04] ${selectedAgentTimeline?.agent.id === a.id ? 'bg-white/[0.07]' : ''}`}
                    >
                      <Td>
                        <div className="font-medium">{a.name}</div>
                        <div className="text-[10px] text-faint">{a.id} · {a.process}</div>
                      </Td>
                      <Td>
                        <Pill tone={phaseTone(a.operationalPhase)}>
                          {a.operationalPhase === 'DORMANT' ? 'DORMANT — CLOSED' : a.operationalPhase}
                        </Pill>
                        <div className="mt-0.5 text-[9.5px] text-faint">{a.currentSession ?? '—'}</div>
                      </Td>
                      <Td className="text-[11px] text-muted">
                        <div>{a.assignedExchange ?? a.market ?? '—'} · {a.instrument ?? (a.assignedInstruments?.length ? a.assignedInstruments.join(', ') : '—')}</div>
                        <div className="text-[10px] text-faint">{a.latestEvaluation ?? ([a.currentStrategy, a.timeframe].filter(Boolean).join(' · ') || '—')}</div>
                      </Td>
                      <Td>
                        <div className="flex flex-wrap gap-1" title="Proc, Init, HB, MktData, Analysis, Strategy, Setup, Decision, ExecReq, Filled">
                          {STAGE_COLS.map((sc) => {
                            const proof = a.stages[sc.key];
                            return (
                              <span
                                key={sc.key}
                                title={`${sc.label}: ${proof.detail}`}
                                className={`rounded px-1 py-0.5 text-[9px] font-medium ${proof.ok ? 'bg-up/20 text-up border border-up/30' : 'bg-white/[0.03] text-faint border border-white/[0.06]'}`}
                              >
                                {sc.short}
                              </span>
                            );
                          })}
                        </div>
                      </Td>
                      <Td className="num text-[10.5px] text-muted">
                        <div>{a.lastSuccessfulAnalysisAt ? fmtTime(a.lastSuccessfulAnalysisAt) : a.lastHeartbeatAt ? `HB ${fmtTime(a.lastHeartbeatAt)}` : 'never'}</div>
                        <div className="text-[9.5px] text-faint">
                          {a.dataFreshnessMs != null ? `Data ${Math.round(a.dataFreshnessMs / 1000)}s old` : 'No data age'}
                        </div>
                      </Td>
                      <Td className="max-w-[240px] truncate text-[10.5px] text-muted" title={a.whyActiveOrDormant ?? a.blocker ?? a.currentOperation}>
                        {a.whyActiveOrDormant ?? a.blocker ?? a.currentOperation}
                      </Td>
                    </tr>
                  ))}
              </Table>
            </div>
            {selectedAgentTimeline && (
              <div className="border-l border-white/[0.08] bg-black/30 p-4 text-[11px] space-y-2.5 max-h-[540px] overflow-auto">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-semibold">{selectedAgentTimeline.agent.name}</div>
                    <div className="text-[10px] text-faint">{selectedAgentTimeline.agent.id} · {selectedAgentTimeline.agent.operationalPhase}</div>
                  </div>
                  <button type="button" onClick={() => setSelectedAgentTimeline(null)} className="text-[10px] text-faint hover:text-ink">Close</button>
                </div>
                {selectedAgentTimeline.agent.blocker && (
                  <div className="rounded border border-amber/30 bg-amber/[0.06] px-2.5 py-1.5 text-[10.5px] text-amber">
                    Blocker: {selectedAgentTimeline.agent.blocker}
                  </div>
                )}
                <div className="space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-faint">Stage Evidence</div>
                  {STAGE_COLS.map((sc) => {
                    const st = selectedAgentTimeline.agent.stages[sc.key];
                    return (
                      <div key={sc.key} className="flex items-center justify-between gap-2 text-[10.5px]">
                        <span className={st.ok ? 'text-up' : 'text-faint'}>{st.ok ? '✓' : '·'} {sc.label}</span>
                        <span className="truncate text-muted max-w-[170px]" title={st.detail}>{st.detail}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="pt-1 border-t border-white/[0.06]">
                  <div className="text-[10px] uppercase tracking-wider text-faint mb-1.5">Chronological Activity ({selectedAgentTimeline.timeline.length})</div>
                  {selectedAgentTimeline.timeline.length === 0 ? (
                    <div className="text-faint text-[10.5px]">No recorded transitions in selected window.</div>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedAgentTimeline.timeline.slice(0, 30).map((ev) => (
                        <div key={ev.id} className="rounded border border-white/[0.06] bg-white/[0.02] p-2 text-[10.5px]">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold text-accent">{ev.eventType}</span>
                            <span className="num text-faint">{fmtTime(ev.timestamp)}</span>
                          </div>
                          <div className="text-muted mt-0.5">{ev.detail}</div>
                          {ev.correlationId && (
                            <button
                              type="button"
                              onClick={() => runCorrelationTrace(ev.correlationId!)}
                              className="mt-1 text-[9.5px] font-mono text-accent hover:underline"
                            >
                              Trace corr: {ev.correlationId}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </Panel>
      )}

      {/* Structured Domain Events & Unified Correlation Tracer */}
      <div className="grid gap-3 xl:grid-cols-3">
        <Panel
          title="Structured Domain Event Stream"
          subtitle={domainEvents.data ? `${domainEvents.data.totalMatched} real events in window · auto-updating` : 'Loading event stream…'}
          className="xl:col-span-2"
          right={
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={eventSymbolFilter}
                onChange={(e) => setEventSymbolFilter(e.target.value)}
                placeholder="Symbol (NIFTY…)"
                className="w-28 rounded border border-white/10 bg-black/40 px-2 py-0.5 text-[11px] outline-none focus:border-accent"
              />
              <select
                value={eventTypeFilter}
                onChange={(e) => setEventTypeFilter(e.target.value)}
                className="rounded border border-white/10 bg-black/40 px-2 py-0.5 text-[11px] outline-none focus:border-accent"
              >
                <option value="">All event types</option>
                <option value="MARKET_DATA_RECEIVED">MARKET_DATA_RECEIVED</option>
                <option value="STRATEGY_EVALUATED">STRATEGY_EVALUATED</option>
                <option value="SETUP_DETECTED">SETUP_DETECTED</option>
                <option value="SETUP_REJECTED">SETUP_REJECTED</option>
                <option value="DECISION_MADE">DECISION_MADE</option>
                <option value="RISK_CHECK_PASSED">RISK_CHECK_PASSED</option>
                <option value="RISK_CHECK_FAILED">RISK_CHECK_FAILED</option>
                <option value="PAPER_ORDER_CREATED">PAPER_ORDER_CREATED</option>
                <option value="PAPER_ORDER_FILLED">PAPER_ORDER_FILLED</option>
                <option value="POSITION_OPENED">POSITION_OPENED</option>
                <option value="POSITION_CLOSED">POSITION_CLOSED</option>
                <option value="AGENT_HEARTBEAT">AGENT_HEARTBEAT</option>
                <option value="AGENT_ERROR">AGENT_ERROR</option>
              </select>
            </div>
          }
        >
          {domainEvents.data && domainEvents.data.items.length > 0 ? (
            <Table head={<><Th>Time</Th><Th>Event Type</Th><Th>Agent / Service</Th><Th>Market / Instrument</Th><Th>Detail</Th><Th>Correlation</Th></>}>
              {domainEvents.data.items.slice(0, 40).map((ev) => (
                <tr key={ev.id} className="hover:bg-white/[0.03]">
                  <Td className="num text-muted">{fmtTime(ev.timestamp)}</Td>
                  <Td><Pill tone={ev.status === 'error' ? 'bad' : ev.status === 'degraded' || ev.status === 'blocked' ? 'warn' : 'good'}>{ev.eventType}</Pill></Td>
                  <Td className="font-medium text-[11px]">{ev.agentId}</Td>
                  <Td className="text-[11px] text-muted">{[ev.market, ev.instrument, ev.timeframe].filter(Boolean).join(' · ') || '—'}</Td>
                  <Td className="max-w-[260px] truncate text-[11px] text-muted" title={ev.error ?? ev.detail}>{ev.detail}</Td>
                  <Td>
                    {ev.correlationId ? (
                      <button
                        type="button"
                        onClick={() => runCorrelationTrace(ev.correlationId!)}
                        className="font-mono text-[10px] text-accent hover:underline"
                        title={ev.correlationId}
                      >
                        {ev.correlationId.slice(0, 8)}…
                      </button>
                    ) : <span className="text-faint">—</span>}
                  </Td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty>{domainEvents.loading ? 'Loading structured events…' : 'No domain events match filters.'}</Empty>
          )}
        </Panel>

        <Panel title="Cross-System Correlation Tracer" subtitle="Inspect any Run, Scan, Candidate, Decision, Intent, Order or Trade ID">
          <div className="p-4 space-y-3 text-[11px]">
            <form
              onSubmit={(e) => { e.preventDefault(); void runCorrelationTrace(traceQuery); }}
              className="flex gap-2"
            >
              <input
                value={traceQuery}
                onChange={(e) => setTraceQuery(e.target.value)}
                placeholder="Paste runId, decisionId, intentId, orderId…"
                className="flex-1 rounded border border-white/15 bg-black/40 px-2.5 py-1 text-[11px] font-mono outline-none focus:border-accent"
              />
              <button
                type="submit"
                className="rounded border border-accent bg-accent-bg px-2.5 py-1 text-[11px] text-accent hover:bg-accent-bg"
              >
                Trace
              </button>
            </form>
            {traceError && (
              <div className="rounded border border-down/40 bg-down-bg px-2.5 py-1.5 text-[10.5px] text-down">{traceError}</div>
            )}
            {traceResult ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5 text-[10px] text-muted">
                  {Object.entries(traceResult.correlationIds)
                    .filter(([, v]) => Boolean(v))
                    .map(([k, v]) => (
                      <span key={k} className="rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono">
                        {k}: {String(v).slice(0, 8)}
                      </span>
                    ))}
                </div>
                <div className="space-y-1.5">
                  {traceResult.stages.map((st) => (
                    <div
                      key={st.stage}
                      className={`rounded border p-2 ${st.present ? 'border-accent bg-accent-bg' : 'border-white/[0.06] bg-white/[0.01] opacity-60'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{st.present ? '●' : '○'} {st.stage}</span>
                        <span className="num text-[10px] text-faint">{st.at ? fmtTime(st.at) : 'missing'}</span>
                      </div>
                      <p className="mt-0.5 text-[10.5px] text-muted">{st.summary}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-muted text-[10.5px]">
                Click any correlation ID in the Domain Events stream or paste an ID from StartOva Orders (`/portfolio`) or Trader CEO to trace the full end-to-end lifecycle.
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* Component Registry & Evidence Inspector */}
      <Panel
        title="Component Registry & Operational Proof"
        subtitle={registry.data ? `${registry.data.components.length} verified components across 3 layers` : 'Loading registry…'}
        right={
          <select
            value={compFilter}
            onChange={(e) => setCompFilter(e.target.value)}
            className="rounded-md border border-white/10 bg-black/40 px-2 py-1 text-[11.5px] outline-none focus:border-accent"
          >
            <option value="">All components</option>
            <option value="intelligence">Intelligence layer</option>
            <option value="decision">Decision layer</option>
            <option value="infrastructure">Infrastructure layer</option>
          </select>
        }
      >
        {registry.data ? (
          <div className="grid gap-3 lg:grid-cols-3">
            <div className={selectedCompDetail ? 'lg:col-span-2' : 'lg:col-span-3'}>
              <Table head={<><Th>Component</Th><Th>Layer / Kind</Th><Th>Status</Th><Th>Trigger</Th><Th className="text-right">24h Evidence</Th><Th>Reason</Th></>}>
                {registry.data.components
                  .filter((c) => !compFilter || c.layer === compFilter)
                  .map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => inspectComponent(c.id)}
                      className={`cursor-pointer hover:bg-white/[0.04] ${selectedCompId === c.id ? 'bg-white/[0.06]' : ''}`}
                    >
                      <Td>
                        <div className="font-medium">{c.name}</div>
                        <div className="text-[10px] text-faint">{c.id}</div>
                      </Td>
                      <Td className="text-muted">{c.layer} · {c.kind}</Td>
                      <Td><Pill tone={compStatusTone(c.status)}>{c.status}</Pill></Td>
                      <Td className="text-muted">{c.trigger}</Td>
                      <Td className="num text-right text-muted">
                        {c.evidence.aiCalls24h.count > 0 ? `${c.evidence.aiCalls24h.count} AI` : ''}
                        {c.evidence.runs ? `${c.evidence.runs.count24h ?? c.evidence.runs.total24h ?? 0} runs` : ''}
                        {c.evidence.activity ? ` ${c.evidence.activity.count24h ?? c.evidence.activity.transitions24h ?? 0} ev` : ''}
                      </Td>
                      <Td className="max-w-[260px] truncate text-[10.5px] text-muted" title={c.reason}>{c.reason}</Td>
                    </tr>
                  ))}
              </Table>
            </div>
            {selectedCompDetail && (
              <div className="border-l border-white/[0.08] bg-black/30 p-4 text-[11px] space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-semibold">{selectedCompDetail.name}</div>
                    <div className="text-[10px] text-faint">{selectedCompDetail.id} · {selectedCompDetail.process}</div>
                  </div>
                  <button type="button" onClick={() => { setSelectedCompId(null); setSelectedCompDetail(null); }} className="text-[10px] text-faint hover:text-ink">Close</button>
                </div>
                <p className="text-muted">{selectedCompDetail.reason}</p>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-faint">Source</span>
                  <div className="font-mono text-[10.5px] text-accent break-all">{selectedCompDetail.source}</div>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-faint">Responsibilities</span>
                  <ul className="mt-0.5 list-disc pl-4 text-muted">
                    {selectedCompDetail.responsibilities.map((r) => <li key={r}>{r}</li>)}
                  </ul>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <span className="text-[10px] uppercase tracking-wider text-faint">Inputs</span>
                    <div className="mt-0.5 text-[10.5px] text-muted">{selectedCompDetail.inputs.join(', ') || '—'}</div>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase tracking-wider text-faint">Outputs</span>
                    <div className="mt-0.5 text-[10.5px] text-muted">{selectedCompDetail.outputs.join(', ') || '—'}</div>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : <Empty>Loading component registry…</Empty>}
      </Panel>

      {/* System pulse (per-minute, real) + AI volume. */}
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="System pulse" subtitle="API requests per minute · last 30 min (real)">
          <div className="grid grid-cols-3 gap-px bg-white/[0.04]">
            <PulseTile label="Requests / min" value={pulseRows.length ? fmtNum(pulseRows[pulseRows.length - 1].total) : '—'} series={pulseRows.map((r) => r.total)} color="rgb(45 212 191)" />
            <PulseTile label="Errors / min" value={pulseRows.length ? fmtNum(pulseRows[pulseRows.length - 1].errors) : '—'} series={pulseRows.map((r) => r.errors)} color="rgb(239 83 80)" />
            <PulseTile label="Avg latency" value={pulseRows.length ? fmtMs(pulseRows[pulseRows.length - 1].avgMs) : '—'} series={pulseRows.map((r) => r.avgMs)} color="rgb(139 157 255)" />
          </div>
          <div className="px-4 py-2 text-[10px] text-faint">Queue depth and inference/sec are not exposed by the backend — shown as pulse-per-minute from the request log instead.</div>
        </Panel>
        <Panel title="AI volume" subtitle="Hourly LLM calls">
          <div className="p-4">
            <BarChart data={(series.data ?? []).map((row) => ({ bucket: row.bucket, calls: Number(row.calls ?? 0) }))}
              series={[{ key: 'calls', color: 'rgb(20 184 166)', label: 'LLM calls' }]} />
          </div>
        </Panel>
      </div>

      {/* Recent runs + raw calls. */}
      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title="Recent runs" subtitle={`${runs.data?.length ?? 0} runs`}>
          <ActivityFeed emptyLabel={runs.loading ? 'Loading…' : 'No runs in this window.'}
            items={(runs.data ?? []).slice(0, 12).map((r) => {
              const pct = r.confidence == null ? null : (r.confidence <= 1 ? r.confidence * 100 : r.confidence);
              return {
                id: r.runId,
                title: <><span className="font-medium">{r.symbol ?? r.system}</span> <span className="text-faint">· {r.trigger}</span></>,
                meta: `${r.status}${r.surfaced ? ' · surfaced' : ''}${pct != null ? ` · ${pct.toFixed(0)}% conf` : ''}`,
                at: r.startedAt,
                tone: r.status === 'error' ? 'bad' : r.surfaced ? 'good' : 'idle',
              };
            })} />
        </Panel>

        <Panel title="Raw AI calls" subtitle="Every LLM call, newest first" className="lg:col-span-2"
          right={
            <select value={callFilter} onChange={(e) => setCallFilter(e.target.value)}
              className="rounded-md border border-white/10 bg-black/40 px-2 py-1 text-[11.5px] outline-none focus:border-accent">
              <option value="">All calls</option>
              <option value="errors">Failures only</option>
              <option value="ok">Successful only</option>
            </select>
          }>
          {calls.data && calls.data.length > 0 ? (
            <Table head={<>
              <Th>Time</Th><Th>Agent</Th><Th>Provider / model</Th>
              <Th className="text-right">In</Th><Th className="text-right">Out</Th>
              <Th className="text-right">Cost</Th><Th className="text-right">Latency</Th><Th>Status</Th>
            </>}>
              {calls.data.map((call: AiCallRow) => (
                <tr key={call.id} className="hover:bg-white/[0.03]">
                  <Td className="num text-muted">{fmtTime(call.createdAt)}</Td>
                  <Td className="font-medium">{call.agent}</Td>
                  <Td className="max-w-[240px] truncate text-muted">{call.provider} · {call.model}</Td>
                  <Td className="num text-right text-muted">{fmtNum(call.promptTokens)}</Td>
                  <Td className="num text-right text-muted">{fmtNum(call.completionTokens)}</Td>
                  <Td className="num text-right">{fmtUsd(call.costUsd)}</Td>
                  <Td className="num text-right">{fmtMs(call.latencyMs)}</Td>
                  <Td><span title={call.error ?? undefined}><Pill tone={call.status === 'ok' ? 'good' : call.status === 'fallback' ? 'warn' : 'bad'}>{call.status}</Pill></span></Td>
                </tr>
              ))}
            </Table>
          ) : <Empty>{calls.loading ? 'Loading…' : 'No AI calls in this window.'}</Empty>}
        </Panel>
      </div>
    </div>
  );
}

function PulseTile({ label, value, series, color }: { label: string; value: string; series: number[]; color: string }) {
  return (
    <div className="bg-[#070b12] px-3 py-2.5">
      <div className="text-[10px] uppercase tracking-[0.12em] text-faint">{label}</div>
      <div className="num mt-1 text-[17px] font-semibold leading-none">{value}</div>
      <div className="mt-1.5"><Sparkline values={series} color={color} height={24} /></div>
    </div>
  );
}

type BridgeReport = NonNullable<NonNullable<import('@/lib/api').MarketDistributionSnapshot['bridge']>['reported']>;

/**
 * The feed's reliability signals (Task 5), straight from the bridge's report.
 * A signal the bridge did not send shows as "—", never as a healthy default.
 */
function FeedReliability({ report }: { report: BridgeReport | null }) {
  if (!report) return null;
  const live = report.liveness;
  const scrip = report.scripMaster;
  const coord = report.coordinator;
  const openBreakers = coord ? Object.entries(coord.families).filter(([, f]) => f.breakerOpen).map(([name]) => name) : [];
  const lastActivityAgeS = live?.lastActivityAt ? Math.max(0, Math.round((Date.now() - Date.parse(live.lastActivityAt)) / 1000)) : null;
  const minutesLeft = report.credential?.minutesLeft;
  return (
    <dl data-testid="feed-reliability" className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px]">
      <dt className="text-faint">Socket last heard</dt>
      <dd className="num text-muted" data-testid="feed-last-heard">
        {lastActivityAgeS == null ? '—' : `${lastActivityAgeS}s ago`}
        {live && !live.armed ? ' (watchdog waiting for a ping)' : ''}
      </dd>
      <dt className="text-faint">Silent sockets replaced</dt>
      <dd className="num text-muted" data-testid="feed-silence-reconnects">{live ? live.silenceReconnects : '—'}</dd>
      <dt className="text-faint">Token time left</dt>
      <dd className={`num ${minutesLeft != null && minutesLeft < 60 ? 'text-down' : 'text-muted'}`} data-testid="feed-token-left">
        {minutesLeft == null ? '—' : minutesLeft < 0 ? 'expired' : `${Math.floor(minutesLeft / 60)}h ${minutesLeft % 60}m`}
      </dd>
      <dt className="text-faint">Instrument list</dt>
      <dd className={scrip?.source === 'cache' ? 'text-amber' : 'text-muted'} data-testid="feed-scrip-master">
        {!scrip?.source ? '—' : scrip.source === 'download' ? 'fresh download' : `saved copy, ${scrip.cacheAgeHours ?? '?'}h old`}
      </dd>
      <dt className="text-faint">Option legs streaming</dt>
      <dd className="num text-muted" data-testid="feed-option-legs">{report.optionLegs ? report.optionLegs.streaming : '—'}</dd>
      <dt className="text-faint">Dhan REST limits</dt>
      <dd className={openBreakers.length ? 'text-down' : 'text-muted'} data-testid="feed-rest-budget">
        {!coord
          ? '—'
          : openBreakers.length
            ? `paused: ${openBreakers.join(', ')}`
            : `ok · ${coord.rateLimitEvents} rate-limit events, ${coord.queueShed} shed`}
      </dd>
    </dl>
  );
}
