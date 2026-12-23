'use client';

import { useMemo, useState, type MouseEvent } from 'react';
import { cn } from '@startova/ui';
import { FALLERS, RISERS, drawCandles, drawFan, type CandleShape, type FanShape, type SampleStock } from './sample-market';

const signed = (c: number) => `${c > 0 ? '+' : '−'}${Math.abs(c).toFixed(2)}%`;

export interface FanPictureProps {
  shape: FanShape;
  /** Size of the two counts, thickness of the bar and the lines. */
  count: number;
  bar?: number;
  dot?: number;
  line?: number;
  /** How many names to list on each side. */
  names?: number;
  times?: ReadonlyArray<[string, number]>;
  /** Name the line under the mouse. */
  live?: boolean;
  className?: string;
}

/** The opening picture. A sample day, never a real one: the caption beside it says so. */
export function FanPicture({ shape: o, count, bar = 8, dot = 6, line = 0.95, names = 0, times, live, className }: FanPictureProps) {
  const fan = useMemo(() => drawFan(o), [o]);
  const [at, setAt] = useState<number | null>(null);
  const trace = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * o.width;
    const y = ((e.clientY - r.top) / r.height) * o.height;
    if (x < o.from + (o.to - o.from) * 0.3 || x > o.to + 60) return setAt(null);
    const j = Math.min(o.steps, Math.max(0, Math.round(((x - o.from) / (o.to - o.from)) * o.steps)));
    let near = 26;
    let best: number | null = null;
    fan.lines.forEach((l, i) => { const d = Math.abs(l.y[j]! - y); if (d < near) { near = d; best = i; } });
    setAt(best);
  };
  const side = o.bar + bar + 14;
  const column = (list: readonly SampleStock[], y0: number, y1: number, tone: string) =>
    list.map((s, i) => {
      const y = Math.round(y0 + ((y1 - y0) * i) / (names - 1));
      return (
        <g key={s.symbol} fontSize={13}>
          <text x={side} y={y} fontWeight={600} fill="var(--text)">{s.symbol}</text>
          <text x={o.width - 22} y={y} textAnchor="end" fill={tone}>{signed(s.change)}</text>
        </g>
      );
    });
  const seen = at === null ? null : fan.lines[at]!;
  return (
    <svg viewBox={`0 0 ${o.width} ${o.height}`} role="img" aria-label={`Sample market day. ${RISERS.length} stocks finish up and ${FALLERS.length} finish down, all drawn from one starting point.`} className={cn('h-auto w-full tabular-nums', className)} onMouseMove={live ? trace : undefined} onMouseLeave={live ? () => setAt(null) : undefined}>
      <g className="fan-lines" fill="none">
        <path d={fan.up} strokeWidth={line} stroke="var(--green)" opacity={0.5} />
        <path d={fan.down} strokeWidth={line} stroke="var(--red)" opacity={0.5} />
        <path d={`M${o.from} ${fan.zero}H${o.bar}`} stroke="var(--text)" strokeWidth={1.4} />
      </g>
      <rect x={o.bar} y={o.top} width={bar} height={fan.zero - o.top} fill="var(--green)" />
      <rect x={o.bar} y={fan.zero} width={bar} height={o.bottom - fan.zero} fill="var(--red)" />
      <circle cx={o.from} cy={fan.zero} r={dot} fill="var(--fill)" />
      <text x={side} y={o.top + count * 0.75} fontSize={count} fontWeight={700} fill="var(--green)">{RISERS.length}</text>
      <text x={side} y={o.top + count * 0.75 + 18} fontSize={13} fill="var(--muted)">up</text>
      <text x={side} y={o.bottom - 20} fontSize={count} fontWeight={700} fill="var(--red)">{FALLERS.length}</text>
      <text x={side} y={o.bottom - 2} fontSize={13} fill="var(--muted)">down</text>
      {names > 1 && column(RISERS.slice(0, names), o.top + 84, fan.zero - 24, 'var(--green)')}
      {names > 1 && column([...FALLERS.slice(0, names)].reverse(), fan.zero + 30, o.bottom - 72, 'var(--red)')}
      {times?.map(([t, q]) => <text key={t} x={Math.round(o.from + (o.to - o.from) * q)} y={o.bottom + 30} fontSize={13} textAnchor="middle" fill="var(--muted)">{t}</text>)}
      {seen && (
        <g pointerEvents="none">
          <path d={`M${seen.y.map((v, j) => `${Math.round(o.from + ((o.to - o.from) * j) / o.steps)} ${v}`).join('L')}`} fill="none" strokeWidth={2.6} strokeLinejoin="round" stroke="var(--text)" />
          <text x={o.to - 10} y={Math.max(22, seen.y[o.steps]! - 12)} fontSize={16} fontWeight={700} textAnchor="end" strokeWidth={6} stroke="var(--bg)" fill="var(--text)" paintOrder="stroke">{seen.symbol}  {signed(seen.change)}</text>
        </g>
      )}
    </svg>
  );
}

const EVENTS: ReadonlyArray<[number, string]> = [[12, 'Zone formed'], [27, 'Break of structure'], [41, 'Gap left'], [63, 'Return to a zone']];

/** Sample candles, drawn and not charted: the chart engine is far too heavy for a public page. */
export function SampleCandles({ label, events, ...o }: CandleShape & { label: string; events?: boolean }) {
  const c = drawCandles(o);
  return (
    <svg viewBox={`0 0 ${o.width} ${o.height}`} role="img" aria-label={`${label}, ${c.bars.length} sessions`} className="h-auto w-full tabular-nums">
      {c.levels.map((l) => (
        <g key={l.y}>
          <line x1={0} x2={c.right} y1={l.y} y2={l.y} stroke="var(--border)" />
          <text x={o.width - 56} y={l.y + 4} fontSize={12} fill="var(--muted)">{l.text}</text>
        </g>
      ))}
      {([[c.up, 'var(--green)'], [c.down, 'var(--red)']] as const).map(([s, tone]) => (
        <g key={tone}>
          <path d={s.wicks} fill="none" stroke={tone} />
          <path d={s.bodies} fill={tone} />
          <path d={s.volume} fill={tone} opacity={0.35} />
        </g>
      ))}
      {c.average && <polyline points={c.average} fill="none" stroke="var(--accent)" strokeWidth={1.7} />}
      {o.labels.map((t, i) => <text key={t} x={Math.round((i * c.right) / o.labels.length + 8)} y={o.height - 3} fontSize={12} fill="var(--muted)">{t}</text>)}
      {events && EVENTS.map(([i, text], k) => {
        const x = c.x(i);
        const high = c.y(c.bars[i]!.high);
        const y = Math.max(22, high - 14 - (k % 2) * 16);
        const last = k === EVENTS.length - 1;
        return (
          <g key={text}>
            <path d={`M${x} ${y + 3}V${high - 3}`} stroke="var(--accent)" />
            <circle cx={x} cy={y} r={4} fill="var(--accent)" />
            <text x={x + (last ? -8 : 8)} y={y + 4} textAnchor={last ? 'end' : 'start'} fontSize={13} strokeWidth={4} stroke="var(--card)" fill="var(--text)" paintOrder="stroke">{text}</text>
          </g>
        );
      })}
    </svg>
  );
}
