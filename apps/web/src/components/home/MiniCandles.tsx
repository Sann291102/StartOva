import { memo } from 'react';
import type { DhanCandle } from '@/lib/dhanLiveFeed';

const W = 320;
const H = 118;
const PLOT = 270;
const LAST = 45;

/** The last trading days of an index, small. Four drawn paths, whatever the number of days. */
export const MiniCandles = memo(function MiniCandles({ candles, name }: { candles: readonly DhanCandle[]; name: string }) {
  const shown = candles.slice(-LAST);
  if (shown.length < 2) return null;
  const top = Math.max(...shown.map((c) => c.high));
  const bottom = Math.min(...shown.map((c) => c.low));
  const span = top - bottom || 1;
  const most = Math.max(...shown.map((c) => c.volume), 1);
  const step = PLOT / shown.length;
  const y = (p: number) => 6 + ((top - p) / span) * 76;
  const f = (n: number) => n.toFixed(1);
  const paths = { up: '', down: '', upVolume: '', downVolume: '' };
  shown.forEach((c, i) => {
    const x = i * step + step / 2;
    const up = c.close >= c.open;
    const [a, b] = [y(Math.max(c.open, c.close)), y(Math.min(c.open, c.close))];
    const w = step * 0.66;
    paths[up ? 'up' : 'down'] += `M${f(x - 0.4)} ${f(y(c.high))}h.8V${f(y(c.low))}h-.8zM${f(x - w / 2)} ${f(a)}h${f(w)}v${f(Math.max(0.8, b - a))}h${f(-w)}z`;
    const v = (c.volume / most) * 16;
    if (v > 0) paths[up ? 'upVolume' : 'downVolume'] += `M${f(x - w / 2)} ${f(H - 14 - v)}h${f(w)}v${f(v)}h${f(-w)}z`;
  });
  const months: Array<[number, string]> = [];
  shown.forEach((c, i) => {
    const month = new Date(c.timestamp).toLocaleDateString('en-GB', { month: 'short', timeZone: 'Asia/Kolkata' });
    if (months[months.length - 1]?.[1] !== month) months.push([i * step, month]);
  });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name}, the last ${shown.length} trading days, between ${Math.round(bottom).toLocaleString('en-IN')} and ${Math.round(top).toLocaleString('en-IN')}`} className="block h-auto w-full">
      {[0, 1, 2, 3, 4].map((i) => <g key={i}><line x1={0} x2={PLOT} y1={6 + i * 19} y2={6 + i * 19} className="stroke-border" strokeWidth={0.7} /><text x={PLOT + 7} y={9 + i * 19} className="fill-muted text-[8.5px]">{Math.round(top - (span * i) / 4).toLocaleString('en-IN')}</text></g>)}
      <path d={paths.upVolume} className="fill-up" opacity={0.4} />
      <path d={paths.downVolume} className="fill-down" opacity={0.4} />
      <path d={paths.up} fill="var(--candle-up)" />
      <path d={paths.down} fill="var(--candle-down)" />
      {months.filter(([x], i) => i === months.length - 1 || months[i + 1]![0] - x > 24).map(([x, m]) => <text key={x} x={x + 2} y={H - 3} className="fill-muted text-[8.5px]">{m}</text>)}
    </svg>
  );
});
