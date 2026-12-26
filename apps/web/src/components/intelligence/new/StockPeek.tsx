'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { Change, LineIcon, SegmentedControl, Tag, cn } from '@startova/ui';
import { chartId, useFootprintBars, useFootprintStatus, type FootprintChart } from '@/lib/intelligence/footprint/api';
import { buildCells, fitSteps, type FootprintSeriesBar } from '@/lib/intelligence/footprint/rows';
import { rupees, whole } from '@/lib/intelligence/stage/day';
import { candlePaths } from '@/lib/intelligence/stage/draw';
import { SESSION_SLOTS, type StageStock } from '@/lib/intelligence/stage/model';
import { peekBars, peekSlot, type PeekMinutes } from '@/lib/intelligence/stage/peek';
import { useStageBarsRead } from './useStageDay';

export type { PeekMinutes };

/** Where it stands, in units of the picture: its left edge, and its top or its bottom. */
export type Spot = { x: number; top: number } | { x: number; bottom: number };

/** The mouse has to rest this long on a stock, so that a way across the picture opens nothing. */
const REST_MS = 260;
/** Off the stocks it stays this long, so that the mouse can get to it. */
const LEAVE_MS = 450;

/** Which stock the small chart is open for. A mouse opens it; keys and fingers have the footprint and the record of the stock. */
export function usePeek(off: boolean, spotOf: (symbol: string) => Spot) {
  const [open, setOpen] = useState<{ symbol: string; spot: Spot } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const under = useRef<string | null>(null);
  /** Closed with Escape: it does not come back until the mouse has been on something else. */
  const shut = useRef<string | null>(null);
  const place = useRef(spotOf);
  place.current = spotOf;

  const stay = useCallback(() => clearTimeout(timer.current), []);
  const point = useCallback((symbol: string | null) => {
    clearTimeout(timer.current);
    under.current = symbol;
    if (symbol !== shut.current) shut.current = null;
    else if (symbol !== null) return;
    timer.current = setTimeout(() => setOpen((o) => (symbol === null ? null : o?.symbol === symbol ? o : { symbol, spot: place.current(symbol) })), symbol === null ? LEAVE_MS : REST_MS);
  }, []);
  const close = useCallback(() => { clearTimeout(timer.current); shut.current = under.current; setOpen(null); }, []);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { if (off) { clearTimeout(timer.current); setOpen(null); } }, [off]);
  useEffect(() => {
    if (!open) return undefined;
    // Before the page's own Escape, which leaves full screen.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open, close]);
  return { open: off ? null : open, point, stay, close };
}

const IST = 'Asia/Kolkata';
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: IST });
const date = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: IST });

/** The two cards in units of the picture, and the plot in the first of them. */
const CARD = { w: 404, h: 234 };
const SIDE_W = 236;
const BOTH_W = CARD.w + 9 + SIDE_W;
const PLOT = { x: 12, y: 50, w: 338, h: 158 };
const ROWS = 8;
const NONE: FootprintSeriesBar[] = [];
const px = (n: number) => `calc(var(--p)*${n})`;

interface Props {
  stock: StageStock;
  spot: Spot;
  minutes: PeekMinutes;
  onMinutes: (m: PeekMinutes) => void;
  /** This server records footprints, and this person may see them. */
  recorded: boolean;
  marketOpen: boolean;
  /** The 5-minute candle the strip of moments stands on, when that is not the newest one. */
  at: number | null;
}

/**
 * The day of one stock beside its place on the stage, and on the right the footprint of its
 * newest candle, or of the one that is clicked. With the strip of moments on an earlier one
 * the candle is that of the moment, and the words say that the chart has the whole day. What
 * was sold and bought is shown only where it was recorded; it is never worked out from a candle.
 */
export function StockPeek({ stock, spot, minutes, onMinutes, recorded, marketOpen, at: moment }: Props) {
  const { symbol } = stock;
  const status = useFootprintStatus(recorded).data;
  const instrument = status?.instruments.find((i) => i.key === `NSE:${symbol}`);
  const chart: FootprintChart = { key: `NSE:${symbol}`, minutes };
  const read = useFootprintBars(instrument ? [chart] : []);
  const rows = read.data?.series[chartId(chart)] ?? NONE;
  const day = useStageBarsRead([symbol], true);
  const plain = day.bars.get(symbol);
  const bars = useMemo(() => peekBars(plain ?? [], rows, minutes), [plain, rows, minutes]);

  /** The candle on the right: that of the moment on the stage goes on with it; null after it was closed. */
  const [picked, setPicked] = useState<number | 'stage' | null>('stage');
  const newest = bars[bars.length - 1];
  const own = (moment === null ? undefined : bars.find((b) => peekSlot(b.time, minutes) === Math.floor(moment / (minutes / 5)))) ?? newest;
  const bar = picked === 'stage' ? own : bars.find((b) => b.time === picked);

  const before = stock.previousClose;
  const [low, high] = [Math.min(before, stock.ltp, ...bars.map((b) => b.low)), Math.max(before, stock.ltp, ...bars.map((b) => b.high))];
  const room = (high - low) * 0.03 || 1;
  const y = (n: number) => PLOT.y + ((high + room - n) / (high - low + 2 * room)) * PLOT.h;
  const slots = SESSION_SLOTS / (minutes / 5);
  const step = PLOT.w / slots;
  const paths = candlePaths(bars.map((b) => ({ t: b.time, o: b.open, h: b.high, l: b.low, c: b.close, v: 0 })), (t) => peekSlot(t, minutes), Infinity, PLOT, low - room, high + room, slots);
  const at = (now: number) => (now >= y(before) ? Math.max(now, y(before) + 13) : Math.min(now, y(before) - 13));
  const live = read.data?.status ?? status;
  const late = !!instrument && !!live?.marketOpen && (live.feed.state !== 'connected' || read.isError);
  const today = !newest || date(newest.time) === date(Date.now());

  const pick = (e: MouseEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const n = Math.floor(((e.clientX - r.left) / r.width) * slots);
    const hit = bars.find((b) => peekSlot(b.time, minutes) === n);
    if (hit) setPicked(hit === own ? 'stage' : hit.time);
  };
  const style: Record<string, string> = {
    '--p': 'max(1px, var(--u))',
    left: `min(calc(var(--u)*${spot.x}), calc(100% - var(--p)*${BOTH_W}))`,
    ...('top' in spot ? { top: `min(calc(var(--u)*${spot.top}), calc(100% - var(--p)*${CARD.h}))` } : { bottom: `calc(100% - var(--u)*${spot.bottom})` }),
    fontSize: px(12.5),
    gap: px(9),
  };
  const card = 'relative overflow-hidden rounded-[8px] border border-border2 bg-card shadow-elev3';

  return (
    <section data-peek="" data-testid="stage-peek" data-symbol={symbol} data-minutes={minutes} data-candles={bars.length} role="group" aria-label={`Chart of ${symbol}`} className="absolute z-[4] flex cursor-default" style={style}>
      <div className={card} style={{ width: px(CARD.w), height: px(CARD.h) }}>
        <div className="absolute inset-x-0 top-0 flex items-start justify-between" style={{ padding: `${px(7)} ${px(12)}` }}>
          <div className="min-w-0 leading-[1.3]">
            <p className="flex items-baseline gap-1.5 font-bold" style={{ fontSize: px(14) }}>{symbol}<Change value={stock.pct} />{moment !== null && <span className="font-normal text-muted" style={{ fontSize: px(11.5) }}>{marketOpen ? 'now' : 'at the close'}</span>}{live?.testData && instrument && <Tag tone="accent">TEST DATA</Tag>}</p>
            <p className="text-muted" style={{ fontSize: px(11.5) }}>{!today && `${date(newest!.time)}. `}{bars.length > 0 ? `${moment === null ? '' : 'The whole day. '}Click another candle to change it` : day.waiting ? 'Loading the candles' : 'No candles read'}</p>
          </div>
          <SegmentedControl label="Candle length" value={String(minutes)} onChange={(v) => { setPicked('stage'); onMinutes(Number(v) as PeekMinutes); }} options={[{ value: '5', label: '5m' }, { value: '15', label: '15m' }]} className="shrink-0 [&_button]:!min-h-[24px] [&_button]:!px-2.5 [&_button]:!py-0 [&_button]:!text-[12px]" />
        </div>
        <svg viewBox={`0 0 ${CARD.w} ${CARD.h}`} className="absolute inset-0 h-full w-full" fontSize="11.5" role="img" aria-label={`${bars.length} candles of ${minutes} minutes`} pointerEvents="none">
          {bar && <rect data-testid="stage-peek-at" x={PLOT.x + peekSlot(bar.time, minutes) * step} y={PLOT.y - 4} width={step} height={PLOT.h + 8} fill="var(--border)" opacity=".75" />}
          <path d={`M${PLOT.x} ${y(before).toFixed(1)}h${PLOT.w}`} stroke="var(--text)" strokeDasharray="3 3" opacity=".7" />
          <path d={paths.up} fill="var(--green)" stroke="var(--green)" strokeWidth=".9" /><path d={paths.down} fill="var(--red)" stroke="var(--red)" strokeWidth=".9" />
          <text x={PLOT.x + PLOT.w + 6} y={y(before) + 4} fill="var(--muted)">{whole(before)}</text>
          <text x={PLOT.x + PLOT.w + 6} y={at(y(stock.ltp)) + 4} fontWeight="700" fill="var(--text)">{whole(stock.ltp)}</text>
          <g fill="var(--muted)" textAnchor="middle">{[0, 24, 48, 72].map((n) => <text key={n} x={Math.max(PLOT.x + 12, PLOT.x + (n / (minutes / 5) + 0.5) * step)} y={PLOT.y + PLOT.h + 18}>{`${String(9 + n / 12).padStart(2, '0')}:15`}</text>)}</g>
          <rect data-testid="stage-peek-plot" x={PLOT.x} y={PLOT.y - 4} width={PLOT.w} height={PLOT.h + 8} fill="transparent" pointerEvents="all" className="cursor-pointer" onClick={pick} />
        </svg>
      </div>
      {bar && (
        <div className={cn(card, 'flex flex-col')} data-testid="stage-peek-candle" data-time={bar.time} data-rows={bar.rows.length} style={{ width: px(SIDE_W), height: px(CARD.h), padding: `${px(7)} ${px(8)}` }}>
          <div className="flex items-center justify-between leading-[1.3]">
            <b>{clock(bar.time)} to {clock(bar.time + minutes * 60_000)}</b>
            {late ? <Tag tone="amber" className="stage-amber ml-auto mr-1">Not live</Tag> : (instrument ? live?.marketOpen : marketOpen) && bar === newest && bar.time + minutes * 60_000 > (instrument ? live?.now ?? Date.now() : Date.now()) && <span className="ml-auto mr-1 text-muted" style={{ fontSize: px(11) }}>still growing</span>}
            <button type="button" onClick={() => setPicked(null)} aria-label="Close this candle" className="grid h-6 w-6 place-items-center rounded-tag hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><LineIcon name="close" /></button>
          </div>
          <Candle bar={bar} tick={instrument?.tickSize ?? 0.05} why={!recorded || (status && !instrument) ? `StartOva records no footprint of ${symbol}.` : live?.feed.state === 'unreachable' || read.isError ? 'The footprint recorder does not answer.' : !status || (!!instrument && (read.isPending || read.isPlaceholderData)) ? 'Loading the footprint.' : 'No footprint was recorded for this candle.'} />
        </div>
      )}
    </section>
  );
}

/** What was sold and bought at each price of a candle, or its plain numbers and why there is no more. */
function Candle({ bar, tick, why }: { bar: FootprintSeriesBar; tick: number; why: string }) {
  // The ratio marks an imbalance, which only the Footprint view shows.
  const all = buildCells(bar, { tick, steps: fitSteps(bar, tick, ROWS), ratio: Infinity });
  const count = (n: number) => n.toLocaleString('en-IN');
  if (!all) {
    return (
      <>
        <dl className="grid tabular-nums" style={{ gap: px(4), paddingTop: px(8) }} data-testid="stage-peek-plain">
          {([['Open', rupees(bar.open)], ['High', rupees(bar.high)], ['Low', rupees(bar.low)], ['Close', rupees(bar.close)], ...(bar.volume ? [['Shares traded', count(bar.volume)]] : [])] as const).map(([name, n]) => <div key={name} className="flex justify-between"><dt className="text-muted">{name}</dt><dd>{n}</dd></div>)}
        </dl>
        <p className="mt-auto leading-[1.3] text-muted" style={{ fontSize: px(11.5) }}>{why}{why.startsWith('Loading') ? '' : ' Its shares cannot be split into sold and bought.'}</p>
      </>
    );
  }
  const sold = (all.total - all.delta) / 2;
  const shade = (n: number, side: 'red' | 'green'): CSSProperties => ({ background: `color-mix(in srgb, var(--${side}) ${Math.round(8 + 40 * Math.sqrt(n / all.most))}%, transparent)`, height: px(17) });
  return (
    <>
      <table className="w-full table-fixed border-separate text-center tabular-nums leading-none" style={{ borderSpacing: `0 ${px(1)}`, fontSize: px(11.8) }} data-testid="stage-peek-rows">
        <thead><tr className="text-muted" style={{ height: px(17) }}><th scope="col" className="font-normal">Sold</th><th scope="col" className="font-normal">Price</th><th scope="col" className="font-normal">Bought</th></tr></thead>
        <tbody>
          {[...all.cells].reverse().map((c) => <tr key={c.from}><td style={shade(c.sell, 'red')}>{count(c.sell)}</td><th scope="row" className={c.poc ? 'font-bold' : 'font-normal'}>{rupees(c.from + tick / 2)}{c.poc && <span className="sr-only">, the most volume</span>}</th><td style={shade(c.buy, 'green')}>{count(c.buy)}</td></tr>)}
        </tbody>
      </table>
      <p className="mt-auto flex leading-[1.3]" style={{ gap: px(10) }} data-testid="stage-peek-sums"><span>Sold <b>{count(sold)}</b></span><span>Bought <b>{count(all.total - sold)}</b></span></p>
      <p className="leading-[1.3] text-muted" style={{ fontSize: px(11.5) }}>Sides are estimated.</p>
    </>
  );
}
