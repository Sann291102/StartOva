/**
 * Typed runtime bridge between Tara (`useAssistant`) and interactive Vela
 * charts (`VelaChartView`).
 *
 * Stored in a `Map<seriesKey, controller>` rather than a single global slot so
 * sibling charts on multi-chart screens can never clobber or hijack the chart
 * named by `chartContext.seriesKey`. Only primary chart surfaces opt in via
 * `registerControl`.
 *
 * Deliberately minimal and read/annotate-only:
 * - add/remove a registered native Vela indicator (by id)
 * - list active native indicators (so `verify.ts` reads real chart state)
 * - query Vela's live registered indicator catalog
 * - clear manual user drawings (and persist the cleared state)
 * No order, account, broker, or arbitrary script execution API exists here.
 */

import type { Inputs } from './indicatorEntry';
import { INDICATOR_GROUPS } from './indicatorGroups';
import type { IndicatorReading } from './readingRenderer';

export interface NativeIndicatorSummary {
  type: string;
  title: string;
  supported: boolean;
  present: boolean;
}

export interface VelaChartController {
  seriesKey: string;
  /** One with the same type and settings that is there already is left alone; `isNew` tells. */
  addIndicator(type: string, inputs?: Inputs): { ok: boolean; error?: string; present: string[]; id?: string; isNew?: boolean };
  /** What an indicator on the chart shows, or null while it is still being calculated. */
  read(id: string): IndicatorReading | null;
  /** Send the star along the curve of an indicator. False when it does not move. */
  follow(id: string, line?: string): boolean;
  /**
   * Move closer to these times when the bars are too small to see, in 650 ms. The view the
   * person had comes back when they touch the chart. False when it is close enough already.
   */
  closer(range: { from: number; to: number }, smooth: boolean): Promise<boolean>;
  /** The part on screen, in epoch seconds, or null before the first paint. */
  view(): { from: number; to: number } | null;
  /** Hide the bars after this time and play them again, one by one. Ends early on a touch. */
  replay(from: number, msPerBar: number): Promise<void>;
  /** The averages on the chart, oldest first. */
  averages(): Average[];
  /** Take one indicator off by its own id, whoever else has the same type. */
  removeById(id: string): boolean;
  removeIndicator(type: string): { ok: boolean; removed: number; present: string[] };
  listIndicators(): string[];
  availableIndicators(): Promise<NativeIndicatorSummary[]>;
  clearManualDrawings(): void;
  /** Put a drawing tool of the library on the chart, at these times (epoch seconds). Its id, or null. */
  placeTool(type: string, anchors: ReadonlyArray<{ time: number; price: number }>): string | null;
  /** Take a tool in hand: the person's next clicks place it. */
  armTool(type: string): boolean;
  armedTool(): string | null;
  /** The library's drawings on the chart, whoever made them. */
  toolsOn(): Array<{ id: string; type: string }>;
  removeTools(ids: readonly string[]): void;
}

export interface Average { id: string; type: string; length: number | null }

const controllers = new Map<string, VelaChartController>();

export function registerVelaController(controller: VelaChartController): void {
  controllers.set(controller.seriesKey, controller);
}

export function unregisterVelaController(seriesKey: string, controller?: VelaChartController): void {
  const existing = controllers.get(seriesKey);
  if (!existing) return;
  if (controller && existing !== controller) return;
  controllers.delete(seriesKey);
}

/**
 * Look up the controller for the exact active `seriesKey` (from
 * `chartContext`). Returns null when no `seriesKey` matches, never falling back
 * to an unrelated sibling chart.
 */
export function getVelaController(seriesKey: string | null | undefined): VelaChartController | null {
  if (!seriesKey) return null;
  return controllers.get(seriesKey) ?? null;
}

/**
 * Common plain-language names -> verified Vela native indicator IDs
 * (checked against `IndicatorPickerBar.tsx` and the installed `@luxalgo/vela`
 * build). Anything outside this list can still be passed by the LLM if it is
 * kebab-case (`^[a-z0-9][a-z0-9-]{0,47}$`) — execution verifies against Vela's
 * live `availableNativeIndicators()` catalog before calling `addNativeIndicator`.
 */
export interface IndicatorName {
  /** What Tara and the model call it. Mostly the type of the library. */
  id: string;
  label: string;
  aliases: readonly string[];
  /** Questions that mean this indicator without naming it. */
  ask?: RegExp;
  /** When it is a library type with settings of its own. */
  type?: string;
  inputs?: Inputs;
}

export const VELA_INDICATOR_ALIASES: readonly IndicatorName[] = [
  { id: 'vpvr', label: 'Volume Profile (VPVR)', aliases: ['vpvr', 'volume profile'] },
  { id: 'vwap', label: 'VWAP', aliases: ['vwap', 'volume weighted average price'] },
  { id: 'bollinger-bands', label: 'Bollinger Bands', aliases: ['bollinger bands', 'bollinger', 'bb bands', 'bb'] },
  { id: 'supertrend', label: 'SuperTrend', aliases: ['supertrend', 'super trend'] },
  { id: 'rsi', label: 'RSI', aliases: ['rsi', 'relative strength index'] },
  { id: 'macd', label: 'MACD', aliases: ['macd'] },
  { id: 'average-true-range', label: 'ATR', aliases: ['average true range', 'atr'], ask: /\bhow (much|far)\b.*\b(moves?|range)\b.*\b(per|each|a|every) (bar|candle)\b/i },
  { id: 'ichimoku-cloud', label: 'Ichimoku Cloud', aliases: ['ichimoku cloud', 'ichimoku'] },
  { id: 'pivot-points', label: 'Pivot Points', aliases: ['pivot points', 'pivots', 'pivot'] },
  { id: 'stochastic', label: 'Stochastic', aliases: ['stochastic', 'stoch'] },
  { id: 'stochastic-rsi', label: 'Stochastic RSI', aliases: ['stochastic rsi', 'stoch rsi'] },
  { id: 'average-directional-index', label: 'ADX', aliases: ['average directional index', 'adx'] },
  { id: 'moving-average', label: 'Moving Average', aliases: ['moving average', 'ma'] },
  { id: 'ema', label: 'EMA', aliases: ['exponential moving average', 'ema'] },
  { id: 'sma', label: 'SMA', aliases: ['simple moving average', 'sma'] },
  { id: 'hull-average', label: 'Hull average', aliases: ['hull moving average', 'hull average', 'hull', 'hma'], type: 'moving-average', inputs: { maType: 'HMA', length: 16 } },
  { id: 'average-ribbon', label: 'Average ribbon', aliases: ['average ribbon', 'moving average ribbon', 'ema ribbon', 'ribbon'], type: 'moving-average-triple', inputs: { maType: 'EMA', length1: 8, length2: 21, length3: 34 } },
  { id: 'ma-envelope', label: 'Envelope', aliases: ['moving average envelope', 'envelopes', 'envelope'], ask: /\b\d+(\.\d+)?\s*(%|percent)\s+(lines?|bands?)\b/i },
  { id: 'chandelier-exit', label: 'Chandelier line', aliases: ['chandelier line', 'chandelier exit', 'chandelier'] },
  { id: 'commodity-channel-index', label: 'CCI', aliases: ['commodity channel index', 'cci'] },
  { id: 'money-flow-index', label: 'MFI', aliases: ['money flow index', 'mfi'] },
  { id: 'on-balance-volume', label: 'OBV', aliases: ['on balance volume', 'on-balance volume', 'obv'] },
  { id: 'chaikin-money-flow', label: 'CMF', aliases: ['chaikin money flow', 'cmf'] },
  { id: 'rate-of-change', label: 'ROC', aliases: ['rate of change', 'roc'], ask: /\bhow fast\b.*\b(moving|move|going)\b/i },
  { id: 'williams-percent-r', label: 'Williams %R', aliases: ['williams percent r', 'williams %r', 'williams r'] },
  { id: 'awesome-oscillator', label: 'Awesome Oscillator', aliases: ['awesome oscillator', 'ao'] },
  { id: 'aroon', label: 'Aroon', aliases: ['aroon'] },
  { id: 'trix', label: 'TRIX', aliases: ['trix'] },
  { id: 'choppiness-index', label: 'Choppiness', aliases: ['choppiness index', 'choppiness'], ask: /\btrending or (choppy|sideways|ranging)\b|\bis (it|this|the market) choppy\b/i },
  { id: 'donchian-channels', label: 'Donchian Channels', aliases: ['donchian channels', 'donchian'], ask: /\b20[\s-](bar|day|candle) high and low\b/i },
  { id: 'keltner-channels', label: 'Keltner Channels', aliases: ['keltner channels', 'keltner'] },
  { id: 'parabolic-sar', label: 'Parabolic SAR', aliases: ['parabolic sar', 'psar', 'sar'], ask: /\b(?:add|show|put|draw)\s+(?:me\s+)?the\s+(?:sar\s+)?dots\b/i },
  { id: '52-week-high-low', label: '52-week high and low', aliases: ['52-week high and low', '52 week high and low', '52-week high low'], ask: /\b52[\s-]?weeks?\b.*\b(high|low)s?\b/i },
  { id: 'zigzag', label: 'Zigzag', aliases: ['zigzag', 'zig zag'], ask: /\b(join|connect)\b.*\bswings?\b/i },
  { id: 'volume', label: 'Volume', aliases: ['volume'] },
];

const known = new Map(VELA_INDICATOR_ALIASES.map((e) => [e.id, e]));
/** The library's other indicators, by their own names: "chaikin oscillator", "know sure thing". */
export const OTHER_INDICATORS: readonly IndicatorName[] = INDICATOR_GROUPS.flatMap((g) => g.types)
  .filter((type) => !known.has(type))
  .map((type) => ({ id: type, label: type.split('-').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' '), aliases: [type.replace(/-/g, ' ')] }));

/** What the library has to be asked for. */
export function libraryIndicator(id: string): { type: string; inputs?: Inputs } {
  const entry = known.get(id);
  return { type: entry?.type ?? id, inputs: entry?.inputs };
}

/** The averages that are drawn over the candles and take a number of bars. */
export const AVERAGE_TYPES: readonly string[] = ['sma', 'ema', 'moving-average'];

/** A number of bars an average can have, or null. */
export function averageLength(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 2 && v <= 500 ? v : null;
}

export const VELA_INDICATOR_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

export function isValidVelaIndicatorId(id: string): boolean {
  return VELA_INDICATOR_ID_RE.test(id);
}

/** Label for an indicator id, falling back to a readable title-cased form. */
export function velaIndicatorLabel(id: string): string {
  const known = VELA_INDICATOR_ALIASES.find((e) => e.id === id);
  if (known) return known.label;
  return id
    .split('-')
    .map((part) => (part.length ? part[0]!.toUpperCase() + part.slice(1) : part))
    .join(' ');
}
