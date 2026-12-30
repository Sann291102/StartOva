'use client';

import { useMemo } from 'react';
import { fmt } from '@/lib/format';
import { CANDLES, clockOf, type Exit } from '@/lib/intelligence/motion/model';
import { candlePaths } from '@/lib/intelligence/stage/draw';
import { slotOf } from '@/lib/intelligence/stage/model';
import { useStageBarsRead } from '../new/useStageDay';

interface Props {
  symbol: string;
  /** The range, and how many candles from 09:15 it was measured on. */
  high: number;
  low: number;
  opening: number;
  exits: readonly Exit[];
  /** Closed candles on the screen. */
  k: number;
  phone: boolean;
}

/** One stock's five-minute candles up to the moment, its range as a band, and every time it left or came back. */
export function RangeChart({ symbol, high, low, opening, exits, k, phone }: Props) {
  const read = useStageBarsRead([symbol], true);
  const all = read.bars.get(symbol);
  const bars = useMemo(() => (all ?? []).filter((b) => { const s = slotOf(b.t); return s !== null && s < k; }), [all, k]);
  const [w, h, right] = phone ? [358, 260, 58] : [780, 300, 66];
  const box = { x: 0, y: 14, w: w - right, h: h - 78 };

  if (bars.length === 0) return <div className="grid h-[260px] place-items-center text-[13px] text-muted" data-testid="range-chart-empty">{k === 0 ? 'The first candle closes at 09:20.' : read.waiting ? 'Loading the candles' : `No candles read for ${symbol}.`}</div>;

  const [top, bottom] = [Math.max(high, ...bars.map((b) => b.h)), Math.min(low, ...bars.map((b) => b.l))];
  const room = (top - bottom) * 0.08 || 1;
  const y = (v: number) => box.y + ((top + room - v) / (top - bottom + 2 * room)) * box.h;
  const step = box.w / CANDLES;
  const x = (slot: number) => (slot + 0.5) * step;
  const paths = candlePaths(bars, slotOf, Infinity, box, bottom - room, top + room);
  const most = Math.max(...bars.map((b) => b.v), 1);
  const volume = (rising: boolean) => bars.filter((b) => b.c >= b.o === rising).map((b) => { const size = (b.v / most) * 34; return `M${(x(slotOf(b.t)!) - step * 0.34).toFixed(1)} ${(h - 22 - size).toFixed(1)}h${(step * 0.68).toFixed(1)}v${size.toFixed(1)}h-${(step * 0.68).toFixed(1)}z`; }).join('');
  const last = bars[bars.length - 1]!.c;
  const shown = exits.filter((e) => e[0] < k);
  // Words only where there is room for them; the points are always there.
  let free = -Infinity;
  const marks = shown.flatMap((e, i) => {
    const bar = bars.find((b) => slotOf(b.t) === e[0]);
    if (!bar) return [];
    const px = x(e[0]);
    const worded = px - free > 76;
    if (worded) free = px;
    const above = e[1] === 1 || (e[1] === 0 && shown[i - 1]?.[1] === 1);
    return [{ e, px, py: y(bar.c), worded, above }];
  });

  return (
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${symbol}: ${bars.length} candles of five minutes. ${shown.map((e) => `${e[1] === 0 ? 'Back inside' : e[1] === 1 ? 'Left above' : 'Left below'} at ${clockOf(e[0] + 1)}`).join('. ') || 'It has not left its range'}.`} className="block w-full" data-testid="range-chart" data-candles={bars.length} data-exits={shown.length} fontSize="12.5">
      <rect x="0" y={y(high)} width={box.w} height={Math.max(1, y(low) - y(high))} fill="var(--accent-bg)" />
      <rect x="0" y={y(high)} width={Math.min(opening, k) * step} height={Math.max(1, y(low) - y(high))} fill="var(--accent)" opacity=".14" />
      {[high, low].map((v) => <line key={v} x1="0" x2={box.w} y1={y(v)} y2={y(v)} stroke="var(--accent)" strokeWidth="1.3" />)}
      <path d={paths.up} fill="var(--green)" stroke="var(--green)" strokeWidth=".9" />
      <path d={paths.down} fill="var(--red)" stroke="var(--red)" strokeWidth=".9" />
      <path d={volume(true)} fill="var(--green)" opacity=".38" />
      <path d={volume(false)} fill="var(--red)" opacity=".38" />
      {marks.map(({ e, px, py }) => <circle key={e[0]} cx={px} cy={py} r="5" fill={e[1] === 1 ? 'var(--green)' : e[1] === -1 ? 'var(--red)' : 'var(--bg)'} stroke={e[1] === 0 ? 'var(--muted)' : 'var(--bg)'} strokeWidth="2" />)}
      {marks.filter((m) => m.worded).map(({ e, px, py, above }) => (
        <text key={e[0]} x={Math.min(Math.max(px, 34), box.w - 34)} y={Math.min(box.y + box.h + 6, Math.max(12, py + (above ? -12 : 21)))} textAnchor="middle" fontWeight="600" fill="var(--text)" stroke="var(--bg)" strokeWidth="3.5" paintOrder="stroke">{e[1] === 0 ? 'Back' : 'Left'} {clockOf(e[0] + 1)}</text>
      ))}
      {[high, low].map((v) => <text key={v} x={box.w + 6} y={y(v) + 4} fill="var(--accent)">{fmt(v)}</text>)}
      {[high, low].every((v) => Math.abs(y(v) - y(last)) > 14) && <text x={box.w + 6} y={y(last) + 4} fontWeight="700" fill="var(--text)">{fmt(last)}</text>}
      {(phone ? [0, 36, 72] : [0, 18, 36, 54, 72]).map((s) => <text key={s} x={s * step} y={h - 5} fill="var(--muted)">{clockOf(s)}</text>)}
    </svg>
  );
}
