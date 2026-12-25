'use client';

import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fmt } from '@/lib/format';
import { mapFill } from '@startova/ui';
import type { DhanLiveQuote } from '@/lib/dhanLiveFeed';
import { known, valueCr } from '@/lib/markets/stocks';
import { stockTone, toneWords, type Moment } from '@/lib/markets/tone';

/** What an axis can show. Each is worked out from today's quote. */
export const AXES = {
  change: { label: 'Change today', of: (q: DhanLiveQuote) => q.changePct, text: (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Number(Math.abs(n).toFixed(1))}%` },
  range: { label: "Place in the day's range", of: (q: DhanLiveQuote) => (known(q.ltp) && known(q.high) && known(q.low) && q.high > q.low ? ((q.ltp - q.low) / (q.high - q.low)) * 100 : null), text: (n: number) => (n === 0 ? 'Low' : n === 100 ? 'High' : `${Math.round(n)}%`) },
  gap: { label: 'Gap at the open', of: (q: DhanLiveQuote) => (known(q.open) && known(q.previousClose) && q.previousClose > 0 ? ((q.open - q.previousClose) / q.previousClose) * 100 : null), text: (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Number(Math.abs(n).toFixed(1))}%` },
} as const;
export type Axis = keyof typeof AXES;

/** Four to eight round steps that cover the figures. */
export function ticks(low: number, high: number): number[] {
  const span = high - low || 1;
  const raw = span / 6;
  const ten = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= raw)!;
  const first = Math.floor(low / step);
  return Array.from({ length: Math.ceil((low + span) / step) - first + 1 }, (_, i) => Number(((first + i) * step).toFixed(6)));
}

const PAD = { left: 52, right: 14, top: 16, bottom: 34 };
const LINE = 13;

interface Dot { symbol: string; cx: number; cy: number; r: number }
/**
 * Where each name can stand without lying on another one: on its circle, or
 * right, left, above or below it. The first dots choose first. A name without
 * a free place is left out; its circle still says it. Pure.
 */
export function placeNames(dots: readonly Dot[], width: number, height: number): Array<{ symbol: string; x: number; y: number }> {
  const cell = 48;
  const taken = new Map<string, Array<[number, number, number, number]>>();
  const cells = (l: number, t: number, r: number, b: number) => {
    const out: string[] = [];
    for (let i = Math.floor(l / cell); i <= Math.floor(r / cell); i++) for (let j = Math.floor(t / cell); j <= Math.floor(b / cell); j++) out.push(`${i}:${j}`);
    return out;
  };
  const names: Array<{ symbol: string; x: number; y: number }> = [];
  for (const d of dots) {
    const half = (d.symbol.length * 7.4) / 2 + 1;
    const places: Array<[number, number]> = [[d.cx + d.r + half + 1, d.cy], [d.cx - d.r - half - 1, d.cy], [d.cx, d.cy - d.r - LINE / 2], [d.cx, d.cy + d.r + LINE / 2]];
    if (d.r > half * 0.6) places.unshift([d.cx, d.cy]);
    for (const [x, y] of places) {
      const box: [number, number, number, number] = [x - half, y - LINE / 2, x + half, y + LINE / 2];
      if (box[0] < PAD.left || box[2] > width || box[1] < 0 || box[3] > height - PAD.bottom + 6) continue;
      const near = cells(...box);
      if (near.some((c) => taken.get(c)?.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1]))) continue;
      for (const c of near) taken.set(c, [...(taken.get(c) ?? []), box]);
      names.push({ symbol: d.symbol, x, y });
      break;
    }
  }
  return names;
}

/** Every stock as a circle, with as many names as fit. Arrow keys walk from left to right; the same stocks are in the list below and in the table. */
export const Bubbles = memo(function Bubbles({ stocks, x, y, sized, moment, marked, onOpen }: { stocks: readonly DhanLiveQuote[]; x: Axis; y: Axis; sized: boolean; moment: Moment; marked: ReadonlySet<string>; onOpen: (symbol: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1200);
  const [at, setAt] = useState(0);
  useLayoutEffect(() => {
    if (box.current?.clientWidth) setWidth(box.current.clientWidth);
    const watch = new ResizeObserver(([e]) => e && e.contentRect.width > 0 && setWidth(e.contentRect.width));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const HEIGHT = width < 700 ? 580 : stocks.length > 400 ? 860 : 700;
  const { dots, xs, ys } = useMemo(() => {
    const placed = stocks.map((q) => ({ q, a: AXES[x].of(q), b: AXES[y].of(q), v: valueCr(q) ?? 0 })).filter((d): d is typeof d & { a: number; b: number } => known(d.a) && known(d.b));
    const scale = (values: number[], axis: Axis) => (axis === 'range' ? [0, 25, 50, 75, 100] : ticks(Math.min(0, ...values), Math.max(0, ...values)));
    const most = Math.max(...placed.map((d) => d.v), 0);
    const big = width < 700 ? 13 : 20;
    const small = stocks.length > 400 ? 2.5 : 4;
    return {
      xs: scale(placed.map((d) => d.a), x),
      ys: scale(placed.map((d) => d.b), y),
      // The big ones first, so a small one is never hidden under them.
      dots: placed.map((d) => ({ ...d, r: sized && most > 0 ? Math.max(small, big * Math.sqrt(d.v / most)) : stocks.length > 400 ? 4 : 7 })).sort((p, r) => r.r - p.r),
    };
  }, [stocks, x, y, sized, width]);

  const px = (n: number) => PAD.left + ((n - xs[0]!) / (xs[xs.length - 1]! - xs[0]! || 1)) * (width - PAD.left - PAD.right);
  const py = (n: number) => HEIGHT - PAD.bottom - ((n - ys[0]!) / (ys[ys.length - 1]! - ys[0]! || 1)) * (HEIGHT - PAD.top - PAD.bottom);
  const order = useMemo(() => dots.map((_, i) => i).sort((i, j) => dots[i]!.a - dots[j]!.a), [dots]);
  const here = Math.min(at, order.length - 1);
  // What was searched for is named first, then the most traded.
  const names = placeNames([...dots].sort((p, r) => Number(marked.has(r.q.symbol)) - Number(marked.has(p.q.symbol)) || r.v - p.v).map((d) => ({ symbol: d.q.symbol, cx: px(d.a), cy: py(d.b), r: d.r })), width, HEIGHT);
  const left = stocks.length - dots.length;
  return (
    <div ref={box} className="w-full">
      <svg width={width} height={HEIGHT} role="group" aria-label={`${AXES[x].label} across, ${AXES[y].label} up. ${dots.length} stocks`}
        onKeyDown={(e) => {
          const next = { ArrowRight: here + 1, ArrowUp: here + 1, ArrowLeft: here - 1, ArrowDown: here - 1, Home: 0, End: order.length - 1 }[e.key];
          if (next !== undefined) {
            e.preventDefault();
            const to = Math.max(0, Math.min(order.length - 1, next));
            setAt(to);
            box.current?.querySelector<SVGElement>(`[data-dot="${order[to]}"]`)?.focus();
          } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            const dot = dots[order[here]!];
            if (dot) onOpen(dot.q.symbol);
          }
        }}>
        <g aria-hidden="true" className="fill-muted text-[12px]">
          {ys.map((t) => <g key={t}><line x1={PAD.left} x2={width - PAD.right} y1={py(t)} y2={py(t)} className="stroke-border" /><text x={PAD.left - 10} y={py(t) + 4} textAnchor="end">{AXES[y].text(t)}</text></g>)}
          {xs.map((t, i) => (width > 700 || i % 2 === 0) && <text key={t} x={px(t)} y={HEIGHT - 10} textAnchor={i === xs.length - 1 ? 'end' : 'middle'}>{AXES[x].text(t)}</text>)}
          {xs.includes(0) && xs[0] !== 0 && <line x1={px(0)} x2={px(0)} y1={PAD.top} y2={HEIGHT - PAD.bottom} className="stroke-border2" />}
        </g>
        {dots.map((d, i) => (
          <circle key={d.q.symbol} data-dot={i} role="button" tabIndex={i === order[here] ? 0 : -1} aria-label={`${d.q.symbol}, ${AXES[x].label} ${AXES[x].text(d.a)}, ${AXES[y].label} ${AXES[y].text(d.b)}`}
            cx={px(d.a)} cy={py(d.b)} r={d.r} fill={mapFill(stockTone(d.q, moment).step)} fillOpacity={0.85} data-marked={marked.has(d.q.symbol) || undefined}
            onClick={() => onOpen(d.q.symbol)} onFocus={() => setAt(order.indexOf(i))}
            className="cursor-pointer stroke-bg hover:stroke-text hover:[stroke-width:2] focus-visible:stroke-text focus-visible:outline-none focus-visible:[stroke-width:3] data-[marked]:stroke-text data-[marked]:[stroke-width:3]">
            <title>{[d.q.symbol, d.q.displayName, known(d.q.ltp) && `₹${fmt(d.q.ltp)}`, known(d.q.changePct) && `${d.q.changePct > 0 ? '+' : d.q.changePct < 0 ? '−' : ''}${Math.abs(d.q.changePct).toFixed(2)}%`, `₹${fmt(d.v)} crore traded`, toneWords(stockTone(d.q, moment), d.q)].filter(Boolean).join(', ')}</title>
          </circle>
        ))}
        <g aria-hidden="true" className="pointer-events-none fill-text stroke-bg text-[12px]" style={{ paintOrder: 'stroke', strokeWidth: 3 }}>
          {names.map((n) => <text key={n.symbol} x={n.x} y={n.y + 4} textAnchor="middle">{n.symbol}</text>)}
        </g>
      </svg>
      <p className="pt-1 text-[12px] text-muted" data-testid="bubble-names">{dots.length} circles, {names.length} with a name{names.length < dots.length ? '. The others stand too close together: point at a circle, choose a sector, or open the list below' : ''}.{left > 0 && ` ${left} ${left === 1 ? 'stock has' : 'stocks have'} no figure for one of the two axes and ${left === 1 ? 'is' : 'are'} only in the list.`}</p>
    </div>
  );
});
