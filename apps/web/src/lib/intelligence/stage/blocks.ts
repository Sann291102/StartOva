import { candlePaths } from './draw';
import { SESSION_SLOTS, istDay, slotLabel, slotOf, type StageBar, type StageStock } from './model';

/** GET /workstation/stage/blocks, as services/api/src/workstation/stage-blocks.ts builds it. */
export interface StageBlock {
  top: number;
  bottom: number;
  formedAt: string;
  status: 'fresh' | 'touched' | 'broken';
  touches: number;
  brokenAt: string | null;
}
export interface StockBlocks { symbol: string; lastClosedAt: string; bull: StageBlock | null; bear: StageBlock | null }
export type StageBlocksResponse = { status: 'ok'; stocks: StockBlocks[] } | { status: 'disabled'; reason: string };
export type BlockSide = 'bull' | 'bear';

/** The side of today's move. A stock that has not moved shows the block that formed last. */
export function sideOf(pct: number, row: StockBlocks | undefined): BlockSide {
  if (pct !== 0) return pct > 0 ? 'bull' : 'bear';
  return row?.bear && (!row.bull || row.bear.formedAt > row.bull.formedAt) ? 'bear' : 'bull';
}

/** A candle is named after its end, as everywhere on the stage. The day is left out when it is `day`. */
export function candleName(iso: string, day: string | null): string {
  const t = Date.parse(iso);
  const slot = slotOf(t);
  const time = slot === null ? '' : slotLabel(slot);
  if (istDay(t) === day) return time;
  return `${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}, ${time}`;
}

/** What happened to it since. Facts of closed candles, never what may come. */
export function blockStory(b: StageBlock, day: string | null): string {
  const formed = `Formed ${candleName(b.formedAt, day)}.`;
  if (b.status === 'broken') return `${formed} ${b.brokenAt ? `A candle closed beyond it at ${candleName(b.brokenAt, day)}.` : 'A candle has closed beyond it.'}`;
  if (b.touches === 0) return `${formed} The price has not come back to it.`;
  return `${formed} The price came back to it ${b.touches === 1 ? 'once' : b.touches === 2 ? 'twice' : `${b.touches} times`}.`;
}

/** Where the price is against it. */
export function distance(b: StageBlock, price: number): string {
  if (price >= b.bottom && price <= b.top) return 'The price is inside it now';
  const edge = price > b.top ? b.top : b.bottom;
  return `The price is ${(Math.abs(price - edge) / edge * 100).toFixed(2)}% ${price > b.top ? 'above' : 'below'} it`;
}

export interface Box { x: number; y: number; w: number; h: number }
export interface BlockPicture {
  /** The day as candles, or as the line of its closes while the candles are still to come. */
  up: string;
  down: string;
  line: string;
  /** The block inside the box; null when there is none, or when it lies beyond the picture. */
  band: Box | null;
  /** It lies too far from today's prices to be drawn to scale. */
  beyond: 'above' | 'below' | null;
  /** It is older than this day, so it comes in from the left edge. */
  older: boolean;
}

/** Today's candles with the block at its true height. A block further away than the day is high is named, not drawn. */
export function blockPicture(stock: StageStock, bars: readonly StageBar[] | undefined, block: StageBlock | null, day: string, box: Box): BlockPicture {
  const closes = (stock.path ?? []).map((v) => (v === null ? null : stock.previousClose * (1 + v / 100)));
  const seen = bars?.length ? bars.flatMap((b) => [b.l, b.h]) : closes.filter((v): v is number => v !== null);
  let low = Math.min(stock.ltp, ...seen);
  let high = Math.max(stock.ltp, ...seen);
  const tall = Math.max(high - low, stock.ltp * 0.002);
  const beyond = !block ? null : block.bottom > high + tall ? 'above' : block.top < low - tall ? 'below' : null;
  if (block && !beyond) { low = Math.min(low, block.bottom); high = Math.max(high, block.top); }
  const room = Math.max(high - low, stock.ltp * 0.001) * 0.05;
  low -= room;
  high += room;
  const step = box.w / SESSION_SLOTS;
  const y = (v: number) => box.y + ((high - v) / (high - low)) * box.h;
  let pen = false;
  const line = bars?.length ? '' : closes.map((v, k) => {
    if (v === null) { pen = false; return ''; }
    const d = `${pen ? 'L' : 'M'}${(box.x + (k + 0.5) * step).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
    return d;
  }).join('');
  const candles = bars?.length ? candlePaths(bars, slotOf, Infinity, box, low, high) : { up: '', down: '' };
  const older = !!block && istDay(Date.parse(block.formedAt)) !== day;
  let band: Box | null = null;
  if (block && !beyond) {
    const at = (iso: string) => box.x + (slotOf(Date.parse(iso)) ?? 0) * step;
    const from = older ? box.x : at(block.formedAt);
    const until = block.brokenAt && istDay(Date.parse(block.brokenAt)) === day ? at(block.brokenAt) + step : box.x + box.w;
    band = { x: from, y: y(block.top), w: Math.max(step, until - from), h: Math.max(1.5, y(block.bottom) - y(block.top)) };
  }
  return { ...candles, line, band, beyond, older };
}
