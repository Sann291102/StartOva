'use client';

import { admin, type IntelligenceOps, type IntelligenceOpsRun } from '@/lib/api';
import { Empty, MetricCard, Panel, Pill, SectionTitle, Table, Td, Th, ago, fmtMs, fmtNum, fmtTime, usePolling } from '@/components/ui';

/**
 * Intelligence Operations (PR E), owner and admins only.
 *
 * Is StartOva Intelligence running: its switches, the structure scan, the
 * agents' passes with their timings, live push on this API copy, and the
 * customers' pins. Below that, what is left of the retired customer Sentinel
 * workspace (PR D): its rows counted, never changed, and what the carry-over
 * script would still pin if it ran now.
 *
 * Read only. Nothing here starts, stops or writes anything. Unknown values
 * show as "—" or "never", never as zero.
 */

function runTone(status: string): 'good' | 'warn' | 'bad' | 'neutral' | 'info' {
  if (status === 'ok') return 'good';
  if (status === 'running') return 'info';
  if (status === 'credential') return 'warn';
  if (status === 'error') return 'bad';
  return 'neutral';
}

function SwitchCard({ label, on, onText, offText, detail }: { label: string; on: boolean; onText: string; offText: string; detail: string }) {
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

function outcomeText(r: IntelligenceOpsRun): string {
  if (!r.outcome) return '—';
  const o = r.outcome;
  return `${o.setups} setups · ${o.ready} ready · ${o.retesting} retesting · ${o.waiting} waiting · ${o.invalidated} invalidated`;
}

export default function IntelligenceOpsPage() {
  const { data, error, loading } = usePolling<IntelligenceOps>(() => admin.intelligenceOps(), [], 30_000);

  return (
    <div className="space-y-6" data-testid="intelligence-ops">
      <div>
        <h1 className="text-lg font-semibold">Intelligence Operations</h1>
        <p className="mt-1 max-w-3xl text-sm text-faint">
          How StartOva Intelligence is running, and what is left of the retired customer Sentinel workspace. Read only:
          nothing on this page starts, stops or changes anything. Owner and admins only.
        </p>
      </div>

      {error && <p className="rounded-lg border border-down/30 bg-down/10 px-3 py-2 text-[12px] text-down">Could not load Intelligence operations: {error}</p>}
      {loading && !data && <p className="text-[12px] text-muted">Loading…</p>}

      {data && (
        <>
          <section className="space-y-2">
            <SectionTitle right={<span className="text-[11px] text-faint">as of {fmtTime(data.generatedAt)}</span>}>Switches</SectionTitle>
            <div className="grid gap-2 sm:grid-cols-3" data-testid="intelligence-ops-switches">
              <SwitchCard
                label="Structure scan"
                on={data.switches.structureScan}
                onText="on"
                offText="off"
                detail="WORKSTATION_STRUCTURE_SCAN=on runs the scan and the agents' pass on every closed 5-minute candle."
              />
              <SwitchCard
                label="Live market display"
                on={data.switches.marketDisplay}
                onText="on"
                offText="off"
                detail="Whether the Intelligence screen shows the live market boards."
              />
              <SwitchCard
                label="Customer Sentinel workspace"
                on={data.switches.customerSentinel === 'on'}
                onText="on (rolled back)"
                offText="retired"
                detail="SENTINEL_CUSTOMER_SURFACE. Unset means retired: customers use Intelligence, the old routes answer 410 and the watch sweep does not run. 'on' is the rollback."
              />
            </div>
          </section>

          <section className="space-y-2">
            <SectionTitle>Scan and agents&rsquo; passes</SectionTitle>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="intelligence-ops-metrics">
              <MetricCard label="Symbols scanned" value={fmtNum(data.scan.symbols)} sub={`newest ${ago(data.scan.newestScanAt)}`} accent="violet" />
              <MetricCard
                label="Passes, last 24 h"
                value={fmtNum(data.runs.last24h.total)}
                sub={`${data.runs.last24h.ok} ok · ${data.runs.last24h.error} error · ${data.runs.last24h.credential} login`}
                tone={data.runs.last24h.error > 0 ? 'warn' : 'neutral'}
                accent="purple"
              />
              <MetricCard label="Median pass time" value={fmtMs(data.runs.medianDurationMs)} sub={`ok passes · last ok ${ago(data.runs.lastOkAt)}`} accent="green" />
              <MetricCard label="Live push streams" value={fmtNum(data.livePush.subscribersThisReplica)} sub="on this API copy" accent="slate" />
            </div>
            <p className="text-[11px] text-faint">{data.livePush.note}</p>
          </section>

          <Panel title="Recent passes" subtitle="Newest first. Times in your browser's time zone.">
            {data.runs.recent.length === 0 ? (
              <Empty>No passes recorded yet. The scan writes one per closed 5-minute candle while it is on.</Empty>
            ) : (
              <Table
                head={
                  <>
                    <Th>Started</Th>
                    <Th>Status</Th>
                    <Th>Trigger</Th>
                    <Th>Market</Th>
                    <Th className="text-right">Took</Th>
                    <Th className="text-right">Decisions</Th>
                    <Th>Outcome</Th>
                  </>
                }
              >
                {data.runs.recent.map((r) => (
                  <tr key={r.runId} data-testid="intelligence-ops-run">
                    <Td title={r.startedAt}>{fmtTime(r.startedAt)} <span className="text-faint">({ago(r.startedAt)})</span></Td>
                    <Td>
                      <Pill tone={runTone(r.status)}>{r.status}</Pill>
                      {r.stage && <span className="ml-1 text-[10.5px] text-faint">{r.stage}</span>}
                    </Td>
                    <Td>{r.trigger}</Td>
                    <Td>{r.marketOpen ? 'open' : 'closed'}</Td>
                    <Td className="num text-right">{fmtMs(r.durationMs)}</Td>
                    <Td className="num text-right">{r.decisions == null ? '—' : r.decisions}</Td>
                    <Td className="text-[11px] text-muted">{outcomeText(r)}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>

          <section className="space-y-2">
            <SectionTitle>Customer pins (&ldquo;My watch&rdquo;)</SectionTitle>
            <div className="grid gap-3 sm:grid-cols-2">
              <MetricCard label="Pins" value={fmtNum(data.pins.total)} accent="violet" />
              <MetricCard label="Customers with pins" value={fmtNum(data.pins.customers)} accent="violet" />
            </div>
          </section>

          <Panel title="Retired customer Sentinel workspace" subtitle={data.sentinelRetirement.note}>
            <div className="space-y-4 p-4" data-testid="intelligence-ops-retirement">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard label="Watches" value={fmtNum(data.sentinelRetirement.legacyRows.watchSessions)} accent="slate" />
                <MetricCard label="Journal entries" value={fmtNum(data.sentinelRetirement.legacyRows.journalEntries)} accent="slate" />
                <MetricCard label="Strategies" value={fmtNum(data.sentinelRetirement.legacyRows.userStrategies)} accent="slate" />
                <MetricCard
                  label="Watch observations"
                  value={`~${fmtNum(data.sentinelRetirement.legacyRows.watchObservationsApprox)}`}
                  sub={`newest ${ago(data.sentinelRetirement.lastWatchObservationAt)}`}
                  accent="slate"
                />
              </div>
              <p className="text-[11px] text-faint">
                Watch observations are the planner&rsquo;s estimate, not a full count. While the workspace is retired the newest one
                should stop moving: the watch sweep does not run.
              </p>

              <div data-testid="intelligence-ops-carry-over">
                <h3 className="text-[12px] font-semibold">Carry-over preview</h3>
                <p className="mt-1 text-[11.5px] text-muted">
                  What <code className="text-[11px]">services/api/scripts/sentinel-carry-over.ts --apply</code> would add now. The script is
                  run by hand; this page only counts.
                </p>
                <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <MetricCard
                    label="Pins still to add"
                    value={fmtNum(data.sentinelRetirement.carryOver.toPin)}
                    sub={`for ${data.sentinelRetirement.carryOver.customersToPin} of ${data.sentinelRetirement.carryOver.customers} customers`}
                    tone={data.sentinelRetirement.carryOver.toPin > 0 ? 'warn' : 'neutral'}
                    accent="amber"
                  />
                  <MetricCard label="Already pinned" value={fmtNum(data.sentinelRetirement.carryOver.skipped.already_pinned)} accent="green" />
                  <MetricCard
                    label="Left as they are"
                    value={fmtNum(
                      data.sentinelRetirement.carryOver.skipped.not_scanned +
                        data.sentinelRetirement.carryOver.skipped.invalid_symbol +
                        data.sentinelRetirement.carryOver.skipped.pin_limit,
                    )}
                    sub={`${data.sentinelRetirement.carryOver.skipped.not_scanned} not scanned · ${data.sentinelRetirement.carryOver.skipped.invalid_symbol} odd symbol · ${data.sentinelRetirement.carryOver.skipped.pin_limit} over the limit`}
                    accent="slate"
                  />
                </div>
                {data.sentinelRetirement.carryOver.truncated && (
                  <p className="mt-2 text-[11px] text-amber">
                    Only the newest {fmtNum(data.sentinelRetirement.carryOver.watchesRead)} watches were read; the script reads them all.
                  </p>
                )}
              </div>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
