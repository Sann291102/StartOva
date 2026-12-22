'use client';

import { useState } from 'react';
import { Card, CandleLoader, cn } from '@startova/ui';
import {
  compactIndian,
  sessionDate,
  signedIndian,
  strikeLabel,
  useOptionsPositioning,
  type LadderStrike,
  type OptionsPositioning,
  type PositioningSession,
} from '@/lib/research/options';
import { DataUnavailable } from './DataUnavailable';
import { EvidenceBadge } from './EvidenceBadge';

/**
 * Research → Options (Task 3D-2b).
 *
 * Shows the options positioning the server stores once a day after the NSE
 * close: put/call ratio, open interest by strike, max pain, and how the ratio
 * moved across sessions. It describes where option open interest sits; it does
 * not say what to trade or where price will go.
 *
 * Calls and puts are identities, not directions, so they wear two categorical
 * hues (blue, orange; validated for colour-blind separation on both card
 * surfaces), never the green/red this design system keeps for gains and losses.
 * Every chart has a table view.
 */

const VIZ_STYLE = `
.viz-options { --viz-call: #257de0; --viz-put: #f47230; }
[data-theme='dark'] .viz-options, [data-theme='high-contrast'] .viz-options { --viz-call: #338ced; --viz-put: #e76624; }
`;

export function OptionsPositioningPanel({ symbol }: { symbol: string }) {
  const q = useOptionsPositioning(symbol);

  return (
    <Card title="Options positioning" subtitle="· put/call ratio and open interest by strike, stored after each NSE close">
      <style>{VIZ_STYLE}</style>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-faint">
        <EvidenceBadge kind="verified" />
        <span>Open interest and volume as Dhan&rsquo;s option chain reported them after the close.</span>
        <EvidenceBadge kind="calculated" />
        <span>Put/call ratio and max pain, from those numbers. It shows where open interest sits, not what to trade.</span>
      </div>

      {q.isPending && (
        <div className="flex justify-center py-10">
          <CandleLoader size="sm" label={`Loading options positioning for ${symbol}`} />
        </div>
      )}
      {q.isError && (
        <DataUnavailable
          title="Options positioning unavailable"
          reason={q.error instanceof Error ? q.error.message : 'The options positioning request could not be completed.'}
        />
      )}
      {q.data && !q.data.available && <DataUnavailable title="Options positioning unavailable" reason={q.data.reason} />}
      {q.data?.available && <PositioningView data={q.data.data} />}
    </Card>
  );
}

export function PositioningView({ data }: { data: OptionsPositioning }) {
  const l = data.latest;
  const callChange = l.prevCallOi === null ? null : l.totalCallOi - l.prevCallOi;
  const putChange = l.prevPutOi === null ? null : l.totalPutOi - l.prevPutOi;
  const readAt = new Date(l.chainAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

  return (
    <div className="viz-options space-y-5" data-testid="research-options">
      <p className="text-xs text-muted" data-testid="options-as-of">
        Close of <b className="text-text">{sessionDate(l.tradingDate)}</b> · series expiring <b className="text-text">{sessionDate(l.expiry)}</b> ·{' '}
        {l.strikeCount} strikes · chain read {readAt} IST
      </p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="PCR (open interest)" value={l.pcrOi === null ? null : l.pcrOi.toFixed(2)} missing="no call open interest" testId="options-pcr-oi" />
        <Stat label="PCR (volume)" value={l.pcrVolume === null ? null : l.pcrVolume.toFixed(2)} missing="no call volume" testId="options-pcr-volume" />
        <Stat label="Max pain" value={l.maxPain === null ? null : strikeLabel(l.maxPain)} missing="no open interest" testId="options-max-pain" />
        <Stat label="Spot at the read" value={l.spot === null ? null : strikeLabel(l.spot)} missing="not in the chain" testId="options-spot" />
        <Stat
          label="Call open interest"
          value={compactIndian(l.totalCallOi)}
          detail={callChange === null ? 'no previous-session OI published' : `${signedIndian(callChange)} on the session`}
          swatch="call"
          testId="options-call-oi"
        />
        <Stat
          label="Put open interest"
          value={compactIndian(l.totalPutOi)}
          detail={putChange === null ? 'no previous-session OI published' : `${signedIndian(putChange)} on the session`}
          swatch="put"
          testId="options-put-oi"
        />
        <Stat label="Most call open interest" value={l.maxCallOiStrike === null ? null : strikeLabel(l.maxCallOiStrike)} missing="none" swatch="call" />
        <Stat label="Most put open interest" value={l.maxPutOiStrike === null ? null : strikeLabel(l.maxPutOiStrike)} missing="none" swatch="put" />
      </div>

      <StrikeLadder strikes={l.strikes} spot={l.spot} />
      <PcrHistory history={data.history} />
    </div>
  );
}

function Stat({
  label,
  value,
  missing,
  detail,
  swatch,
  testId,
}: {
  label: string;
  value: string | null;
  missing?: string;
  detail?: string;
  swatch?: 'call' | 'put';
  testId?: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-bg px-3 py-2" data-testid={testId}>
      <div className="flex items-center gap-1.5 text-[11px] text-faint">
        {swatch && <span aria-hidden className="h-2 w-2 rounded-sm" style={{ background: `var(--viz-${swatch})` }} />}
        {label}
      </div>
      {value === null ? (
        <div className="mt-0.5 text-xs text-faint" data-missing="true">
          Unavailable · {missing}
        </div>
      ) : (
        <div className="mt-0.5 font-mono text-base font-bold text-text">{value}</div>
      )}
      {detail && <div className="text-[11px] text-muted">{detail}</div>}
    </div>
  );
}

function ViewToggle({ table, onChange, label }: { table: boolean; onChange: (t: boolean) => void; label: string }) {
  return (
    <div role="group" aria-label={`${label} view`} className="flex gap-1 text-[11px]">
      {(['Chart', 'Table'] as const).map((v) => {
        const active = (v === 'Table') === table;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(v === 'Table')}
            className={cn('rounded px-2 py-0.5', active ? 'bg-accent-bg text-accent' : 'text-muted hover:bg-hover hover:text-text')}
          >
            {v}
          </button>
        );
      })}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex gap-3 text-[11px] text-muted">
      <span className="flex items-center gap-1">
        <span aria-hidden className="h-2 w-2 rounded-sm" style={{ background: 'var(--viz-call)' }} /> Calls
      </span>
      <span className="flex items-center gap-1">
        <span aria-hidden className="h-2 w-2 rounded-sm" style={{ background: 'var(--viz-put)' }} /> Puts
      </span>
    </div>
  );
}

function change(n: number | null): string {
  return n === null ? 'not published' : signedIndian(n);
}

/** Open interest by strike: calls to the left of the strike, puts to the right, one shared scale. */
function StrikeLadder({ strikes, spot }: { strikes: LadderStrike[]; spot: number | null }) {
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<LadderStrike | null>(null);
  const max = Math.max(1, ...strikes.map((s) => Math.max(s.callOi, s.putOi)));
  const nearest = spot === null || strikes.length === 0 ? null : strikes.reduce((a, b) => (Math.abs(b.strike - spot) < Math.abs(a.strike - spot) ? b : a)).strike;

  return (
    <section aria-label="Open interest by strike">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-text">Open interest by strike</h3>
        <div className="flex items-center gap-3">
          <Legend />
          <ViewToggle table={table} onChange={setTable} label="Open interest by strike" />
        </div>
      </div>
      {strikes.length === 0 ? (
        <DataUnavailable title="No strikes stored" reason="The stored snapshot carries no strikes around spot." />
      ) : table ? (
        <div className="max-h-96 overflow-auto rounded-lg border border-border">
          <table className="w-full text-right font-mono text-xs" data-testid="options-strike-table">
            <thead className="sticky top-0 bg-card text-[11px] text-faint">
              <tr>
                <th className="px-2 py-1">Call OI</th>
                <th className="px-2 py-1">Change</th>
                <th className="px-2 py-1">Call vol</th>
                <th className="px-2 py-1 text-center">Strike</th>
                <th className="px-2 py-1">Put vol</th>
                <th className="px-2 py-1">Change</th>
                <th className="px-2 py-1">Put OI</th>
              </tr>
            </thead>
            <tbody>
              {strikes.map((s) => (
                <tr key={s.strike} className={cn('border-t border-border', s.strike === nearest && 'bg-accent-bg')}>
                  <td className="px-2 py-1 text-text">{compactIndian(s.callOi)}</td>
                  <td className="px-2 py-1 text-muted">{change(s.callOiChange)}</td>
                  <td className="px-2 py-1 text-muted">{compactIndian(s.callVolume)}</td>
                  <td className="px-2 py-1 text-center font-semibold text-text">{strikeLabel(s.strike)}</td>
                  <td className="px-2 py-1 text-muted">{compactIndian(s.putVolume)}</td>
                  <td className="px-2 py-1 text-muted">{change(s.putOiChange)}</td>
                  <td className="px-2 py-1 text-text">{compactIndian(s.putOi)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative" data-testid="options-strike-chart" onMouseLeave={() => setHover(null)}>
          <div className="space-y-[2px]">
            {strikes.map((s) => (
              <div
                key={s.strike}
                className={cn('relative grid grid-cols-[1fr_5.5rem_1fr] items-center rounded py-[1px] hover:bg-hover', s.strike === nearest && 'bg-accent-bg')}
                onMouseEnter={() => setHover(s)}
                data-strike={s.strike}
              >
                <div className="flex justify-end">
                  <div className="h-2.5 rounded-l" style={{ width: `${(s.callOi / max) * 100}%`, background: 'var(--viz-call)' }} />
                </div>
                <div className="text-center font-mono text-[11px] text-muted">
                  {strikeLabel(s.strike)}
                  {s.strike === nearest && <span className="ml-1 text-[9px] text-accent">spot</span>}
                </div>
                <div>
                  <div className="h-2.5 rounded-r" style={{ width: `${(s.putOi / max) * 100}%`, background: 'var(--viz-put)' }} />
                </div>
                {hover?.strike === s.strike && (
                  <div
                    role="tooltip"
                    className="pointer-events-none absolute right-0 top-full z-10 mt-1 rounded-lg border border-border2 bg-card px-3 py-2 font-mono text-[11px] text-text shadow-lg"
                    data-testid="options-strike-tooltip"
                  >
                    <div className="mb-1 font-sans font-semibold">Strike {strikeLabel(s.strike)}</div>
                    <div>Calls: {compactIndian(s.callOi)} OI ({change(s.callOiChange)}), vol {compactIndian(s.callVolume)}</div>
                    <div>Puts: {compactIndian(s.putOi)} OI ({change(s.putOiChange)}), vol {compactIndian(s.putVolume)}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-faint">The {strikes.length} strikes nearest spot at the read; totals above cover the whole chain.</p>
        </div>
      )}
    </section>
  );
}

const W = 600;
const H = 160;
const PAD = { l: 36, r: 12, t: 10, b: 22 };

/** The put/call ratio by OI across the stored sessions; a gap where a session had none. */
function PcrHistory({ history }: { history: PositioningSession[] }) {
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const values = history.map((h) => h.pcrOi).filter((v): v is number => v !== null);

  return (
    <section aria-label="Put/call ratio by session">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-text">Put/call ratio (open interest), by session</h3>
        {history.length > 1 && <ViewToggle table={table} onChange={setTable} label="Put/call ratio" />}
      </div>
      {history.length < 2 || values.length < 2 ? (
        <p className="rounded-lg border border-dashed border-border2 px-3 py-3 text-xs text-faint" data-testid="options-history-short">
          {history.length} session stored. History builds by one session each trading day, so the line appears from the second.
        </p>
      ) : table ? (
        <table className="w-full text-right font-mono text-xs" data-testid="options-history-table">
          <thead className="text-[11px] text-faint">
            <tr>
              <th className="px-2 py-1 text-left">Session</th>
              <th className="px-2 py-1">Series</th>
              <th className="px-2 py-1">PCR (OI)</th>
              <th className="px-2 py-1">PCR (vol)</th>
              <th className="px-2 py-1">Max pain</th>
            </tr>
          </thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.tradingDate} className="border-t border-border">
                <td className="px-2 py-1 text-left text-text">{sessionDate(h.tradingDate)}</td>
                <td className="px-2 py-1 text-muted">{sessionDate(h.expiry)}</td>
                <td className="px-2 py-1 text-text">{h.pcrOi === null ? 'Unavailable' : h.pcrOi.toFixed(2)}</td>
                <td className="px-2 py-1 text-muted">{h.pcrVolume === null ? 'Unavailable' : h.pcrVolume.toFixed(2)}</td>
                <td className="px-2 py-1 text-muted">{h.maxPain === null ? 'Unavailable' : strikeLabel(h.maxPain)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <PcrLine history={history} values={values} hover={hover} onHover={setHover} />
      )}
    </section>
  );
}

function PcrLine({
  history,
  values,
  hover,
  onHover,
}: {
  history: PositioningSession[];
  values: number[];
  hover: number | null;
  onHover: (i: number | null) => void;
}) {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  // Axis padding only: a flat series still gets a visible band around its value.
  const span = hi > lo ? hi - lo : 0.1;
  const min = Math.max(0, lo - span * 0.15);
  const max = hi + span * 0.15;
  const x = (i: number) => PAD.l + (i * (W - PAD.l - PAD.r)) / Math.max(1, history.length - 1);
  const y = (v: number) => PAD.t + (1 - (v - min) / (max - min)) * (H - PAD.t - PAD.b);

  // Segments break at a missing session and at a change of series, where the ratio jumps for a reason other than positioning.
  const segments: Array<Array<[number, number]>> = [];
  let cur: Array<[number, number]> = [];
  history.forEach((h, i) => {
    const rolled = i > 0 && history[i - 1].expiry !== h.expiry;
    if (h.pcrOi === null || rolled) {
      if (cur.length) segments.push(cur);
      cur = [];
    }
    if (h.pcrOi !== null) cur.push([x(i), y(h.pcrOi)]);
  });
  if (cur.length) segments.push(cur);
  const ticks = [min, (min + max) / 2, max];
  const rolls = history.map((h, i) => (i > 0 && history[i - 1].expiry !== h.expiry ? i : -1)).filter((i) => i > 0);
  const h = hover === null ? null : history[hover];

  return (
    <div className="relative" data-testid="options-history-chart">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full" role="img" aria-label="Put/call ratio by open interest for each stored session">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={PAD.l - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="var(--faint)">
              {t.toFixed(2)}
            </text>
          </g>
        ))}
        {rolls.map((i) => (
          <line key={i} x1={x(i) - (x(1) - x(0)) / 2} x2={x(i) - (x(1) - x(0)) / 2} y1={PAD.t} y2={H - PAD.b} stroke="var(--border2)" strokeDasharray="3 3" />
        ))}
        {segments.map((seg, k) => (
          <polyline key={k} points={seg.map(([a, b]) => `${a},${b}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" />
        ))}
        {history.map((s, i) =>
          s.pcrOi === null ? null : (
            <circle key={s.tradingDate} cx={x(i)} cy={y(s.pcrOi)} r={hover === i ? 5 : 4} fill="var(--accent)" stroke="var(--card)" strokeWidth={2} />
          ),
        )}
        <text x={PAD.l} y={H - 6} fontSize={10} fill="var(--faint)">
          {sessionDate(history[0].tradingDate)}
        </text>
        <text x={W - PAD.r} y={H - 6} fontSize={10} fill="var(--faint)" textAnchor="end">
          {sessionDate(history[history.length - 1].tradingDate)}
        </text>
        {history.map((s, i) => (
          <rect
            key={`hit-${s.tradingDate}`}
            x={x(i) - (W - PAD.l - PAD.r) / Math.max(1, history.length - 1) / 2}
            y={0}
            width={(W - PAD.l - PAD.r) / Math.max(1, history.length - 1)}
            height={H}
            fill="transparent"
            onMouseEnter={() => onHover(i)}
            onMouseLeave={() => onHover(null)}
          />
        ))}
      </svg>
      {h && (
        <div role="tooltip" className="pointer-events-none absolute right-0 top-0 rounded-lg border border-border2 bg-card px-3 py-2 font-mono text-[11px] text-text shadow-lg">
          <div className="font-sans font-semibold">{sessionDate(h.tradingDate)}</div>
          <div>PCR (OI) {h.pcrOi === null ? 'unavailable' : h.pcrOi.toFixed(2)}</div>
          <div className="text-muted">series {sessionDate(h.expiry)}</div>
        </div>
      )}
      {rolls.length > 0 && <p className="mt-1 text-[11px] text-faint">Dashed lines mark a change of series; the line breaks there.</p>}
    </div>
  );
}
