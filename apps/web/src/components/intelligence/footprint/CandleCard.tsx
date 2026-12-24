'use client';

import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { Button, LineIcon, cn } from '@startova/ui';
import { fmt } from '@/lib/format';
import { buildCells, compact, fitSteps, signed, type FootprintSeriesBar } from '@/lib/intelligence/footprint/rows';

const IST = 'Asia/Kolkata';
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: IST });
const date = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: IST });
/** The height of one row, and of everything around the rows. */
const ROW_PX = 20;
const AROUND_PX = 138;
const GAP_PX = 12;

/** Puts the card next to its candle, on the side with room, and never outside the chart. */
export function beside(card: HTMLElement | null, x: number): void {
  const room = card?.parentElement?.clientWidth;
  if (!card || !room) return;
  const w = card.offsetWidth, right = x + GAP_PX;
  const left = right + w <= room - 4 ? right : x - GAP_PX - w;
  card.style.left = `${Math.max(4, Math.min(room - w - 4, left))}px`;
}

export interface CandleCardProps {
  bar: FootprintSeriesBar;
  minutes: number;
  tick: number;
  /** Price steps per row, or null: as many as show the whole candle without scrolling. */
  steps: number | null;
  ratio: number;
  /** The candle is not finished. */
  growing: boolean;
  /** Start of the oldest recorded candle. */
  since: number | null;
  onClose: () => void;
  onEarlier: (() => void) | null;
  onLater: (() => void) | null;
}

/**
 * The footprint of one candle while the chart shows normal ones. Zoomed out, a candle
 * is a few pixels high, so its rows get a scale of their own here, with their prices.
 */
export const CandleCard = forwardRef<HTMLDivElement, CandleCardProps>(function CandleCard({ bar, minutes, tick, steps, ratio, growing, since, onClose, onEarlier, onLater }, outer) {
  const ref = useRef<HTMLDivElement>(null);
  useImperativeHandle(outer, () => ref.current!, []);
  const [most, setMost] = useState(8);
  useLayoutEffect(() => {
    const el = ref.current, chart = el?.parentElement;
    if (!el || !chart) return undefined;
    const size = new ResizeObserver(() => setMost(Math.max(4, Math.min(24, Math.floor((chart.clientHeight - AROUND_PX) / ROW_PX)))));
    size.observe(chart);
    // The wheel zooms the chart under the card too, unless the card has rows of its own to scroll.
    const wheel = (e: WheelEvent) => {
      const list = el.querySelector('[data-rows-list]');
      if (list && list.scrollHeight > list.clientHeight + 1 && list.contains(e.target as Node)) return;
      const under = document.elementsFromPoint(e.clientX, e.clientY).find((n) => !el.contains(n) && n.closest('[data-chart-engine]'));
      if (!under) return;
      e.preventDefault();
      under.dispatchEvent(new WheelEvent('wheel', e));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { size.disconnect(); el.removeEventListener('wheel', wheel); };
  }, []);

  // Escape and the arrow keys work at once, also after a click on another candle.
  useLayoutEffect(() => { if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true }); }, [bar.time]);

  const per = steps ?? fitSteps(bar, tick, most);
  const all = buildCells(bar, { tick, steps: per, ratio });
  const sold = all ? (all.total - all.delta) / 2 : 0;
  const shade = (volume: number, side: 'red' | 'green') => ({ background: `color-mix(in srgb, var(--${side}) ${Math.round(6 + 58 * Math.sqrt(volume / (all?.most || 1)))}%, transparent)` });
  const small = '!min-h-[28px] !px-2 !py-0 max-[760px]:!min-h-[44px] max-[760px]:!min-w-[44px]';

  return (
    <div
      ref={ref} role="group" tabIndex={-1} data-testid="fp-candle" data-time={bar.time}
      aria-label={`Footprint of the candle ${date(bar.time)}, ${clock(bar.time)} to ${clock(bar.time + minutes * 60_000)}`}
      onKeyDown={(e) => {
        const act = e.key === 'Escape' ? onClose : e.key === 'ArrowLeft' ? onEarlier : e.key === 'ArrowRight' ? onLater : undefined;
        // The page's own Escape leaves full screen; here it only closes the card.
        if (act !== undefined) { e.preventDefault(); e.stopPropagation(); act?.(); }
      }}
      className="absolute left-1 top-1 z-10 flex max-h-[calc(100%-8px)] w-[236px] flex-col rounded-[8px] border border-border2 bg-card p-2 text-[12px] shadow-elev3 outline-none"
    >
      <div className="flex items-center gap-1 pb-1.5">
        <b className="mr-auto leading-tight tabular-nums">{clock(bar.time)} to {clock(bar.time + minutes * 60_000)}<span className="block font-normal text-muted">{date(bar.time)}{growing && ', still growing'}</span></b>
        <Button variant="outline" className={small} disabled={!onEarlier} onClick={() => onEarlier?.()} aria-label="Earlier candle">‹</Button>
        <Button variant="outline" className={small} disabled={!onLater} onClick={() => onLater?.()} aria-label="Later candle">›</Button>
        <Button variant="outline" className={small} onClick={onClose} aria-label="Close the footprint of this candle"><LineIcon name="close" /></Button>
      </div>
      {!all ? (
        <>
          <dl data-testid="fp-candle-plain" className="grid grid-cols-2 gap-x-3 gap-y-0.5 pb-1.5 tabular-nums">
            {([['Open', bar.open], ['High', bar.high], ['Low', bar.low], ['Close', bar.close]] as const).map(([name, n]) => <div key={name} className="flex justify-between"><dt className="text-muted">{name}</dt><dd>{fmt(n)}</dd></div>)}
            {!!bar.volume && <div className="col-span-2 flex justify-between"><dt className="text-muted">Shares traded</dt><dd><b>{bar.volume.toLocaleString('en-IN')}</b></dd></div>}
          </dl>
          <p data-testid="fp-candle-empty" className="pb-1 text-muted">No footprint was recorded for this candle.{since !== null && bar.time < since && ` The recording starts on ${date(since)} at ${clock(since)}.`} Its shares cannot be split into sold and bought afterwards.</p>
        </>
      ) : (
        <>
          <div data-rows-list className="min-h-0 overflow-y-auto">
            <table className="w-full border-separate border-spacing-x-1 border-spacing-y-0 tabular-nums">
              <thead><tr className="text-muted"><th scope="col" className="text-right font-normal">Sold</th><th scope="col" className="font-normal">Price</th><th scope="col" className="text-left font-normal">Bought</th></tr></thead>
              <tbody>
                {[...all.cells].reverse().map((c) => (
                  <tr key={c.from} data-poc={c.poc || undefined} className="h-5 leading-[18px]">
                    <td style={shade(c.sell, 'red')} className={cn('w-[74px] border px-1 text-right', c.sellImbalance ? 'border-down font-bold' : 'border-transparent')}>{compact(c.sell)}{c.sellImbalance && <span className="sr-only">, imbalance</span>}</td>
                    <th scope="row" className={cn('text-center', c.poc ? 'border-x-[3px] border-accent font-bold' : 'font-normal')}>{fmt(c.from + tick / 2)}{c.poc && <span className="sr-only">, the most volume</span>}</th>
                    <td style={shade(c.buy, 'green')} className={cn('w-[74px] border px-1 text-left', c.buyImbalance ? 'border-up font-bold' : 'border-transparent')}>{compact(c.buy)}{c.buyImbalance && <span className="sr-only">, imbalance</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="grid grid-cols-2 gap-x-2 pt-1.5 tabular-nums" data-testid="fp-candle-sums" data-sold={sold} data-bought={all.total - sold}>
            <span>Sold <b>{compact(sold)}</b></span><span>Bought <b>{compact(all.total - sold)}</b></span>
            <span>Delta <b className={all.delta < 0 ? 'text-down-text' : 'text-up-text'}>{signed(all.delta)}</b></span><span>Total <b>{compact(all.total)}</b></span>
          </p>
        </>
      )}
    </div>
  );
});
