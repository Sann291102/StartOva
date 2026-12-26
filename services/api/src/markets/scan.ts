/**
 * A scan: plain conditions over the prices the feed has right now. Pure.
 *
 * It only describes. There is no score and no opinion in the answer. A stock
 * whose figure is unknown does not match a condition on that figure: unknown is
 * never read as zero. That holds for the conditions on stored daily history too
 * (averages, RSI, 52 weeks, usual volume): a stock without it does not match.
 */
import type { DailyFigures } from '../daily-history/daily-figures';

export interface ScanConditions {
  sector?: string;
  priceMin?: number;
  priceMax?: number;
  changeMin?: number;
  changeMax?: number;
  /** Traded value in crore rupees. */
  valueMin?: number;
  valueMax?: number;
  /** Open against the previous close, in percent. */
  gapMin?: number;
  gapMax?: number;
  /** Where the price stands between the day's low (0) and high (100). */
  rangeMin?: number;
  rangeMax?: number;
  /** The price above or below its own average of 50 or 200 sessions. */
  average50?: 'above' | 'below';
  average200?: 'above' | 'below';
  /** RSI of 14 sessions, at the last close. */
  rsiMin?: number;
  rsiMax?: number;
  /** How far the price is from the highest and the lowest of 52 weeks, in percent. */
  fromHighMax?: number;
  fromLowMax?: number;
  /** Volume of today against the average day of the last 20. */
  volumeTimesMin?: number;
  /** One of the person's own watchlists. */
  listId?: string;
}

export interface ScanRow {
  symbol: string;
  name: string;
  sector: string | null;
  price: number;
  changePct: number | null;
  valueCr: number | null;
  gapPct: number | null;
  rangePct: number | null;
  /** Percent above (+) or below (−) the average. */
  vs50Pct: number | null;
  vs200Pct: number | null;
  rsi: number | null;
  belowHighPct: number | null;
  aboveLowPct: number | null;
  volumeTimes: number | null;
}

const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const positive = (v: unknown) => ((number(v) ?? 0) > 0 ? (v as number) : null);

/** One row for each stock with a price. Two names of one instrument count once. */
export function scanRows(stocks: unknown, sectors: ReadonlyMap<string, string>, daily: ReadonlyMap<string, DailyFigures> = new Map()): ScanRow[] {
  const seen = new Set<unknown>();
  const rows: ScanRow[] = [];
  for (const raw of Array.isArray(stocks) ? stocks : []) {
    const q = (raw ?? {}) as Record<string, unknown>;
    const price = positive(q.ltp);
    if (typeof q.symbol !== 'string' || price === null) continue;
    const id = q.instrumentId ?? q.symbol;
    if (seen.has(id)) continue;
    seen.add(id);
    const [open, high, low, before, volume] = [positive(q.open), positive(q.high), positive(q.low), positive(q.previousClose), number(q.volume)];
    const d = daily.get(q.symbol);
    const off = (from: number | null | undefined) => (from ? ((price - from) / from) * 100 : null);
    // A new high of today moves the 52 weeks with it.
    const top = d?.high52 ? Math.max(d.high52, high ?? price, price) : null;
    const bottom = d?.low52 ? Math.min(d.low52, low ?? price, price) : null;
    const [below, above] = [off(top), off(bottom)];
    rows.push({
      symbol: q.symbol,
      name: typeof q.displayName === 'string' ? q.displayName.slice(0, 80) : q.symbol,
      sector: sectors.get(q.symbol) ?? null,
      price,
      changePct: number(q.changePct),
      valueCr: volume === null ? null : (volume * price) / 1e7,
      gapPct: open === null || before === null ? null : ((open - before) / before) * 100,
      rangePct: high === null || low === null || high <= low ? null : Math.min(100, Math.max(0, ((price - low) / (high - low)) * 100)),
      vs50Pct: off(d?.sma50),
      vs200Pct: off(d?.sma200),
      rsi: d?.rsi14 ?? null,
      belowHighPct: below === null ? null : Math.max(0, -below),
      aboveLowPct: above === null ? null : Math.max(0, above),
      volumeTimes: volume === null || !d?.volume20 ? null : volume / d.volume20,
    });
  }
  return rows;
}

/** The names on a list as the rows of a scan call them: the feed knows some stocks by two names. */
export function asRowNames(stocks: unknown, names: readonly string[]): Set<string> {
  const first = new Map<unknown, string>();
  const row = new Map<string, string>();
  for (const raw of Array.isArray(stocks) ? stocks : []) {
    const q = (raw ?? {}) as Record<string, unknown>;
    if (typeof q.symbol !== 'string' || positive(q.ltp) === null) continue;
    const id = q.instrumentId ?? q.symbol;
    if (!first.has(id)) first.set(id, q.symbol);
    row.set(q.symbol, first.get(id)!);
  }
  return new Set(names.map((n) => row.get(n) ?? n));
}

const within = (v: number | null, min?: number, max?: number) =>
  (min === undefined && max === undefined) || (v !== null && (min === undefined || v >= min) && (max === undefined || v <= max));

const side = (v: number | null, want?: 'above' | 'below') => want === undefined || (v !== null && (want === 'above' ? v > 0 : v < 0));

export function runScan(rows: readonly ScanRow[], c: ScanConditions, list?: ReadonlySet<string>): ScanRow[] {
  return rows.filter(
    (r) =>
      (c.sector === undefined || r.sector === c.sector) &&
      (c.listId === undefined || !!list?.has(r.symbol)) &&
      within(r.price, c.priceMin, c.priceMax) &&
      within(r.changePct, c.changeMin, c.changeMax) &&
      within(r.valueCr, c.valueMin, c.valueMax) &&
      within(r.gapPct, c.gapMin, c.gapMax) &&
      within(r.rangePct, c.rangeMin, c.rangeMax) &&
      side(r.vs50Pct, c.average50) &&
      side(r.vs200Pct, c.average200) &&
      within(r.rsi, c.rsiMin, c.rsiMax) &&
      within(r.belowHighPct, undefined, c.fromHighMax) &&
      within(r.aboveLowPct, undefined, c.fromLowMax) &&
      within(r.volumeTimes, c.volumeTimesMin),
  );
}
