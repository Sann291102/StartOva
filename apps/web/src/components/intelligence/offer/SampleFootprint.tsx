'use client';

import { useEffect, useRef, useState } from 'react';
import { SegmentedControl, Tag } from '@startova/ui';
import { FAST, FOOTPRINT, footprintTime } from '@/lib/intelligence/offer/sample';
import { RATIOS } from '@/lib/intelligence/footprint/prefs';
import { buildCells, compact, signed } from '@/lib/intelligence/footprint/rows';
import { Band } from './draw';

const ROW = 19.6;
const PITCH = 108;
const CELL = 46;
const FOOT = 420;
const y = (price: number) => 8 + (1016.5 - price) * ROW;
const x = (i: number) => 56 + i * PITCH;
/** The shade of a volume, as on the real chart: small ones stay visible beside a very large one. */
const shade = (volume: number, most: number) => 0.06 + 0.58 * Math.sqrt(volume / most);

/**
 * A footprint drawn from sample shares by the same rules as the real one (`buildCells`).
 * It is a drawing and not the chart engine, which is far too heavy for a page that explains.
 */
export function SampleFootprint() {
  const [ratio, setRatio] = useState(3);
  const box = useRef<HTMLDivElement>(null);
  // Where the drawing is wider than the screen, it opens at the candle the words are about.
  useEffect(() => { const el = box.current; if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = (el.scrollWidth * x(FAST)) / 820 - el.clientWidth / 2; }, []);
  const all = FOOTPRINT.map((bar) => ({ bar, cells: buildCells(bar, { tick: 1, steps: 1, ratio })! }));
  const most = Math.max(...all.map((a) => a.cells.most));
  const fast = all[FAST]!.cells;
  const bought = Math.round(((fast.delta / fast.total + 1) / 2) * 100);
  return (
    <Band id="footprint" title="Footprint: open the candle and see who was pushing" lead="A normal candle tells you price went up. A footprint shows how many shares were sold and how many were bought at each price inside it. Here is a move like the one that left the order block above.">
      <div className="grid grid-cols-[minmax(0,1fr)_300px] gap-8 max-[1000px]:grid-cols-1 max-[1000px]:gap-5" data-testid="offer-footprint">
        <div className="min-w-0 rounded-[8px] border border-border2 bg-card px-2.5 pb-1.5 pt-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-1.5 text-[13px]">
            <b>Sample stock</b><Tag>Sample data</Tag><Tag tone="amber" className="stage-amber">Estimated</Tag>
            <span className="ml-auto flex items-center gap-2 text-muted">Imbalance ratio<SegmentedControl label="Imbalance ratio" value={String(ratio)} onChange={(v) => setRatio(Number(v))} options={RATIOS.map((r) => ({ value: String(r), label: `${r}x` }))} /></span>
          </div>
          <div ref={box} className="overflow-x-auto" tabIndex={0} role="group" aria-label="Sample footprint">
            <svg viewBox="0 0 820 478" role="img" aria-label={`Sample footprint of seven 5-minute candles. In the shaded one ${bought} percent of the shares were bought.`} fontSize="12" className="block w-full min-w-[760px]">
              <rect x={x(FAST) - 53} width="106" height="478" fill="var(--accent)" fillOpacity=".08" />
              {[1000, 1004, 1008, 1012, 1016].map((p) => <g key={p}><path d={`M0 ${y(p)}H762`} stroke="var(--border)" /><text x="768" y={y(p) + 4} fill="var(--muted)">{p.toLocaleString('en-IN')}</text></g>)}
              {all.map(({ bar, cells }, i) => {
                const cx = x(i);
                const tone = bar.close >= bar.open ? 'var(--green)' : 'var(--red)';
                return (
                  <g key={bar.time}>
                    <path d={`M${cx - 0.75} ${y(bar.high + 0.5)}h1.5V${y(bar.low - 0.5)}h-1.5z`} fill={tone} />
                    <rect x={cx - 2} y={y(Math.max(bar.open, bar.close))} width="4" height={Math.max(1, Math.abs(bar.close - bar.open) * ROW)} fill={tone} />
                    {cells.cells.map((c) => {
                      const top = y(c.to);
                      return (
                        <g key={c.from} data-poc={c.poc || undefined}>
                          {([[c.sell, cx - 4 - CELL, 'var(--red)', c.sellImbalance], [c.buy, cx + 4, 'var(--green)', c.buyImbalance]] as const).map(([volume, left, fill, outlined], side) => (
                            <g key={fill} data-imbalance={outlined || undefined}>
                              <rect x={left} y={top + 0.5} width={CELL} height={ROW - 1} fill={fill} fillOpacity={shade(volume, most)} />
                              {outlined && <rect x={left + 0.8} y={top + 1.3} width={CELL - 1.6} height={ROW - 2.6} fill="none" stroke={fill} strokeWidth="1.8" />}
                              <text x={side ? left + 4 : left + CELL - 4} y={top + ROW / 2 + 4} textAnchor={side ? 'start' : 'end'} fontWeight={outlined || c.poc ? 700 : 400} fill="var(--text)">{compact(volume)}</text>
                            </g>
                          ))}
                          {c.poc && <path d={`M${cx - 7 - CELL} ${top}h3v${ROW}h-3zM${cx + 4 + CELL} ${top}h3v${ROW}h-3z`} fill="var(--accent)" />}
                        </g>
                      );
                    })}
                    <g textAnchor="middle">
                      <text x={cx} y={FOOT + 18} fontWeight="700" fill={cells.delta < 0 ? 'var(--down-text)' : 'var(--up-text)'}>{signed(cells.delta)}</text>
                      <text x={cx} y={FOOT + 34} fill="var(--muted)">{compact(cells.total)}</text>
                      <text x={cx} y={FOOT + 52} fill="var(--muted)">{footprintTime(i)}</text>
                    </g>
                  </g>
                );
              })}
              <path d={`M0 ${FOOT}H820`} stroke="var(--border2)" />
            </svg>
          </div>
          <p className="pt-1.5 text-[13px] text-muted">Under each candle: delta (bought minus sold), then the total.</p>
        </div>
        <div className="text-[14px]">
          <h3 className="pb-1 text-[16px] font-semibold">How to read it</h3>
          <ul>
            {([
              ['Sold on the left, bought on the right.', 'Each row is one price. Darker means more shares.', <svg key="s" width="46" height="22" aria-hidden="true"><rect y="1" width="21" height="20" fill="var(--red)" fillOpacity=".55" /><rect x="25" y="1" width="21" height="20" fill="var(--green)" fillOpacity=".5" /></svg>],
              ['An outline is an imbalance.', `One side was at least ${ratio} times the other, one row away.`, <svg key="i" width="46" height="22" aria-hidden="true"><rect x="10" y="2" width="26" height="18" fill="var(--green)" fillOpacity=".4" stroke="var(--green)" strokeWidth="2.5" /></svg>],
              ['Purple edges', 'mark the price where the most was traded.', <svg key="p" width="46" height="22" aria-hidden="true"><rect x="4" y="1" width="38" height="20" fill="var(--hover)" /><path d="M4 1h4v20H4zM38 1h4v20h-4z" fill="var(--accent)" /></svg>],
            ] as const).map(([name, text, mark]) => <li key={name} className="flex gap-3 border-b border-border py-2.5"><span className="shrink-0 pt-0.5">{mark}</span><p><b className="font-semibold">{name}</b> {text}</p></li>)}
          </ul>
          <p className="pt-3"><b>In the shaded candle</b> buyers took {bought}% of the shares. Two candles later the delta turns red while price is still high.</p>
          <p className="pt-3 text-[13px] text-muted">The exchange does not report which side started a trade. StartOva works it out from the price and the quote, and always marks it Estimated.</p>
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(230px,100%),1fr))] gap-x-7 gap-y-3.5 pt-5 text-[14px]">
        <p><b>Four charts side by side.</b> Pick each stock, on NSE or BSE, or open one alone.</p>
        <p><b>1, 5 or 15 minutes.</b> New numbers arrive every two seconds while the market is open.</p>
        <p><b>Recorded live, for a chosen list.</b> Up to 20 names have a footprint. Other stocks show normal candles.</p>
      </div>
    </Band>
  );
}
