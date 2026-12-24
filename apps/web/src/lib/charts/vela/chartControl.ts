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

export interface NativeIndicatorSummary {
  type: string;
  title: string;
  supported: boolean;
  present: boolean;
}

export interface VelaChartController {
  seriesKey: string;
  /** With a `length` this is one more average; without, a type that is there already is left alone. */
  addIndicator(type: string, length?: number): { ok: boolean; error?: string; present: string[]; id?: string };
  /** The averages on the chart, oldest first. */
  averages(): Average[];
  /** Take one indicator off by its own id, whoever else has the same type. */
  removeById(id: string): boolean;
  removeIndicator(type: string): { ok: boolean; removed: number; present: string[] };
  listIndicators(): string[];
  availableIndicators(): Promise<NativeIndicatorSummary[]>;
  clearManualDrawings(): void;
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
export const VELA_INDICATOR_ALIASES: ReadonlyArray<{
  id: string;
  label: string;
  aliases: readonly string[];
}> = [
  { id: 'vpvr', label: 'Volume Profile (VPVR)', aliases: ['vpvr', 'volume profile'] },
  { id: 'vwap', label: 'VWAP', aliases: ['vwap', 'volume weighted average price'] },
  {
    id: 'bollinger-bands',
    label: 'Bollinger Bands',
    aliases: ['bollinger bands', 'bollinger', 'bb bands', 'bb'],
  },
  { id: 'supertrend', label: 'SuperTrend', aliases: ['supertrend', 'super trend'] },
  { id: 'rsi', label: 'RSI', aliases: ['rsi', 'relative strength index'] },
  { id: 'macd', label: 'MACD', aliases: ['macd'] },
  { id: 'average-true-range', label: 'ATR', aliases: ['average true range', 'atr'] },
  { id: 'ichimoku-cloud', label: 'Ichimoku Cloud', aliases: ['ichimoku cloud', 'ichimoku'] },
  { id: 'pivot-points', label: 'Pivot Points', aliases: ['pivot points', 'pivots', 'pivot'] },
  { id: 'stochastic', label: 'Stochastic', aliases: ['stochastic', 'stoch'] },
  { id: 'average-directional-index', label: 'ADX', aliases: ['average directional index', 'adx'] },
  { id: 'moving-average', label: 'Moving Average', aliases: ['moving average', 'ma'] },
  { id: 'ema', label: 'EMA', aliases: ['exponential moving average', 'ema'] },
  { id: 'sma', label: 'SMA', aliases: ['simple moving average', 'sma'] },
  { id: 'cci', label: 'CCI', aliases: ['commodity channel index', 'cci'] },
  { id: 'mfi', label: 'MFI', aliases: ['money flow index', 'mfi'] },
  { id: 'obv', label: 'OBV', aliases: ['on balance volume', 'on-balance volume', 'obv'] },
  { id: 'roc', label: 'ROC', aliases: ['rate of change', 'roc'] },
  { id: 'donchian-channels', label: 'Donchian Channels', aliases: ['donchian channels', 'donchian'] },
  { id: 'keltner-channels', label: 'Keltner Channels', aliases: ['keltner channels', 'keltner'] },
  { id: 'parabolic-sar', label: 'Parabolic SAR', aliases: ['parabolic sar', 'psar', 'sar'] },
  { id: 'volume', label: 'Volume', aliases: ['volume'] },
];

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
