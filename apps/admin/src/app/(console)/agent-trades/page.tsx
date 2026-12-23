'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { admin, type AgentActivity, type LivePositionRow, type TradeStage } from '@/lib/api';
import { Empty, MetricCard, Panel, Pill, SectionTitle, Table, Td, Th, WindowPicker, ago, fmtNum, fmtTime, usePolling } from '@/components/ui';

/**
 * Agent Trades: which agent is trading now, who found, approved and placed each
 * paper trade, why it was taken, and why the others were not.
 *
 * Read-only. Each count is a separate fact from the API; an opportunity or a
 * plan is never shown as a trade, and an unknown value is "—", never 0.
 */

const STAGE_TONE: Record<TradeStage, 'good' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  NOT_ACCEPTED: 'neutral',
  PLANNED: 'neutral',
  REFUSED: 'warn',
  APPROVED: 'info',
  SUBMITTED: 'info',
  OPEN: 'good',
  CLOSED: 'neutral',
  FAILED: 'bad',
};

const STATUS_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  Active: 'good',
  Monitoring: 'info',
  Executing: 'warn',
  Completed: 'neutral',
  Failed: 'bad',
  Off: 'neutral',
};

const FILTERS: Array<{ id: string; label: string; stages: TradeStage[] | null }> = [
  { id: 'all', label: 'All', stages: null },
  { id: 'traded', label: 'Traded', stages: ['SUBMITTED', 'OPEN', 'CLOSED'] },
  { id: 'refused', label: 'Refused', stages: ['REFUSED'] },
  { id: 'failed', label: 'Failed', stages: ['FAILED'] },
];

const price = (v: number | null) => (v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export default function AgentTradesPage() {
  const [hours, setHours] = useState(24);
  const [filter, setFilter] = useState('all');
  const positions = usePolling(() => admin.execution.positions(), [], 3_000);
  const activity = usePolling(() => admin.execution.agentActivity(hours), [hours], 5_000);
  // The two reads run on their own timers. When a position opens or closes, read
  // the activity again at once, so the counts never disagree with the list.
  const held = positions.data?.map((p) => `${p.positionId}:${p.state}`).join() ?? null;
  const seen = useRef<string | null>(null);
  const refreshActivity = activity.refresh;
  useEffect(() => {
    if (held === null) return;
    if (seen.current !== null && seen.current !== held) refreshActivity();
    seen.current = held;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held]);
  const a = activity.data;
  const stages = FILTERS.find((f) => f.id === filter)?.stages ?? null;
  const shown = a?.opportunities.filter((o) => !stages || stages.includes(o.stage)) ?? [];

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 p-5" data-testid="agent-trades">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">Agent Trades</h1>
          <p className="max-w-3xl text-[12px] text-muted">
            Which agent is trading, who found and approved each paper trade, and why the others were not taken. Paper only: no order here ever
            reaches a broker. Owner and admins only.
          </p>
        </div>
        <WindowPicker hours={hours} onChange={setHours} />
      </header>

      {positions.error && <Problem text={`Could not load the positions, so this list may be out of date: ${positions.error}`} />}
      {activity.error && <Problem text={`Could not load the agent activity, so it may be out of date: ${activity.error}`} />}
      {a?.switches.entriesHalted && <Problem text={`Entries are halted by an operator${a.switches.haltReason ? `: ${a.switches.haltReason}` : '.'} Open positions are still managed.`} />}

      <OpenPositions rows={positions.data} />
      {a ? <Funnel a={a} /> : <Panel><Empty>{activity.loading ? 'Loading…' : 'No activity could be read.'}</Empty></Panel>}

      {a && (
        <>
          <Panel title="Agents" subtitle="One row per agent that has a trading profile.">
            {a.agents.length === 0 ? (
              <Empty>No agent has a trading profile.</Empty>
            ) : (
              <Table head={<><Th>Agent</Th><Th>Status</Th><Th>What that means</Th><Th className="text-right">Open positions</Th><Th className="text-right">Armed profiles</Th><Th>Last trade</Th></>}>
                {a.agents.map((g) => (
                  <tr key={g.id} data-testid={`agent-row-${g.id}`}>
                    <Td><div className="font-medium">{g.name}</div><div className="font-mono text-[11px] text-faint">{g.id}</div></Td>
                    <Td><Pill tone={STATUS_TONE[g.status]}>{g.status}</Pill></Td>
                    <Td className="text-muted">{g.statusDetail}</Td>
                    <Td className="num text-right">{g.openPositions}</Td>
                    <Td className="num text-right">{g.armedProfiles}</Td>
                    <Td>{g.lastTradeAt ? ago(g.lastTradeAt) : 'none in this window'}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>

          <Panel
            title="Opportunities and what happened to them"
            subtitle="Every accepted setup, newest first, with who decided and the reason recorded at the time."
            right={
              <div className="flex gap-1">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={filter === f.id}
                    onClick={() => setFilter(f.id)}
                    className={`rounded-md px-2 py-1 text-[11px] ${filter === f.id ? 'bg-purple/15 text-purple' : 'text-muted hover:text-text'}`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            }
          >
            {shown.length === 0 ? (
              <Empty>{filter === 'all' ? 'No agent accepted a setup in this window.' : 'None in this window.'}</Empty>
            ) : (
              <Table head={<><Th>Time</Th><Th>Market</Th><Th>What happened</Th><Th>Found by</Th><Th>Approval</Th><Th>Placed by</Th><Th>Why</Th></>}>
                {shown.map((o) => (
                  <tr key={`${o.path}-${o.id}`} data-testid="agent-opportunity" data-stage={o.stage} data-symbol={o.symbol}>
                    <Td className="num text-muted">{fmtTime(o.at)}</Td>
                    <Td><div className="font-medium">{o.symbol}</div>{o.contract && <div className="font-mono text-[11px] text-faint">{o.contract}</div>}</Td>
                    <Td>
                      <Pill tone={STAGE_TONE[o.stage]}>{o.stageLabel}</Pill>
                      {o.exitReason && <span className="ml-1.5 text-[11px] text-muted">exit: {o.exitReason.toLowerCase().replace(/_/g, ' ')}</span>}
                      {o.ceoVerdict && <div className="mt-0.5 text-[11px] text-faint">Trader CEO verdict: {o.ceoVerdict}</div>}
                    </Td>
                    <Td><div>{o.identifiedBy.name}</div>{o.setup && <div className="text-[11px] text-faint">{o.setup}</div>}</Td>
                    <Td className="text-muted">{o.authorizedBy}</Td>
                    <Td>{o.orderId ? o.executedBy.name : <span className="text-faint">no order placed</span>}</Td>
                    <Td><Reason text={o.reason} /></Td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>

          <Panel title="Skipped before a plan was made" subtitle="Sentinel and zone agent passes a gate stopped, grouped by the gate.">
            {a.skipped.length === 0 ? (
              <Empty>No gate stopped a pass in this window.</Empty>
            ) : (
              <Table head={<><Th>Agent</Th><Th>Stopped by</Th><Th className="text-right">Passes</Th><Th>Last</Th><Th>What it said</Th></>}>
                {a.skipped.map((s) => (
                  <tr key={`${s.agent}:${s.checkId ?? ''}`}>
                    <Td>{s.agentName}</Td>
                    <Td>{s.label ?? 'not recorded'}</Td>
                    <Td className="num text-right">{fmtNum(s.count)}</Td>
                    <Td>{s.lastAt ? ago(s.lastAt) : '—'}</Td>
                    <Td><Reason text={s.lastReason} /></Td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>
          <p className="text-[11.5px] text-faint">
            Verdicts with every contributor are on the <Link href="/notebook" className="text-accent hover:underline">Notebook</Link>; the order ledger is on{' '}
            <Link href="/orders" className="text-accent hover:underline">Orders</Link>.
          </p>
        </>
      )}
    </div>
  );
}

/** Table cells do not wrap; a reason is a sentence and must be readable in full. */
function Reason({ text }: { text: string | null }) {
  return <div className="w-[380px] whitespace-normal text-[11.5px] leading-snug text-muted">{text ?? 'No reason was recorded.'}</div>;
}

function Problem({ text }: { text: string }) {
  return <p role="alert" className="rounded-lg border border-down/30 bg-down/10 px-3 py-2 text-[12px] text-down">{text}</p>;
}

function Funnel({ a }: { a: AgentActivity }) {
  const f = a.funnel;
  return (
    <section className="space-y-2" data-testid="agent-funnel">
      <SectionTitle right={<span className="text-[11px] text-faint">last {a.hours} h · as of {fmtTime(a.at)}</span>}>From opportunity to trade</SectionTitle>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <MetricCard label="Opportunities" accent="slate" value={fmtNum(f.detected)} sub="setups seen, not trades" />
        <MetricCard label="Trade plans" accent="slate" value={fmtNum(f.planned)} sub="accepted, not trades" />
        <MetricCard label="Approved" accent="violet" value={fmtNum(f.approved)} sub="passed every gate" />
        <MetricCard label="Orders placed" accent="violet" value={fmtNum(f.submitted)} />
        <MetricCard label="Orders filled" accent="green" value={fmtNum(f.filled)} />
        <MetricCard label="Closed" accent="slate" value={fmtNum(f.closed)} sub="opened in this window" />
      </div>
      <p className="text-[12px] text-muted">
        {fmtNum(f.refused)} refused by a gate, {fmtNum(f.failed)} failed in execution. The Trader CEO gave {fmtNum(f.ceoTradeVerdicts)} TRADE
        verdict(s): a verdict only lets a setup try the gates ({a.switches.ceoMode} mode).
      </p>
    </section>
  );
}

function OpenPositions({ rows }: { rows: LivePositionRow[] | null }) {
  const open = rows?.filter((p) => p.state !== 'PENDING').length ?? 0;
  const inFlight = (rows?.length ?? 0) - open;
  return (
    <Panel
      title="Trading now"
      subtitle="Every open agent position, refreshed every 3 seconds."
      right={rows ? <span className="text-[11px] text-faint" data-testid="agent-open-count">{open} open{inFlight ? ` · ${inFlight} order(s) in flight` : ''}</span> : undefined}
    >
      {rows === null ? (
        <Empty>Loading…</Empty>
      ) : rows.length === 0 ? (
        <Empty>No agent holds an open position right now.</Empty>
      ) : (
        <Table head={<><Th>Agent</Th><Th>Position</Th><Th className="text-right">Qty</Th><Th className="text-right">Entry</Th><Th className="text-right">Last</Th><Th className="text-right">Stop</Th><Th className="text-right">Target</Th><Th className="text-right">P&amp;L</Th><Th>Found, approved, managed</Th><Th>Why</Th></>}>
          {rows.map((p) => (
            <tr key={p.positionId} data-testid="agent-position" data-symbol={p.symbol} data-agent={p.agent}>
              <Td>
                <div className="font-medium">{p.agentName}</div>
                <div className="mt-0.5"><Pill tone={STATUS_TONE[p.status]}>{p.status}</Pill></div>
                <div className="mt-0.5 text-[11px] text-faint">{p.account ?? 'account unknown'}</div>
              </Td>
              <Td>
                <div className="font-mono text-[12px]">{p.contractSymbol}</div>
                <div className="text-[11px] text-faint">{p.state === 'PENDING' ? 'order placed, not filled' : `${p.side}, opened ${fmtTime(p.entryAt)}`}</div>
              </Td>
              <Td className="num text-right">{fmtNum(Math.abs(p.quantity))}</Td>
              <Td className="num text-right">{price(p.entryPrice)}</Td>
              <Td className="num text-right" title={p.lastPriceAt ? `read ${ago(p.lastPriceAt)}` : 'no live price for this contract right now'}>{price(p.lastPrice)}</Td>
              <Td className="num text-right">{price(p.effectiveStop)}</Td>
              <Td className="num text-right">{price(p.targetPrice)}</Td>
              <Td className={`num text-right ${p.unrealizedPnl == null || p.unrealizedPnl === 0 ? '' : p.unrealizedPnl > 0 ? 'text-up' : 'text-down'}`}>{price(p.unrealizedPnl)}</Td>
              <Td className="text-[11.5px]">
                <div>{p.identifiedBy.name}</div>
                <div className="text-muted">{p.authorizedBy}</div>
                <div className="text-muted">{p.managedBy.name}, {p.lastEvaluatedAt ? `checked ${ago(p.lastEvaluatedAt)}` : 'not checked yet'}</div>
              </Td>
              <Td><Reason text={p.reason ?? p.strategyName} /></Td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  );
}
