'use client';

import type { ChartAnnotation, ChartCandle } from '@/lib/learning-v2/types';

/** What the drawing needs: a synthetic illustration or a historical example. */
export interface ChartLike {
  synthetic: boolean;
  caption: string;
  candles: ChartCandle[];
  annotations: ChartAnnotation[];
  picks?: Array<{ index: number; label: string }>;
}

export type ChartVariant = 'illustration' | 'historical';

const BADGE: Record<ChartVariant, { text: string; fill: string; stroke: string; aria: string }> = {
  // Synthetic teaching chart.
  illustration: { text: 'Illustration', fill: 'var(--amber-bg)', stroke: 'var(--amber)', aria: 'Illustration' },
  // Real past candles, labelled with their dates and source beside the chart.
  historical: { text: 'Historical', fill: 'var(--bg)', stroke: 'var(--accent)', aria: 'Historical example' },
};

/**
 * Draws a Learning v2 chart: synthetic candles with zones, levels, markers,
 * spans and lettered picks. Every chart carries a visible "Illustration"
 * label and the server's note, and no price axis, so it can never be read as
 * market data. Pure SVG, no chart library.
 */

const W = 640;
const H = 260;
const PAD = { top: 30, right: 96, bottom: 20, left: 12 };

const TONE: Record<'support' | 'resistance' | 'neutral', { fill: string; stroke: string }> = {
  support: { fill: 'var(--candle-up)', stroke: 'var(--candle-up)' },
  resistance: { fill: 'var(--candle-down)', stroke: 'var(--candle-down)' },
  neutral: { fill: 'var(--accent)', stroke: 'var(--accent)' },
};

export function chartBounds(chart: ChartLike): { min: number; max: number } {
  const values: number[] = [];
  for (const c of chart.candles) values.push(c.h, c.l);
  for (const a of chart.annotations) {
    if (a.kind === 'zone') values.push(a.top, a.bottom);
    if (a.kind === 'level') values.push(a.price);
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = (max - min || 1) * 0.08;
  return { min: min - pad, max: max + pad };
}

/** Rough width of a 10px label, in viewBox units (no DOM measuring on the server). */
const labelWidth = (text: string) => text.length * 5.8 + 6;

/**
 * Stack marker labels into rows so neighbouring labels never overlap: each
 * label takes the lowest row on its side (above or below) whose labels it
 * does not touch horizontally. Pure, so it is unit-tested.
 */
export function layoutMarkerLabels(items: Array<{ x: number; text: string; side: 'above' | 'below' }>, width = W): Array<{ x: number; row: number }> {
  const placed: Array<{ side: string; row: number; x0: number; x1: number }> = [];
  const out: Array<{ x: number; row: number }> = new Array(items.length);
  const order = items.map((it, i) => ({ ...it, i })).sort((a, b) => a.x - b.x);
  for (const it of order) {
    const w = labelWidth(it.text);
    const x = Math.min(Math.max(it.x, w / 2 + 2), width - w / 2 - 2);
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    let row = 0;
    while (placed.some((p) => p.side === it.side && p.row === row && x0 < p.x1 + 4 && x1 > p.x0 - 4)) row += 1;
    placed.push({ side: it.side, row, x0, x1 });
    out[it.i] = { x, row };
  }
  return out;
}

export function IllustrationChart({
  chart,
  note,
  height = H,
  testId = 'illustration-chart',
  variant = 'illustration',
}: {
  chart: ChartLike;
  note?: string;
  height?: number;
  testId?: string;
  variant?: ChartVariant;
}) {
  const badge = BADGE[variant];
  const badgeW = badge.text.length * 7 + 16;
  const n = Math.max(chart.candles.length, 1);
  const { min, max } = chartBounds(chart);
  const plotW = W - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const slot = plotW / n;
  const bodyW = Math.max(3, Math.min(18, slot * 0.6));
  const x = (i: number) => PAD.left + slot * i + slot / 2;

  const zones = chart.annotations.filter((a): a is Extract<ChartAnnotation, { kind: 'zone' }> => a.kind === 'zone');
  const levels = chart.annotations.filter((a): a is Extract<ChartAnnotation, { kind: 'level' }> => a.kind === 'level');
  const markers = chart.annotations.filter((a): a is Extract<ChartAnnotation, { kind: 'marker' }> => a.kind === 'marker');
  const spans = chart.annotations.filter((a): a is Extract<ChartAnnotation, { kind: 'span' }> => a.kind === 'span');
  // Markers whose candle is missing are skipped (never invented), so they take no label slot.
  const markerLabels: Array<{ x: number; row: number } | null> = (() => {
    const live = markers.map((m, i) => ({ m, i })).filter(({ m }) => chart.candles[m.index]);
    const laid = layoutMarkerLabels(live.map(({ m }) => ({ x: x(m.index), text: m.label, side: m.position })));
    const byIndex: Array<{ x: number; row: number } | null> = markers.map(() => null);
    live.forEach(({ i }, k) => (byIndex[i] = laid[k]));
    return byIndex;
  })();

  // Stacked label rows get their own space, so the candles keep their height.
  const rowsOn = (side: 'above' | 'below') =>
    Math.max(0, ...markers.map((m, i) => (m.position === side && markerLabels[i] ? markerLabels[i]!.row : 0)));
  const extraTop = rowsOn('above') * 12;
  const extraBottom = rowsOn('below') * 12;
  const top = PAD.top + extraTop;
  const totalH = height + extraTop + extraBottom;
  const y = (p: number) => top + ((max - p) / (max - min)) * plotH;

  return (
    <figure className="overflow-hidden rounded-card border border-border bg-card" data-testid={testId} data-synthetic={chart.synthetic ? 'true' : 'false'}>
      <svg viewBox={`0 0 ${W} ${totalH}`} className="block h-auto w-full" role="img" aria-label={`${badge.aria}: ${chart.caption}`}>
        {/* The label that says what this chart is: a synthetic illustration, or real past candles. Never live. */}
        <g data-badge={variant}>
          <rect x={8} y={6} width={badgeW} height={18} rx={4} fill={badge.fill} stroke={badge.stroke} strokeWidth={0.8} />
          <text x={8 + badgeW / 2} y={19} textAnchor="middle" fontSize={11} fontWeight={700} fill={badge.stroke}>
            {badge.text}
          </text>
        </g>

        {zones.map((z, i) => {
          const t = TONE[z.tone];
          const x0 = PAD.left + slot * Math.max(0, z.from);
          const x1 = PAD.left + slot * Math.min(n, z.to + 1);
          return (
            <g key={`z${i}`}>
              <rect x={x0} y={y(z.top)} width={Math.max(2, x1 - x0)} height={Math.max(2, y(z.bottom) - y(z.top))} fill={t.fill} fillOpacity={0.12} stroke={t.stroke} strokeOpacity={0.5} strokeDasharray="4 3" />
              <text x={W - PAD.right + 6} y={(y(z.top) + y(z.bottom)) / 2 + 4} fontSize={10.5} fill={t.stroke}>
                {z.label}
              </text>
            </g>
          );
        })}

        {levels.map((l, i) => {
          const t = TONE[l.tone];
          return (
            <g key={`l${i}`}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(l.price)} y2={y(l.price)} stroke={t.stroke} strokeWidth={1.2} strokeDasharray="6 4" />
              <text x={W - PAD.right + 6} y={y(l.price) + 4} fontSize={10.5} fill={t.stroke}>
                {l.label}
              </text>
            </g>
          );
        })}

        {chart.candles.map((c, i) => {
          const up = c.c >= c.o;
          const colour = up ? 'var(--candle-up)' : 'var(--candle-down)';
          const top = y(Math.max(c.o, c.c));
          const bottom = y(Math.min(c.o, c.c));
          return (
            <g key={`c${i}`} data-candle={i}>
              <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} stroke={colour} strokeWidth={1.2} />
              <rect x={x(i) - bodyW / 2} y={top} width={bodyW} height={Math.max(1, bottom - top)} fill={colour} fillOpacity={up ? 0.85 : 1} />
            </g>
          );
        })}

        {spans.map((s, i) => {
          const x0 = PAD.left + slot * s.from + 2;
          const x1 = PAD.left + slot * (s.to + 1) - 2;
          const yy = PAD.top - 4 + (i % 2) * 0;
          return (
            <g key={`s${i}`}>
              <path d={`M${x0},${yy + 5} V${yy} H${x1} V${yy + 5}`} fill="none" stroke="var(--muted)" strokeWidth={1} />
              <text x={(x0 + x1) / 2} y={yy - 3} textAnchor="middle" fontSize={10} fill="var(--muted)">
                {s.label}
              </text>
            </g>
          );
        })}

        {markers.map((m, i) => {
          const c = chart.candles[m.index];
          const spot = markerLabels[i];
          if (!c || !spot) return null;
          const above = m.position === 'above';
          const yy = above ? y(c.h) - 8 : y(c.l) + 8;
          const ly = above ? yy - 10 - spot.row * 12 : yy + 17 + spot.row * 12;
          return (
            <g key={`m${i}`}>
              <path d={above ? `M${x(m.index) - 4},${yy - 6} L${x(m.index) + 4},${yy - 6} L${x(m.index)},${yy}` : `M${x(m.index) - 4},${yy + 6} L${x(m.index) + 4},${yy + 6} L${x(m.index)},${yy}`} fill="var(--accent)" />
              {spot.row > 0 && <line x1={x(m.index)} x2={spot.x} y1={above ? yy - 7 : yy + 7} y2={above ? ly + 2 : ly - 9} stroke="var(--muted)" strokeWidth={0.6} strokeOpacity={0.6} />}
              <text x={spot.x} y={ly} textAnchor="middle" fontSize={10} fontWeight={600} fill="var(--text)" paintOrder="stroke" stroke="var(--card)" strokeWidth={3} strokeLinejoin="round">
                {m.label}
              </text>
            </g>
          );
        })}

        {(chart.picks ?? []).map((p) => {
          const c = chart.candles[p.index];
          if (!c) return null;
          const cy = Math.max(top - 6, y(c.h) - 14);
          return (
            <g key={`p${p.label}`} data-pick={p.label}>
              <circle cx={x(p.index)} cy={cy} r={8} fill="var(--accent)" />
              <text x={x(p.index)} y={cy + 3.5} textAnchor="middle" fontSize={10} fontWeight={700} fill="var(--on-accent)">
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="border-t border-border px-3 py-2 text-[11.5px] text-muted">
        <span className="font-medium text-text">{chart.caption}</span>
        {note && <span className="mt-0.5 block text-[10.5px] text-faint">{note}</span>}
      </figcaption>
    </figure>
  );
}
