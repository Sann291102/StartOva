'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  admin,
  type ExecutionTrace,
  type ZoneBook,
  type ZoneCheckRow,
  type ZoneTally,
} from '@/lib/api';
import { Empty, MetricCard, Panel, Pill, SectionTitle, Table, Td, Th, ago, fmtTime, usePolling } from '@/components/ui';

/**
 * Agent Paper Book (M4-B phase 4).
 *
 * The zone agent's paper trading, for the owner and admins only: open paper
 * positions with their levels, closed paper trades, and results split per
 * stock and per evidence-record check. Customers never see any of this — the
 * customer Intelligence screen shows the evidence record and nothing about
 * paper trades.
 *
 * Read-only. The page has no button that opens, closes or arms anything; the
 * switches are shown so an operator can see WHY nothing is trading, and are
 * changed where they always were (env vars, the Execution page, the profile).
 *
 * Nothing here is illustrative. Unknown values show as "—", never as 0, and
 * every win rate carries its count, because a rate on six trades means little.
 */

const WINDOWS = [
  { d: 7, label: '7d' },
  { d: 30, label: '30d' },
  { d: 90, label: '90d' },
];

function money(v: number | null | undefined): string {
  if (v == null) return '—';
  return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function price(v: number | null | undefined): string {
  return v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function pnlClass(v: number | null | undefined): string {
  if (v == null || v === 0) return '';
  return v > 0 ? 'text-up' : 'text-down';
}

function rate(t: ZoneTally): string {
  if (t.winRate == null) return '—';
  return `${t.winRate}%`;
}

function avgR(t: ZoneTally): string {
  return t.avgR == null ? '—' : `${t.avgR > 0 ? '+' : ''}${t.avgR}R`;
}

function held(seconds: number | null): string {
  if (seconds == null) return '—';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

function Switch({ label, on, onText = 'on', offText = 'off', detail }: { label: string; on: boolean; onText?: string; offText?: string; detail: string }) {
  return (
    <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2" title={detail}>
      <div className="text-[10.5px] uppercase tracking-[0.12em] text-faint">{label}</div>
      <div className="mt-1">
        <Pill tone={on ? 'good' : 'neutral'}>{on ? onText : offText}</Pill>
      </div>
      <p className="mt-1 text-[10.5px] leading-snug text-muted">{detail}</p>
    </div>
  );
}

function TallyCells({ t }: { t: ZoneTally }) {
  if (t.trades === 0) {
    return (
      <>
        <Td className="text-faint">0</Td>
        <Td className="text-faint">—</Td>
        <Td className="text-faint">—</Td>
      </>
    );
  }
  return (
    <>
      <Td className="num">
        {t.trades}
        {t.smallSample && <span className="ml-1 text-[10px] text-amber" title="Fewer than 30 trades: too few to read anything into">small</span>}
      </Td>
      <Td className="num">
        {rate(t)} <span className="text-faint">({t.wins}W/{t.losses}L{t.scratches ? `/${t.scratches}S` : ''})</span>
      </Td>
      <Td className={`num ${pnlClass(t.avgR)}`}>{avgR(t)}</Td>
    </>
  );
}

export default function PaperBookPage() {
  const [days, setDays] = useState(30);
  const [traceId, setTraceId] = useState<string | null>(null);
  const { data, error, loading } = usePolling<ZoneBook>(() => admin.execution.zoneBook(days), [days], 15_000);

  return (
    <div className="space-y-6" data-testid="paper-book">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Agent Paper Book</h1>
          <p className="mt-1 max-w-3xl text-sm text-faint">
            The zone agent trades NSE cash (intraday, MIS) in the shared paper wallet on the first retest of a fresh zone
            from the Intelligence evidence records. Paper only: no order here ever reaches a broker. Owner and admins
            only; customers never see paper positions, levels or results.
          </p>
        </div>
        <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.08] p-0.5">
          {WINDOWS.map((w) => (
            <button
              key={w.d}
              type="button"
              onClick={() => setDays(w.d)}
              className={`rounded-md px-2 py-1 text-[11px] transition-colors ${days === w.d ? 'bg-purple/15 text-purple' : 'text-muted hover:text-text'}`}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="rounded-lg border border-down/30 bg-down/10 px-3 py-2 text-[12px] text-down">Could not load the paper book: {error}</p>}
      {loading && !data && <p className="text-[12px] text-muted">Loading…</p>}

      {data && (
        <>
          {/* ------------------------------------------------------ switches */}
          <section className="space-y-2">
            <SectionTitle>Switches (all must be on for an entry)</SectionTitle>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6" data-testid="paper-book-switches">
              <Switch label="Zone paper execution" on={data.switches.zonePaperExecution} detail="ZONE_PAPER_EXECUTION=on starts the zone agent's 30-second pass." />
              <Switch label="Paper execution" on={data.switches.paperExecutionEnabled} detail="PAPER_EXECUTION_ENABLED=true, the platform-wide paper switch." />
              <Switch label="Zone timer" on={data.switches.timerRunning} onText="running" offText="not running" detail="Runs whenever paper execution is on (read at API start): orphan recovery and exits every pass, entries only when every switch is on." />
              <Switch label="Square-off sweep" on={data.switches.squareOffSweep} onText="on" offText="OFF: entries blocked" detail="SQUARE_OFF_SWEEP_ENABLED, the platform MIS backstop if the agent's own exit path is down. The zone agent opens nothing while it is off." />
              <Switch label="Zone profile" on={data.switches.anyProfileEnabled} onText="armed" offText="disarmed" detail="The profile's own enabled flag (npm run agents:zone -- --enable)." />
              <Switch label="Kill switch" on={!data.switches.entriesHalted} onText="entries allowed" offText="HALTED" detail="The operator halt on the Execution page. Halt stops entries; open positions are still managed." />
            </div>
          </section>

          {/* ------------------------------------------------------ profiles */}
          <Panel title="Zone profiles" subtitle="The last pass is held in the API's memory, so it is empty after a restart until the next pass.">
            {data.profiles.length === 0 ? (
              <Empty>No zone profile exists. Create one with npm run agents:zone -- --account &lt;system paper account&gt; (it starts disarmed).</Empty>
            ) : (
              <Table head={<><Th>Profile</Th><Th>Armed</Th><Th>Product</Th><Th>Risk / trade</Th><Th>Max open</Th><Th>Last pass</Th></>}>
                {data.profiles.map((p) => (
                  <tr key={p.id}>
                    <Td>{p.name}</Td>
                    <Td><Pill tone={p.enabled ? 'good' : 'neutral'}>{p.enabled ? 'armed' : 'disarmed'}</Pill></Td>
                    <Td>{p.environment} · {p.productType}</Td>
                    <Td className="num">{p.riskPerTradePct == null ? '—' : `${p.riskPerTradePct}%`} <span className="text-faint">(cap {p.capitalAllocationPct ?? '—'}% of wallet)</span></Td>
                    <Td className="num">{p.maxOpenPositions}</Td>
                    <Td className="max-w-[420px] truncate" title={p.lastPass?.result.reason}>
                      {p.lastPass ? (
                        <>
                          <Pill tone={p.lastPass.result.outcome === 'ran' ? 'info' : 'neutral'}>{p.lastPass.result.outcome}</Pill>{' '}
                          <span className="text-muted">
                            {ago(p.lastPass.at)} · {p.lastPass.result.candidates} candidate(s), {p.lastPass.result.exits} exit(s)
                            {p.lastPass.result.reason ? ` · ${p.lastPass.result.reason}` : ''}
                          </span>
                        </>
                      ) : (
                        <span className="text-faint">no pass since the API started</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>

          {/* ------------------------------------------------------- summary */}
          <section className="space-y-2">
            <SectionTitle right={<span className="text-[11px] text-faint">last {data.days} days · as of {fmtTime(data.at)}</span>}>Results</SectionTitle>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <MetricCard label="Closed paper trades" value={data.summary.all.trades} sub={`${data.summary.long.trades} long · ${data.summary.short.trades} short`} />
              <MetricCard label="Win rate" value={rate(data.summary.all)} sub={`${data.summary.all.wins} won · ${data.summary.all.losses} lost${data.summary.all.scratches ? ` · ${data.summary.all.scratches} flat` : ''}`} />
              <MetricCard label="Net paper P&L" value={<span className={pnlClass(data.summary.all.netPnl)}>{money(data.summary.all.netPnl)}</span>} sub={`charges ${money(data.summary.all.charges)}`} />
              <MetricCard label="Average R" value={avgR(data.summary.all)} sub="P&L over the planned risk" />
              <MetricCard label="Open now" value={data.open.length} sub="paper positions" />
            </div>
            {!data.summary.enoughToJudge && (
              <p className="text-[11.5px] text-amber" data-testid="paper-book-sample-note">
                Too few trades to judge: {data.summary.all.trades} of the {data.summary.minTrades} closed trades needed before any check&apos;s split is treated as evidence.
              </p>
            )}
            {data.truncated && <p className="text-[11.5px] text-amber">Only the newest 2,000 closed trades in this window are counted.</p>}
          </section>

          {/* -------------------------------------------------- open positions */}
          <Panel title="Open paper positions" subtitle="Managed every 2 seconds by the shared position manager: stop, target, 15:10 square-off, and exit when the record is invalidated.">
            {data.open.length === 0 ? (
              <Empty>No open zone positions.</Empty>
            ) : (
              <Table head={<><Th>Symbol</Th><Th>Side</Th><Th>Qty</Th><Th>Entry</Th><Th>Stop</Th><Th>Target</Th><Th>Last</Th><Th>Unrealized</Th><Th>Opened</Th><Th>Evidence record</Th><Th /></>}>
                {data.open.map((p) => (
                  <tr key={p.positionId}>
                    <Td className="font-medium">{p.symbol}</Td>
                    <Td><Pill tone={p.side === 'long' ? 'good' : 'bad'}>{p.side}</Pill>{p.state !== 'OPEN' && <span className="ml-1"><Pill tone="warn">{p.state.toLowerCase()}</Pill></span>}<RecoveryPills ids={p.recovery} /></Td>
                    <Td className="num">{p.quantity}</Td>
                    <Td className="num">{price(p.entryPrice)}</Td>
                    <Td className="num">{price(p.stopPrice)}</Td>
                    <Td className="num">{price(p.targetPrice)}</Td>
                    <Td className="num" title={p.lastPriceAt ? `read ${ago(p.lastPriceAt)}` : 'no price read yet'}>{price(p.lastPrice)}</Td>
                    <Td className={`num ${pnlClass(p.unrealizedPnl)}`}>{money(p.unrealizedPnl)}</Td>
                    <Td>{fmtTime(p.entryAt)}</Td>
                    <Td className="max-w-[280px] truncate" title={p.record.newestSummary ?? undefined}>
                      entry #{p.record.seqAtEntry ?? '—'}
                      {p.record.newestSeq != null && p.record.newestSeq !== p.record.seqAtEntry ? ` → now #${p.record.newestSeq}` : ''}
                      {p.record.newestState && <span className="ml-1"><Pill tone={p.record.newestState === 'invalidated' ? 'bad' : 'info'}>{p.record.newestState.replace(/_/g, ' ')}</Pill></span>}
                    </Td>
                    <Td><TraceButton onClick={() => setTraceId(p.intentId)} /></Td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>

          {/* -------------------------------------------------------- recovery */}
          <Panel
            title="Recovery"
            subtitle="What orphan recovery did: orders that filled while the agent's own follow-up write failed, MIS positions with no managed owner, and positions still open after their session (the API was down at square-off). Read from the evaluation ledger."
          >
            <div data-testid="paper-book-recovery" className="space-y-3">
              {data.recovery.counts.length === 0 ? (
                <Empty>No recovery in this window: every agent order had its managed position, and nothing outlived its session.</Empty>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    {data.recovery.counts.map((c) => (
                      <span key={c.checkId} data-testid={`paper-book-recovery-${c.checkId}`}>
                        <Pill tone="warn">{c.count.toLocaleString()} · {c.label}</Pill>
                      </span>
                    ))}
                  </div>
                  <Table head={<><Th>When</Th><Th>Symbol</Th><Th>What recovery did</Th><Th>Detail</Th><Th /></>}>
                    {data.recovery.events.map((e, i) => (
                      <tr key={`${e.at}:${e.symbol}:${e.checkId}:${i}`}>
                        <Td title={new Date(e.at).toLocaleString()}>{fmtTime(e.at)} <span className="text-faint">{ago(e.at)}</span></Td>
                        <Td className="font-medium">{e.symbol}</Td>
                        <Td>{e.label}</Td>
                        <Td className="max-w-[420px] truncate" title={e.reason}>{e.reason}</Td>
                        <Td>{e.intentId ? <TraceButton onClick={() => setTraceId(e.intentId)} /> : null}</Td>
                      </tr>
                    ))}
                  </Table>
                </>
              )}
            </div>
          </Panel>

          {/* ------------------------------------------------------ per check */}
          <Panel
            title="Results per evidence check"
            subtitle="What each of the nine record checks said at entry, split by outcome. The four gating checks must pass for any entry, so they read pass on every trade."
          >
            <PerCheckTable rows={data.perCheck} />
          </Panel>

          {/* ------------------------------------------------------ per stock */}
          <Panel title="Results per stock">
            {data.perStock.length === 0 ? (
              <Empty>No closed zone trades in this window.</Empty>
            ) : (
              <Table head={<><Th>Symbol</Th><Th>Trades</Th><Th>Win rate</Th><Th>Avg R</Th><Th>Net P&amp;L</Th></>}>
                {data.perStock.map((s) => (
                  <tr key={s.symbol}>
                    <Td className="font-medium">{s.symbol}</Td>
                    <TallyCells t={s} />
                    <Td className={`num ${pnlClass(s.netPnl)}`}>{money(s.netPnl)}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>

          {/* --------------------------------------------------- closed trades */}
          <Panel title="Closed paper trades" subtitle={data.closedTotal > data.closed.length ? `Newest ${data.closed.length} of ${data.closedTotal}` : undefined}>
            {data.closed.length === 0 ? (
              <Empty>No closed zone trades in this window.</Empty>
            ) : (
              <Table head={<><Th>Closed</Th><Th>Symbol</Th><Th>Side</Th><Th>Qty</Th><Th>Entry</Th><Th>Exit</Th><Th>Planned stop</Th><Th>P&amp;L</Th><Th>R</Th><Th>Result</Th><Th>Exit reason</Th><Th>Held</Th><Th /></>}>
                {data.closed.map((c) => (
                  <tr key={c.intentId}>
                    <Td title={new Date(c.exitAt).toLocaleString()}>{fmtTime(c.exitAt)} <span className="text-faint">{ago(c.exitAt)}</span></Td>
                    <Td className="font-medium">{c.symbol}</Td>
                    <Td><Pill tone={c.side === 'long' ? 'good' : 'bad'}>{c.side}</Pill><RecoveryPills ids={c.recovery} /></Td>
                    <Td className="num">{c.quantity}</Td>
                    <Td className="num">{price(c.entryPrice)}</Td>
                    <Td className="num">{price(c.exitPrice)}</Td>
                    <Td className="num">{price(c.plannedStop)}</Td>
                    <Td className={`num ${pnlClass(c.realizedPnl)}`}>{money(c.realizedPnl)}</Td>
                    <Td className={`num ${pnlClass(c.rMultiple)}`}>{c.rMultiple == null ? '—' : `${c.rMultiple > 0 ? '+' : ''}${c.rMultiple.toFixed(2)}`}</Td>
                    <Td><Pill tone={c.result === 'WIN' ? 'good' : c.result === 'LOSS' ? 'bad' : 'neutral'}>{c.result}</Pill></Td>
                    <Td title={c.exitDetail ?? undefined}>{c.exitReason}</Td>
                    <Td className="num">{held(c.holdingSeconds)}</Td>
                    <Td><TraceButton onClick={() => setTraceId(c.intentId)} /></Td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>

          {/* -------------------------------------------------------- refusals */}
          <Panel title="Why it did not trade" subtitle="Every pass writes the evaluation ledger, including the quiet ones. Grouped by outcome and the check that stopped it.">
            {data.refusals.length === 0 ? (
              <Empty>No passes recorded in this window. The zone timer has not run, or no zone profile exists.</Empty>
            ) : (
              <Table head={<><Th>Outcome</Th><Th>Stopped by</Th><Th>Passes</Th><Th>Last</Th></>}>
                {data.refusals.map((r) => (
                  <tr key={`${r.outcome}:${r.checkId ?? ''}`}>
                    <Td><Pill tone={r.outcome === 'FILLED' || r.outcome === 'SUBMITTED' ? 'good' : r.outcome === 'WAIT' || r.outcome === 'MARKET_CLOSED' || r.outcome === 'DISABLED' ? 'neutral' : r.outcome === 'FAILED' ? 'bad' : 'warn'}>{r.outcome}</Pill></Td>
                    <Td>{r.label ?? <span className="text-faint">—</span>}</Td>
                    <Td className="num">{r.count.toLocaleString()}</Td>
                    <Td>{r.lastAt ? ago(r.lastAt) : '—'}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>
        </>
      )}

      {traceId && <TraceDrawer intentId={traceId} onClose={() => setTraceId(null)} />}
    </div>
  );
}

const RECOVERY_SHORT: Record<string, string> = {
  'orphan-adopted': 'recovered',
  'orphan-booked': 'recovered',
  'orphan-flattened': 'recovered, closed',
  'orphan-abandoned': 'recovered',
  'orphan-unowned': 'unowned, closed',
  'carried-over': 'carried overnight',
};

function RecoveryPills({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  const labels = ids.map((id) => RECOVERY_SHORT[id] ?? id).filter((l, i, all) => all.indexOf(l) === i);
  return (
    <>
      {labels.map((l) => (
        <span key={l} className="ml-1" data-testid="paper-book-recovery-flag">
          <Pill tone="warn">{l}</Pill>
        </span>
      ))}
    </>
  );
}

function TraceButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded border border-white/10 px-2 py-0.5 text-[11px] text-muted hover:text-white">
      Trace
    </button>
  );
}

function PerCheckTable({ rows }: { rows: ZoneCheckRow[] }) {
  return (
    <Table
      head={
        <>
          <Th>Check</Th>
          <Th>Pass: trades</Th><Th>win rate</Th><Th>avg R</Th>
          <Th>Fail: trades</Th><Th>win rate</Th><Th>avg R</Th>
          <Th>Not assessed</Th><Th>No record</Th>
        </>
      }
    >
      {rows.map((r) => (
        <tr key={r.key} data-testid={`paper-book-check-${r.key}`}>
          <Td>
            {r.label}
            {r.gating && <span className="ml-1"><Pill tone="info">gating</Pill></span>}
          </Td>
          <TallyCells t={r.pass} />
          <TallyCells t={r.fail} />
          <Td className="num">{r.notAssessed.trades}</Td>
          <Td className="num text-faint">{r.missing}</Td>
        </tr>
      ))}
    </Table>
  );
}

/** The execution trace for one zone trade: evidence record → decision → order → position → outcome. */
function TraceDrawer({ intentId, onClose }: { intentId: string; onClose: () => void }) {
  const [trace, setTrace] = useState<ExecutionTrace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>('evidence-record');

  const load = useCallback(async () => {
    try {
      setTrace(await admin.execution.trace(intentId));
    } catch (err) {
      setError((err as Error).message);
    }
  }, [intentId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <aside onClick={(e) => e.stopPropagation()} className="h-full w-full max-w-[720px] overflow-y-auto border-l border-white/10 bg-[#0b0e11] shadow-2xl">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-white/10 bg-[#0b0e11] px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold">Trade trace</h2>
            {trace && (
              <p className="mt-0.5 text-[11.5px] text-muted">
                {trace.contractSymbol} · {trace.profileName} · {trace.agent} · <Pill tone="info">{trace.environment}</Pill> <Pill tone="neutral">{trace.status}</Pill>
              </p>
            )}
          </div>
          <button onClick={onClose} className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-muted hover:text-white">Close</button>
        </header>
        {error && <p className="px-5 py-6 text-[12px] text-down">{error}</p>}
        {!trace && !error && <p className="px-5 py-6 text-[12px] text-muted">Loading…</p>}
        {trace && (
          <ol className="px-5 py-4">
            {trace.stages.map((stage) => {
              const hasDetail = stage.detail != null && Object.keys(stage.detail).length > 0;
              const isOpen = open === stage.id;
              return (
                <li key={stage.id} className={`border-l border-white/10 pb-4 pl-4 ${stage.present ? '' : 'opacity-55'}`}>
                  <button type="button" disabled={!hasDetail} onClick={() => setOpen(isOpen ? null : stage.id)} className="w-full text-left disabled:cursor-default">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[12.5px] font-medium">{stage.label}</span>
                      <span className="shrink-0 text-[10.5px] text-faint">{stage.at ? fmtTime(stage.at) : ''}</span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-muted">{stage.summary}</p>
                    {hasDetail && <span className="mt-1 inline-block text-[10.5px] text-faint">{isOpen ? '▾ hide detail' : '▸ show detail'}</span>}
                  </button>
                  {isOpen && hasDetail && (
                    <pre className="mt-2 max-h-[320px] overflow-auto rounded-md border border-white/[0.07] bg-black/40 p-3 text-[10.5px] leading-relaxed text-muted">
                      {JSON.stringify(stage.detail, null, 2)}
                    </pre>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </aside>
    </div>
  );
}
