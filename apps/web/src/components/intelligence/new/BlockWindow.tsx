'use client';

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Change, cn } from '@startova/ui';
import { fmt } from '@/lib/format';
import { blockPicture, blockStory, candleName, distance, sideOf, type StageBlock } from '@/lib/intelligence/stage/blocks';
import { istDay, type StageBar, type StageStock } from '@/lib/intelligence/stage/model';
import { useStageBars, type BlocksRead } from './useStageDay';

/** Candles are asked for only when the pointer rests on a stock, not for every line it passes. */
const REST_MS = 160;
const BOX = { x: 0, y: 0, w: 200, h: 70 };

export interface Spot { x: number; y: number }

interface Props {
  stock: StageStock;
  blocks: BlocksRead;
  /** Candles the picture already has. */
  bars: StageBar[] | undefined;
  /** False in the past of the day: a block of now says nothing about then. */
  newest: boolean;
  /** Where the pointer is inside the picture; it moves without a new drawing of the page. */
  spot: RefObject<Spot | null>;
  phone: boolean;
}

/** The order block of the stock under the pointer, in a small window beside it. */
export function BlockWindow({ stock, blocks, bars: had, newest, spot, phone }: Props) {
  const [rested, setRested] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setRested(stock.symbol), REST_MS);
    return () => clearTimeout(t);
  }, [stock.symbol]);
  const read = useStageBars(rested === stock.symbol ? [stock.symbol] : [], newest && !had && rested === stock.symbol);
  const bars = had ?? read.get(stock.symbol);

  const box = useRef<HTMLElement>(null);
  // Beside the pointer, on the side with more room, and never outside the picture.
  useLayoutEffect(() => {
    const el = box.current;
    const parent = el?.offsetParent as HTMLElement | null;
    if (!el || !parent || phone) return undefined;
    const put = () => {
      const [w, h] = [parent.clientWidth, parent.clientHeight];
      const at = spot.current ?? { x: w * 0.05, y: h * 0.4 };
      const x = at.x + 22 + el.offsetWidth > w ? at.x - 22 - el.offsetWidth : at.x + 22;
      const y = Math.max(4, Math.min(h - el.offsetHeight - 4, at.y - el.offsetHeight / 2));
      el.style.transform = `translate(${Math.round(Math.max(0, x))}px, ${Math.round(y)}px)`;
    };
    put();
    const seen = new ResizeObserver(put);
    seen.observe(el);
    parent.addEventListener('pointermove', put);
    return () => { seen.disconnect(); parent.removeEventListener('pointermove', put); };
  }, [phone, spot]);

  const row = blocks.of.get(stock.symbol);
  const side = sideOf(stock.pct, row);
  const block = row?.[side] ?? null;
  const name = `${side === 'bull' ? 'Bullish' : 'Bearish'} order block`;
  return (
    <aside
      ref={box} data-testid="stage-block" data-symbol={stock.symbol} data-side={side} data-block={!newest ? 'past' : block ? block.status : row ? 'none' : blocks.state} aria-label={`${name} of ${stock.symbol}`}
      className={cn('pointer-events-none border border-border2 bg-card p-2 text-[12px] leading-snug', phone ? 'mt-2 rounded-card' : 'absolute left-0 top-0 z-[4] w-[218px] rounded-control shadow-elev3')}
    >
      <p className="flex items-baseline justify-between gap-2"><b className="truncate text-[13px]">{stock.symbol}</b><span className="tabular-nums">₹{fmt(stock.ltp)} <Change value={stock.pct} className="text-[12px]" /></span></p>
      {!newest ? <p className="pt-1 text-muted">The order block is shown at the newest moment of the day only.</p> : <Body stock={stock} side={side} name={name} block={block} read={!!row} lastClosedAt={row?.lastClosedAt ?? null} state={blocks.state} bars={bars} />}
    </aside>
  );
}

const WHY = { loading: 'Reading the order blocks.', error: 'The order blocks cannot be read right now.', ok: 'Its order block has not been read yet.' } as const;

function Body({ stock, side, name, block, read, lastClosedAt, state, bars }: { stock: StageStock; side: 'bull' | 'bear'; name: string; block: StageBlock | null; read: boolean; lastClosedAt: string | null; state: BlocksRead['state']; bars: StageBar[] | undefined }) {
  const day = bars?.length ? istDay(bars[0]!.t) : lastClosedAt ? istDay(Date.parse(lastClosedAt)) : '';
  const p = blockPicture(stock, bars, block, day, BOX);
  const colour = side === 'bull' ? 'var(--candle-up)' : 'var(--candle-down)';
  return (
    <>
      <svg viewBox={`0 0 ${BOX.w} ${BOX.h}`} className="mt-1.5 block w-full bg-bg" aria-hidden="true">
        {p.band && <rect data-testid="stage-block-band" x={p.band.x} y={p.band.y} width={p.band.w} height={p.band.h} fill={colour} opacity=".24" />}
        {p.up && <path d={p.up} fill="var(--candle-up)" stroke="var(--candle-up)" strokeWidth=".6" />}
        {p.down && <path d={p.down} fill="var(--candle-down)" stroke="var(--candle-down)" strokeWidth=".6" />}
        {p.line && <path d={p.line} fill="none" stroke="var(--muted)" strokeWidth="1.2" />}
        {p.band && <path d={`M${p.band.x} ${p.band.y}h${p.band.w}M${p.band.x} ${p.band.y + p.band.h}h${p.band.w}${p.older ? '' : `M${p.band.x} ${p.band.y}v${p.band.h}`}`} stroke={colour} strokeWidth="1.2" fill="none" />}
      </svg>
      {!read ? <p className="pt-1.5 text-muted">{WHY[state]}</p> : !block ? <p className="pt-1.5">No {name.toLowerCase()} stands on the 5-minute candles of the last five days.</p> : (
        <>
          <p className="pt-1.5"><b>{name}</b><span className="block tabular-nums">{fmt(block.bottom)} to {fmt(block.top)}</span></p>
          <p className="pt-0.5">{blockStory(block, day)} {distance(block, stock.ltp)}.{p.beyond && ` It lies ${p.beyond} this picture.`}</p>
        </>
      )}
      {read && lastClosedAt && <p className="pt-1 text-muted">Read until the {candleName(lastClosedAt, day)} candle</p>}
    </>
  );
}
