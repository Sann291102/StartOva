import type { Candle } from '@startova/types';
import {
  candleTime, type ChartDrawing, type CurveDrawing, type DotsDrawing, type DrawingDirection, type LevelDrawing, type LineDrawing, type MarkDrawing, type NoteDrawing, type ProfileDrawing, type RingDrawing, type ZoneDrawing,
} from '../drawings';
import type { VisibleRange } from '../fvg';
import type { StudyId } from './catalogue';

/** One value per bar for every line of an indicator, as the chart shows it. */
export type IndicatorLines = Record<string, ReadonlyArray<number | null>>;

/** What the app knows beside the bars, fetched only for the study that needs it (`STUDY_FACTS`). */
export interface StudyFacts {
  /** The next expiry of this instrument's contracts, from the option chain itself. */
  expiry?: Date | null;
  /** Contracts open per strike of that expiry. */
  strikes?: ReadonlyArray<{ strike: number; calls: number; puts: number }> | null;
  news?: ReadonlyArray<{ title: string; at: Date }> | null;
  /** The person's own paper orders that were filled, on this instrument. */
  fills?: ReadonlyArray<{ side: 'buy' | 'sell'; at: Date; price: number }> | null;
  /** When a rule of the person was reached today, and which one. */
  rule?: { name: string; at: Date } | null;
}

/** What a study may look at: the bars on the screen, and what Tara already drew there. */
export interface StudyInput {
  candles: readonly Candle[];
  lastPrice: number | null;
  drawings: readonly ChartDrawing[];
  /** 'live' while prices arrive. Anything else is said with the answer. */
  fresh: 'live' | 'closed' | 'delayed' | 'late' | 'none';
  /** The clock, so a test can choose it. */
  now: Date;
  /** Where it is traded: 'NSE', 'BINANCE'. Only an Indian exchange has a 9:15. */
  venue?: string | null;
  /** The indicators of `STUDY_NEEDS`, by the name given there. */
  lines?: Record<string, IndicatorLines>;
  facts?: StudyFacts;
  /** The part on screen, for the studies in `SEES`. */
  view?: VisibleRange | null;
}

/** One price of one bar a drawing stands on, and what it is there: "Broken high", "Close of the break". */
export interface DrawingPoint { role: string; price: number; time: number }

/** What later bars have to do before a drawing no longer counts. Checked by code on every question about it. */
export interface DrawingEnd {
  side: 'above' | 'below';
  /** A fixed price, or a line through two points for a drawing that slopes. */
  price: number;
  line?: { a: { time: number; price: number }; b: { time: number; price: number } };
  /** A close has to be beyond it, or price only has to reach it. */
  by: 'close' | 'touch';
  /** Closes taken back within this many bars do not count, as in the search for levels. */
  hold?: number;
  /** `over`: the reading is wrong from then on. `used`: price came back to it. `passed`: a later bar went further. */
  makes: 'over' | 'used' | 'passed';
}

/** What a finder knows about a drawing beside its shape. Every number is one it measured with. */
export interface DrawingFacts {
  /** In the words of the chart: "BOS", "Order block". */
  type: string;
  direction: DrawingDirection;
  /** The ids of the shapes that belong to it. */
  shapes: string[];
  points: DrawingPoint[];
  /** The bar that settled it. Later bars are judged from here. */
  settledAt: number;
  /** What settles such a drawing, or that nothing has yet. */
  settledBy: 'close-beyond' | 'swing' | 'visits' | 'gap' | 'shape' | 'open';
  seen: string[];
  ends: DrawingEnd[];
  strength?: 'strong' | 'medium' | 'weak';
}

/** Nothing drawn is an answer too: `drawings` is empty and `say` tells why. */
export interface StudyResult {
  drawings: ChartDrawing[];
  /** Said once the drawing is there. Every number comes from the same bars. */
  say: string;
  /** For the trace: what was looked at. */
  steps: string[];
  /** A few candles are too small to see from afar: the bars to move closer to. */
  closer?: { from: number; to: number };
  /** Play the newest bars again, from this one on. */
  replayFrom?: number;
  /** Said in place of `say` when motion is off and nothing was played. */
  sayStill?: string;
  /** One entry per thing that was found, for the record of what is drawn (`records.ts`). */
  facts?: DrawingFacts[];
}
export type Finder = (input: StudyInput) => StudyResult;

const formatter = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
export const price = (n: number) => formatter.format(n);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const percent = (part: number) => `${part > 0 ? '+' : part < 0 ? '−' : ''}${Math.abs(part).toFixed(2)}%`;
export const nothing = (say: string, ...steps: string[]): StudyResult => ({ drawings: [], say, steps });

/**
 * The bars that are finished, without the newest one while it can still move. A closed
 * market has only finished bars; otherwise a bar is finished when its time is over.
 */
export function finishedBars({ candles, fresh, now }: Pick<StudyInput, 'candles' | 'fresh' | 'now'>): readonly Candle[] {
  const last = candles.at(-1), before = candles.at(-2);
  if (!last || !before || fresh === 'closed') return candles;
  // The night between two days makes one step long, so the shortest of the newest counts.
  const length = Math.min(...candles.slice(-6).map((c, i, all) => (i ? c.timestamp.getTime() - all[i - 1]!.timestamp.getTime() : Infinity)));
  return last.timestamp.getTime() + length > now.getTime() ? candles.slice(0, -1) : candles;
}

/** Pens for one study on one chart: a place is a bar and a price, never a pixel. */
export function pens(id: StudyId, candles: readonly Candle[]) {
  let made = 0;
  /** A place belongs to its bar, so the same finding has the same id when it is found again. */
  const own = (at: number, direction: DrawingDirection) => ({ id: `${id}:${made++}:${time(at)}`, tag: 'study' as const, source: id, direction });
  const time = (bar: number) => candleTime(candles[Math.max(0, Math.min(candles.length - 1, Math.round(bar)))]!);
  type Spot = readonly [bar: number, price: number];
  return {
    time,
    note: (at: Spot, side: NoteDrawing['side'], label: string, direction: DrawingDirection = 'neutral'): NoteDrawing => ({ kind: 'note', ...own(at[0], direction), time: time(at[0]), price: at[1], side, label }),
    level: (value: number, from: number, label: string | undefined, direction: DrawingDirection = 'neutral', dashed = false): LevelDrawing => ({ kind: 'level', ...own(from, direction), price: value, fromTime: time(from), label, dashed }),
    line: (a: Spot, b: Spot, label: string | undefined, direction: DrawingDirection = 'neutral', more: { on?: boolean; dashed?: boolean } = {}): LineDrawing => ({ kind: 'line', ...own(a[0], direction), from: { time: time(a[0]), price: a[1] }, to: { time: time(b[0]), price: b[1] }, label, extendRight: more.on, dashed: more.dashed }),
    zone: (from: number, to: number | null, top: number, bottom: number, label: string | undefined, direction: DrawingDirection = 'neutral'): ZoneDrawing => ({ kind: 'zone', ...own(from, direction), startTime: time(from), endTime: to === null ? null : time(to), top, bottom, label }),
    /** Around whole bars, from the highest to the lowest of them. */
    ring: (from: number, to: number, label: string | undefined, direction: DrawingDirection = 'neutral'): RingDrawing => {
      const bars = candles.slice(from, to + 1);
      return { kind: 'ring', ...own(from, direction), fromTime: time(from), toTime: time(to), top: Math.max(...bars.map((c) => c.high)), bottom: Math.min(...bars.map((c) => c.low)), label };
    },
    dots: (at: readonly Spot[], direction: DrawingDirection = 'neutral', label?: string): DotsDrawing => ({ kind: 'dots', ...own(at[0]?.[0] ?? 0, direction), points: at.map(([bar, value]) => ({ time: time(bar), price: value })), label }),
    mark: (at: number, label: string, direction: DrawingDirection = 'neutral'): MarkDrawing => ({ kind: 'mark', ...own(at, direction), time: time(at), label }),
    curve: (values: ReadonlyArray<readonly [bar: number, price: number]>, label: string, direction: DrawingDirection = 'neutral'): CurveDrawing => ({ kind: 'curve', ...own(values[0]?.[0] ?? 0, direction), points: values.map(([bar, value]) => ({ time: time(bar), price: value })), label }),
    profile: (from: number, rows: ProfileDrawing['rows'], label: string): ProfileDrawing => ({ kind: 'profile', ...own(from, 'neutral'), fromTime: time(from), rows, label }),
  };
}

/** The shapes of one finding, by their ids. */
export const shapesOf = (...drawings: readonly ChartDrawing[]): string[] => drawings.map((d) => d.id);

/** What would show that a reading was wrong. Said with every pattern. */
export const endsAt = (side: 'above' | 'below', what: string) => ` A close ${side} ${what} would end this reading.`;

// --- days ------------------------------------------------------------------

const IST_MS = 5.5 * 3_600_000;
/** The calendar day in India, whatever the clock of the computer says. */
export const indianDay = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
/** Minutes since midnight in India. */
export const indianMinute = (d: Date) => Math.floor(((d.getTime() + IST_MS) % 86_400_000) / 60_000);
const dayWords = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long' });
export const dayName = (d: Date) => dayWords.format(d);

export interface Day { from: number; to: number; open: number; high: number; low: number; close: number; date: Date }

/** Crypto counts its days in world time (UTC). Everything else here is traded in India. */
const worldTime = (venue?: string | null) => venue?.toUpperCase() === 'BINANCE';
export const marketDay = (d: Date, venue?: string | null) => (worldTime(venue) ? d.toISOString().slice(0, 10) : indianDay(d));

/** The days on the chart, oldest first, or null when one bar is a day or more. */
export function daysOf(candles: readonly Candle[], venue?: string | null): Day[] | null {
  const out: Day[] = [];
  let key = '';
  candles.forEach((c, i) => {
    const day = marketDay(c.timestamp, venue);
    const last = out.at(-1);
    if (day !== key || !last) {
      out.push({ from: i, to: i, open: c.open, high: c.high, low: c.low, close: c.close, date: c.timestamp });
      key = day;
    } else {
      last.to = i;
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
    }
  });
  return out.length && candles.length / out.length >= 2 ? out : null;
}
export const NEEDS_SHORT_BARS = 'This needs bars shorter than a day. Choose 5m or 15m and ask me again.';
const INDIAN = ['NSE', 'BSE'];
/** Only a stock exchange opens at 9:15. An unknown place counts as one while its bars start then. */
export const hasIndianHours = (venue: string | null | undefined, day: Day | undefined) => (venue ? INDIAN.includes(venue.toUpperCase()) : true) && !!day && indianMinute(day.date) >= 9 * 60 && indianMinute(day.date) <= 9 * 60 + 20;
