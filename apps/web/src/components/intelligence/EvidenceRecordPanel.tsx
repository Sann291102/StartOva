'use client';

import { useState } from 'react';
import { usePins, useTogglePin, useEvidence, type EvidenceSide, type RecordCheck } from '@/lib/intelligence/api';
import { CHECK_MARK, EVIDENCE_DISCLAIMER, RECORD_STEPS, preferredSide, stateColor, tallyText, type BoardSide } from '@/lib/intelligence/model';
import { Badge, INTEL, Panel, Unavailable, fmtTimeIst } from './ui';

/**
 * Milestone 4: the evidence record for one symbol (owner decision O-A,
 * "evidence only"). It replaces the prototype's decision aside.
 *
 * It shows how price is structured around one zone and how that has changed,
 * as an append-only record. It shows no price, level, size, ratio or
 * instruction, and no paper trade. The only controls are Pin to my watch and
 * Open the 5m chart (M4 spec).
 */
export function EvidenceRecordPanel({
  symbol,
  side: wantedSide,
  onSide,
  onSymbol,
  chartHref = '#intel-chart',
  chartLabel = 'Open the 5m chart',
}: {
  symbol: string | null;
  side: BoardSide | null;
  onSide: (side: BoardSide) => void;
  onSymbol: (symbol: string) => void;
  /** Where "Open the 5m chart" goes: the chart on the Intelligence screen, or (from Research) that screen itself. */
  chartHref?: string;
  chartLabel?: string;
}) {
  const q = useEvidence(symbol);
  const pinsQ = usePins();
  const toggle = useTogglePin();
  const [pinError, setPinError] = useState<string | null>(null);

  const pinned = !!symbol && !!pinsQ.data?.pins.some((p) => p.symbol === symbol);
  const title = (
    <span data-testid="intel-evidence-title">
      Evidence record{symbol ? <span className="text-slate-400"> · {symbol}</span> : null}
    </span>
  );

  if (!symbol) {
    return (
      <Panel title={title} testId="intel-evidence">
        <p className="text-[12.5px] text-slate-400">Open a row on either strength board to see its evidence record.</p>
        <PinnedList pins={pinsQ.data?.pins ?? []} current={null} onSymbol={onSymbol} />
        <Disclaimer />
      </Panel>
    );
  }

  const data = q.data;
  if (q.isError && !data) {
    return (
      <Panel title={title} testId="intel-evidence">
        <Unavailable what="The evidence record" />
        <Disclaimer />
      </Panel>
    );
  }
  if (!data) {
    return (
      <Panel title={title} testId="intel-evidence">
        <p className="text-[12px] text-slate-500">Loading the record…</p>
      </Panel>
    );
  }
  if (data.status === 'disabled') {
    return (
      <Panel title={title} testId="intel-evidence">
        <p className="text-[12.5px] text-slate-400" data-testid="intel-evidence-disabled">
          Market intelligence is switched off on this deployment until data-display rights are confirmed.
        </p>
        <Disclaimer />
      </Panel>
    );
  }

  const side = preferredSide(data.sides, wantedSide);
  const s = data.sides[side];
  const f = data.freshness;

  return (
    <Panel
      title={title}
      testId="intel-evidence"
      aside={
        <div className="flex gap-1" role="tablist" aria-label="Side">
          {(['bull', 'bear'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={side === k}
              data-testid={`intel-evidence-side-${k}`}
              onClick={() => onSide(k)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
                side === k
                  ? k === 'bull'
                    ? 'border-[#2FD68B]/45 bg-[#2FD68B]/10 text-[#7CF0B8]'
                    : 'border-[#FF5470]/45 bg-[#FF5470]/10 text-[#FF9AAB]'
                  : 'border-white/10 text-slate-500 hover:text-slate-300'
              }`}
            >
              {k === 'bull' ? 'Bullish side' : 'Bearish side'}
            </button>
          ))}
        </div>
      }
    >
      <div className="space-y-4" data-testid="intel-evidence-body" data-side={side} data-status={s.status} data-state={s.status === 'none' ? 'none' : s.state}>
        {/* State badge, side, tally, freshness */}
        <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
          {s.status === 'none' ? (
            <Badge tone="muted" testId="intel-evidence-state">
              No record
            </Badge>
          ) : (
            <span
              data-testid="intel-evidence-state"
              className="inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em]"
              style={{ color: stateColor(s.state), borderColor: `${stateColor(s.state)}66`, background: `${stateColor(s.state)}14` }}
            >
              {s.stateLabel}
            </span>
          )}
          <span className={side === 'bull' ? 'text-[#7CF0B8]' : 'text-[#FF9AAB]'}>{side === 'bull' ? 'Bullish structure' : 'Bearish structure'}</span>
          {s.status !== 'none' && (
            <span className="text-slate-400" data-testid="intel-evidence-tally">
              {tallyText(s.tally)}
            </span>
          )}
          <span className={`${INTEL.mono} ${f.stale ? 'text-amber-200' : 'text-slate-500'}`} data-testid="intel-evidence-freshness">
            {f.stale && f.staleSince
              ? `Stale since ${f.staleSince} IST`
              : f.lastCandleAt
                ? `Last closed candle ${fmtTimeIst(new Date(Date.parse(f.lastCandleAt)), false)} IST`
                : 'Not scanned yet'}
          </span>
          {s.status === 'live' && (
            <Badge tone="muted" testId="intel-evidence-unrecorded">
              From the latest scan, not recorded
            </Badge>
          )}
        </div>

        {s.status === 'none' ? (
          <p className="rounded-xl border border-dashed border-white/10 p-3 text-[12.5px] text-slate-400" data-testid="intel-evidence-none">
            {s.note}
          </p>
        ) : (
          <RecordBody s={s} />
        )}

        {/* Market context */}
        <section data-testid="intel-evidence-context">
          <h3 className={INTEL.label}>Market context</h3>
          {data.context.available && data.context.breadth && data.context.board ? (
            <ul className="mt-1 space-y-0.5 text-[12px] text-slate-300">
              <li>
                Breadth: {data.context.breadth.label} ({data.context.breadth.advancing} advancing, {data.context.breadth.declining} declining)
              </li>
              <li>
                Bullish Strength board:{' '}
                {data.context.board.bull === null ? `not in the top ${data.context.board.size}` : `rank ${data.context.board.bull} of ${data.context.board.size}`} · Bearish
                Strength board:{' '}
                {data.context.board.bear === null ? `not in the top ${data.context.board.size}` : `rank ${data.context.board.bear} of ${data.context.board.size}`}
              </li>
              {!data.context.sessionLive && <li className="text-slate-500">The market is closed; this is the last session.</li>}
            </ul>
          ) : (
            <p className="mt-1 text-[12px] text-slate-500">The live feed is unavailable, so there is no market context right now.</p>
          )}
        </section>

        {/* The only two controls */}
        <div className="flex flex-wrap items-center gap-2" data-testid="intel-evidence-actions">
          <button
            type="button"
            data-testid="intel-evidence-pin"
            aria-pressed={pinned}
            disabled={toggle.isPending || pinsQ.isLoading}
            onClick={() => {
              setPinError(null);
              toggle.mutate(
                { symbol, pinned },
                { onError: (err) => setPinError(err instanceof Error && /409|limit/i.test(err.message) ? 'You already have 20 pins. Unpin one first.' : 'Could not update your pins. Try again.') },
              );
            }}
            className="rounded-lg border border-[#9A86FF]/40 bg-[#9A86FF]/10 px-3 py-1.5 text-[12px] font-medium text-[#C9BEFF] hover:bg-[#9A86FF]/20 disabled:opacity-50"
          >
            {pinned ? 'Pinned to my watch · unpin' : 'Pin to my watch'}
          </button>
          {/* M4 spec: "Open the 5m chart scrolls to the chart on the same screen" (milestone 5). */}
          <a
            href={chartHref}
            data-testid="intel-evidence-chart"
            className="rounded-lg border border-white/15 px-3 py-1.5 text-[12px] font-medium text-slate-200 hover:bg-white/5"
            title="The chart workspace on this screen: this symbol's closed 5-minute candles, the ones this record was read from."
          >
            {chartLabel}
          </a>
          {pinError && (
            <span role="alert" className="text-[11.5px] text-orange-200">
              {pinError}
            </span>
          )}
        </div>
        <PinnedList pins={pinsQ.data?.pins ?? []} current={symbol} onSymbol={onSymbol} />

        <Disclaimer />
      </div>
    </Panel>
  );
}

function RecordBody({ s }: { s: Exclude<EvidenceSide, { status: 'none' }> }) {
  return (
    <>
      {/* The four steps */}
      <ol className="grid grid-cols-4 gap-1" data-testid="intel-evidence-steps" aria-label="Record steps">
        {RECORD_STEPS.map((step) => {
          const on = step.state === s.state;
          return (
            <li
              key={step.state}
              data-current={on}
              aria-current={on ? 'step' : undefined}
              className="rounded-md border px-1.5 py-1 text-center text-[10px] leading-tight"
              style={on ? { color: step.color, borderColor: `${step.color}80`, background: `${step.color}1a` } : { color: '#64748b', borderColor: 'rgba(255,255,255,0.08)' }}
            >
              {step.label}
            </li>
          );
        })}
      </ol>

      <section>
        <h3 className={INTEL.label}>What the research agents see</h3>
        <p className="mt-1 text-[13px] leading-snug text-slate-200" data-testid="intel-evidence-summary">
          {s.summary}
        </p>
      </section>

      <section>
        <h3 className={INTEL.label}>Checks</h3>
        <ul className="mt-1 space-y-1" data-testid="intel-evidence-checks">
          {s.checks.map((c) => (
            <CheckRow key={c.key} c={c} />
          ))}
        </ul>
      </section>

      <div className="grid gap-3 sm:grid-cols-2">
        <section data-testid="intel-evidence-move-on">
          <h3 className={INTEL.label}>Would move it on</h3>
          <TextList items={s.moveOn} empty="Nothing: this record is closed." />
        </section>
        <section data-testid="intel-evidence-invalidate">
          <h3 className={INTEL.label}>Would invalidate it</h3>
          <TextList items={s.invalidate} empty="Nothing: this record is closed." />
        </section>
      </div>

      <section>
        <h3 className={INTEL.label}>Record history</h3>
        {s.history.length === 0 ? (
          <p className="mt-1 text-[12px] text-slate-500" data-testid="intel-evidence-history-empty">
            Nothing recorded yet: no zone on this side, so the latest scan is shown as it is.
          </p>
        ) : (
          <ol className="mt-1 max-h-[220px] space-y-1 overflow-y-auto pr-1" data-testid="intel-evidence-history">
            {s.history.map((h) => (
              <li key={h.seq} className="flex items-baseline justify-between gap-2 text-[11.5px]" data-testid="intel-evidence-history-item">
                <span className="min-w-0">
                  <span className={`text-slate-500 ${INTEL.mono}`}>#{h.seq}</span>{' '}
                  <span style={{ color: stateColor(h.state) }}>{h.stateLabel}</span> <span className="text-slate-400">· {h.reasonLabel}</span>
                </span>
                <span className={`shrink-0 text-slate-500 ${INTEL.mono}`}>{fmtTimeIst(new Date(Date.parse(h.at)), false)}</span>
              </li>
            ))}
          </ol>
        )}
        {s.since && <p className={`mt-1 text-[10.5px] text-slate-500 ${INTEL.mono}`}>Record opened {fmtTimeIst(new Date(Date.parse(s.since)), false)} IST</p>}
      </section>
    </>
  );
}

function CheckRow({ c }: { c: RecordCheck }) {
  const m = CHECK_MARK[c.result];
  return (
    <li className="flex items-start gap-2 text-[12px]" data-testid="intel-evidence-check" data-key={c.key} data-result={c.result}>
      <span aria-label={m.label} title={m.label} className="w-3 shrink-0 text-center font-bold" style={{ color: m.color }}>
        {m.glyph}
      </span>
      <span className="min-w-0">
        <span className="text-slate-200">{c.label}</span>
        <span className="text-slate-500"> · {c.detail}</span>
      </span>
    </li>
  );
}

function TextList({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <p className="mt-1 text-[12px] text-slate-500">{empty}</p>;
  return (
    <ul className="mt-1 space-y-0.5 text-[12px] text-slate-300">
      {items.map((t) => (
        <li key={t}>· {t}</li>
      ))}
    </ul>
  );
}

function PinnedList({ pins, current, onSymbol }: { pins: { symbol: string }[]; current: string | null; onSymbol: (s: string) => void }) {
  if (pins.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="intel-evidence-pins">
      <span className={INTEL.label}>My watch</span>
      {pins.map((p) => (
        <button
          key={p.symbol}
          type="button"
          onClick={() => onSymbol(p.symbol)}
          className={`rounded-full border px-2 py-0.5 text-[10.5px] ${p.symbol === current ? 'border-[#9A86FF]/50 text-[#C9BEFF]' : 'border-white/10 text-slate-400 hover:text-slate-200'}`}
        >
          {p.symbol}
        </button>
      ))}
    </div>
  );
}

function Disclaimer() {
  return (
    <p className="border-t border-white/[0.06] pt-2 text-[10.5px] leading-snug text-slate-500" data-testid="intel-evidence-disclaimer">
      {EVIDENCE_DISCLAIMER}
    </p>
  );
}
