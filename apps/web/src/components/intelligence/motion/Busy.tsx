'use client';

import { clockOf, type BusyStock } from '@/lib/intelligence/motion/model';
import { Key, Part, Symbol, type PictureProps } from './parts';

const [W, H] = [560, 64];

/** Board "Markets-Pulse": the eight stocks whose newest candle traded furthest above what is usual at that time. */
export function Busy({ data, live, phone, onOpen }: PictureProps) {
  const { stocks, sessions } = data.busy;
  const at = data.asOf === null ? null : clockOf(data.asOf + 1);
  if (sessions === null) return <p className="py-10 text-[14px]" data-testid="busy-empty">The usual trading of each stock is not known yet. It needs at least three earlier sessions, which the structure scan stores with its first pass of the day.</p>;
  return (
    <div data-testid="motion-busy" data-stocks={stocks.length}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <p className="max-w-[92ch] text-[13px] text-muted">Stocks that trade more than they usually do at this time of day, in the five minutes until {at}. The line is the price of the last hour; the bars are its volume, and the outline is the usual volume of the same minutes.</p>
        <div className="flex flex-wrap gap-x-5 gap-y-1"><Key colour="var(--accent)">Volume now</Key><Key colour="var(--muted)" hollow>Usual volume</Key></div>
      </div>
      {stocks.length === 0 && <p className="py-10 text-[14px]">Nothing trades more than usual. A quiet moment; the list fills by itself.</p>}
      <ul className="pt-2">
        {stocks.map((s) => (
          <li key={s.symbol} data-testid="busy-stock" data-symbol={s.symbol} data-ratio={s.ratio} className="grid min-h-[80px] grid-cols-[180px_minmax(0,1fr)_200px] items-center gap-5 border-b border-border max-[760px]:grid-cols-[minmax(0,1fr)_auto] max-[760px]:gap-x-3 max-[760px]:gap-y-1 max-[760px]:py-2.5">
            <div className="flex min-w-0 items-center gap-3">
              <span aria-hidden="true" className={live ? 'motion-pulse h-2.5 w-2.5 shrink-0 rounded-full' : 'h-2.5 w-2.5 shrink-0 rounded-full'} style={{ background: 'currentColor', color: s.movePct >= 0 ? 'var(--green)' : 'var(--red)' }} />
              <div className="min-w-0"><Symbol symbol={s.symbol} name={s.name} onOpen={onOpen} /><span className="block truncate text-[12px] text-muted">{s.sector ?? s.name}</span></div>
            </div>
            <div className="max-[760px]:order-3 max-[760px]:col-span-2"><Hour stock={s} /></div>
            <p className="text-right"><b className="text-[17px] tabular-nums">{s.ratio.toFixed(1)}×</b> <span className="text-[13px]">usual volume</span><span className={`block text-[13px] ${s.movePct > 0 ? 'text-up-text' : s.movePct < 0 ? 'text-down-text' : 'text-muted'}`}>{s.movePct > 0 ? '+' : s.movePct < 0 ? '−' : ''}{Math.abs(s.movePct).toFixed(2)}% in 5 minutes</span></p>
          </li>
        ))}
      </ul>
      <div className={`grid gap-x-8 gap-y-5 pt-6 ${phone ? '' : 'min-[900px]:grid-cols-2'}`}>
        <Part title="How a stock gets on this list"><p>The volume of its newest five-minute candle is compared with the average of the same five minutes on the {sessions} or more trading days before. The eight furthest above their usual are shown. The direction of the price plays no part.</p></Part>
        <Part title="What it does not say"><p>Why it trades more, or what the price does next. A result, a block deal or an index change can all be behind it.</p></Part>
      </div>
    </div>
  );
}

function Hour({ stock }: { stock: BusyStock }) {
  const { hour } = stock;
  const first = hour[0]![0];
  const slots = Math.max(1, hour[hour.length - 1]![0] - first + 1);
  const step = W / slots;
  const most = Math.max(...hour.map((h) => Math.max(h[2], h[3] ?? 0)), 1);
  const closes = hour.map((h) => h[1]);
  const [low, high] = [Math.min(...closes), Math.max(...closes)];
  const x = (slot: number) => (slot - first + 0.5) * step;
  const y = (c: number) => 6 + ((high - c) / (high - low || 1)) * 34;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${stock.symbol}, the last hour until ${clockOf(first + slots)}`} className="block h-[64px] w-full">
      {hour.map(([slot, , v, usual]) => (
        <g key={slot}>
          <rect x={x(slot) - step * 0.32} y={H - (v / most) * 30} width={step * 0.64} height={(v / most) * 30} fill="var(--accent)" opacity=".5" />
          {usual !== null && <rect x={x(slot) - step * 0.4} y={H - (usual / most) * 30} width={step * 0.8} height={(usual / most) * 30} fill="none" stroke="var(--muted)" vectorEffect="non-scaling-stroke" />}
        </g>
      ))}
      <polyline points={hour.map(([slot, c]) => `${x(slot).toFixed(1)},${y(c).toFixed(1)}`).join(' ')} fill="none" stroke={stock.movePct >= 0 ? 'var(--green)' : 'var(--red)'} strokeWidth="2.2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
