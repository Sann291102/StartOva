'use client';

import { useMemo, useState } from 'react';
import { VelaChartView } from '@/components/charts/vela/VelaChartView';
import { useCandles } from '@/lib/hooks/useCandles';
import { useChartEvents } from '@/lib/intelligence/api';
import {
  CHART_UNAVAILABLE_TEXT,
  DEFAULT_HIDDEN,
  EVENT_KINDS,
  closedOnly,
  eventCounts,
  eventMarkers,
  type ChartEventKind,
} from '@/lib/intelligence/chart';
import { Badge, INTEL, Panel, Unavailable, fmtDateIst, fmtTimeIst } from './ui';

/** Events listed under the chart, newest first. The canvas markers are not readable by a screen reader; this list is. */
const LISTED_EVENTS = 12;

/**
 * Milestone 5: the chart workspace.
 *
 * The symbol the evidence panel shows, on StartOva's own chart, with a marker
 * on each closed 5-minute candle where the structure engine saw something
 * happen (owner decision, 2026-12-20). It draws no box, line, level or VWAP:
 * zone edges stay on the server for customers. Candles come from the same
 * feed route the trade chart uses; the forming candle is left off.
 */
export function ChartWorkspace({ symbol, now }: { symbol: string | null; now: number }) {
  const [hidden, setHidden] = useState<ReadonlySet<ChartEventKind>>(DEFAULT_HIDDEN);
  const candlesQ = useCandles(symbol ?? '', '5m', 5);
  const eventsQ = useChartEvents(symbol);

  // Re-filtered on the screen's 5 s clock, so a candle that closes drops in without a refetch.
  const candles = useMemo(() => closedOnly(candlesQ.candles, now), [candlesQ.candles, now]);
  const ok = eventsQ.data?.status === 'ok' ? eventsQ.data : null;
  const events = useMemo(() => ok?.events ?? [], [ok]);
  const markers = useMemo(() => eventMarkers(events, candles, hidden), [events, candles, hidden]);
  const counts = useMemo(() => eventCounts(events), [events]);
  const listed = useMemo(() => [...events].reverse().slice(0, LISTED_EVENTS), [events]);

  const toggle = (kind: ChartEventKind) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });

  return (
    <div id="intel-chart" className="scroll-mt-4">
      <Panel
        title={symbol ? `Chart workspace · ${symbol}` : 'Chart workspace'}
        testId="intel-chart-workspace"
        aside={
          <div className="flex items-center gap-1.5">
            <Badge tone="cyan">5m · closed candles</Badge>
            {ok?.stale && (
              <Badge tone="amber" testId="intel-chart-stale">
                Markers stale since {fmtTimeIst(new Date(Date.parse(ok.lastClosedAt) + 5 * 60_000), false)} IST
              </Badge>
            )}
          </div>
        }
      >
        {!symbol ? (
          <p className="text-[12.5px] text-slate-400" data-testid="intel-chart-empty">
            Open a row on either board to chart it here.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="relative min-h-[320px] overflow-hidden rounded-xl border border-white/[0.06] bg-[#060A14]">
              {candlesQ.status === 'loading' && (
                <div className="flex h-[320px] items-center justify-center text-[12px] text-slate-500" data-testid="intel-chart-loading">
                  Loading closed 5-minute candles…
                </div>
              )}
              {candlesQ.status === 'unavailable' && (
                <div className="p-3" data-testid="intel-chart-candles-unavailable">
                  <Unavailable what={candlesQ.reason === 'no-history' ? `Candle history for ${symbol}` : 'The candle feed'} />
                </div>
              )}
              {candlesQ.status === 'live' && candles.length > 0 && (
                <VelaChartView
                  candles={candles}
                  markers={markers}
                  height={320}
                  intervalMinutes={5}
                  fitKey={`${symbol}|5m`}
                  symbol={symbol}
                  showDrawingToolbar={false}
                  showIndicatorBar={false}
                  aria-label={`${symbol} closed 5-minute candles with structure markers`}
                />
              )}
              {candlesQ.status === 'live' && candles.length === 0 && (
                <p className="p-4 text-[12px] text-slate-400">No closed 5-minute candle yet for {symbol}.</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5" data-testid="intel-chart-legend" aria-label="Show or hide marker kinds">
              {EVENT_KINDS.map((k) => {
                const on = !hidden.has(k.kind);
                return (
                  <button
                    key={k.kind}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(k.kind)}
                    data-testid={`intel-chart-kind-${k.kind}`}
                    className={`rounded-md border px-2 py-1 text-[11px] ${on ? 'border-[#39DCEB]/40 bg-[#39DCEB]/10 text-[#9EF2F9]' : 'border-white/10 text-slate-500'}`}
                  >
                    {k.name} <span className={INTEL.mono}>{counts[k.kind]}</span>
                  </button>
                );
              })}
            </div>

            {eventsQ.isError && <Unavailable what="Structure markers" />}
            {eventsQ.data?.status === 'unavailable' && (
              <p className="text-[12px] text-amber-200" data-testid="intel-chart-events-unavailable">
                {CHART_UNAVAILABLE_TEXT[eventsQ.data.reason]}
              </p>
            )}

            {ok && (
              <div data-testid="intel-chart-events">
                <h3 className={INTEL.label}>What the engine saw, newest first</h3>
                {listed.length === 0 ? (
                  <p className="mt-1 text-[12px] text-slate-500">No structure events in the last two sessions.</p>
                ) : (
                  <ul className="mt-1 space-y-0.5 text-[12px] text-slate-300">
                    {/* Two zones on one side can both see a retest on the same candle: the
                        event is the same time, kind and side, so the position keeps keys unique. */}
                    {listed.map((e, i) => (
                      <li key={`${e.at}|${e.kind}|${e.side}|${i}`} data-testid="intel-chart-event">
                        <span className={`text-slate-500 ${INTEL.mono}`}>
                          {fmtDateIst(new Date(e.at))} {fmtTimeIst(e.at, false)}
                        </span>{' '}
                        · {e.label}
                      </li>
                    ))}
                  </ul>
                )}
                <p className={`mt-1 text-[10px] text-slate-500 ${INTEL.mono}`}>
                  Last closed candle {fmtTimeIst(ok.lastClosedAt, false)} IST · scanned {fmtTimeIst(ok.scannedAt)} IST · {ok.rulesVersion}
                </p>
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              Markers show what StartOva&apos;s structure engine saw on closed candles. No zone, level or line is drawn: StartOva describes how the
              market is structured, never what to trade.
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}
