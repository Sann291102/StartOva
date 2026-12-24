import { parseOptionSymbol, type HoldingDto, type PerformanceOverview, type PortfolioSummary, type PortfolioValuePoint, type PositionDto } from '@/lib/oms';
import { PRODUCT, dayKey, openerOf, sideOf } from './words';

/** What the pages of the portfolio work out from the server's figures. Pure. */

export interface Share { name: string; value: number; pct: number }
/** Colours the bar has; what is left goes into one more part. */
const PARTS = 5;
/** What is held now by sector. An option is no share of a company, so options stand for themselves. */
export function sharesOf(positions: readonly PositionDto[], holdings: readonly HoldingDto[], sectorOf: Record<string, string>): Share[] {
  const by = new Map<string, number>();
  const add = (name: string, value: number) => { if (value > 0) by.set(name, (by.get(name) ?? 0) + value); };
  for (const p of positions) add(parseOptionSymbol(p.symbol) ? 'Options' : (sectorOf[p.symbol] ?? 'Index, fund or other'), p.positionValue);
  for (const h of holdings) add(sectorOf[h.symbol] ?? 'Index, fund or other', h.currentValue);
  const all = Array.from(by, ([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  const shown = all.length > PARTS + 1 ? [...all.slice(0, PARTS), { name: `${all.length - PARTS} more`, value: all.slice(PARTS).reduce((a, s) => a + s.value, 0) }] : all;
  const total = shown.reduce((a, s) => a + s.value, 0);
  return shown.map((s) => ({ ...s, pct: (s.value / total) * 100 }));
}

export interface DayMove { key: string; symbol: string; name: string; price: number; today: number }
/** What brought most and what cost most today, of everything held now. An old price has no move of today. */
export function bestAndWorst(positions: readonly PositionDto[], holdings: readonly HoldingDto[]): DayMove[] {
  const all: DayMove[] = [
    ...positions.filter((p) => p.priceStatus === 'live').map((p) => ({ key: p.id, symbol: p.symbol, name: p.displayName, price: p.currentPrice, today: p.mtmChangeToday })),
    ...holdings.filter((h) => h.priceStatus === 'live').map((h) => ({ key: h.id, symbol: h.symbol, name: h.displayName, price: h.ltp, today: h.dayChange })),
  ].sort((a, b) => b.today - a.today);
  return all.length < 2 ? all : [all[0]!, all[all.length - 1]!];
}

/** Change in percent since the first day, for the account and for an index beside it. */
export interface Against { days: string[]; account: number[]; index: number[] | null }
/** The index is drawn only when its history reaches back to the first day: two lines with two beginnings compare nothing. */
export function against(points: readonly PortfolioValuePoint[], candles: ReadonlyArray<{ timestamp: Date; close: number }> | null): Against {
  const days = points.map((p) => p.dateKey);
  const base = points[0]?.value ?? 0;
  const account = points.map((p) => (base > 0 ? (p.value / base - 1) * 100 : 0));
  const closes = (candles ?? []).map((c) => ({ day: dayKey(c.timestamp), close: c.close })).sort((a, b) => a.day.localeCompare(b.day));
  if (!days.length || !closes.length || closes[0]!.day > days[0]!) return { days, account, index: null };
  let at = 0;
  const levels = days.map((day) => {
    while (at + 1 < closes.length && closes[at + 1]!.day <= day) at += 1;
    return closes[at]!.close;
  });
  return { days, account, index: levels.map((v) => (v / levels[0]! - 1) * 100) };
}

export type HistoryRange = 'month' | '3m' | 'year' | 'all' | 'own';
export const HISTORY_RANGES: ReadonlyArray<{ value: HistoryRange; label: string }> = [{ value: 'month', label: 'This month' }, { value: '3m', label: '3 months' }, { value: 'year', label: 'This year' }, { value: 'all', label: 'All' }, { value: 'own', label: 'Own dates' }];
/** The first day of a range, as a plain date in India; nothing for all of it. */
export function firstDay(range: HistoryRange, now: Date = new Date()): string | undefined {
  const today = dayKey(now);
  if (range === 'month') return `${today.slice(0, 7)}-01`;
  if (range === 'year') return `${today.slice(0, 4)}-01-01`;
  if (range !== '3m') return undefined;
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 91);
  return d.toISOString().slice(0, 10);
}

/** A text in a file for a spreadsheet: quoted, and never read as a formula. Figures stay figures. */
const cell = (v: string | number) => {
  if (typeof v === 'number') return String(v);
  return `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
};
/** The report of the account: figures, what is held and every closed trade, from the same answers the pages show. */
export function reportCsv(at: Date, s: PortfolioSummary, f: PerformanceOverview, positions: readonly PositionDto[], holdings: readonly HoldingDto[], trades: string): string {
  const rows: Array<Array<string | number>> = [
    ['StartOva paper account. No real money.'],
    ['Made', at.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })],
    [],
    ['Account', 'INR'],
    ['Paper value', s.netWorth], ['Started with', s.startingBalance], ['Available', s.availableBalance], ['Invested', s.investedAmount], ['Margin used', s.marginUsed],
    ['Result today, after charges', s.dailyPnl], ['Result overall, after charges', s.overallPnl], ['Charges paid', s.lifetimeCharges], ['Charges today', s.todaysCharges],
    [],
    ['Closed trades', f.totalTrades], ['Won', f.winCount], ['Lost', f.lossCount], ['Average win, before charges', f.averageWin ?? ''], ['Average loss, before charges', f.averageLoss ?? ''], ['Largest fall, percent', f.largestFallPct], ['Longest losing run', f.longestLosingRun],
    [],
    ['Open positions', 'Side', 'Quantity', 'Average', 'Now', 'Price is', 'Result', 'Product', 'Placed by'],
    ...positions.map((p) => [p.displayName, sideOf(p.quantity), Math.abs(p.quantity), p.avgPrice, ...(p.priceStatus === 'live' ? [p.currentPrice, 'live', p.unrealizedPnl] : ['', 'not known', '']), PRODUCT[p.productType], openerOf(p).who]),
    [],
    ['Holdings', 'Quantity', 'Average', 'Now', 'Price is', 'Value', 'Result'],
    ...holdings.map((h) => [h.displayName, h.quantity, h.avgCost, ...(h.priceStatus === 'live' ? [h.ltp, 'live', h.currentValue, h.overallPnl] : ['', 'not known', '', ''])]),
    [],
    ['Trade history'],
  ];
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n${trades}`;
}
