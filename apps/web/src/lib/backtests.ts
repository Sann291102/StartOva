import { api } from './api';

/** The backtest routes of the server, and what the screen makes of their answers. A result is simulated, always. */
export interface Span { from: string; to: string; bars: number }
export interface NameChoice { symbol: string; name: string; index: boolean; day: Span | null; m15: Span | null }
export interface StrategyChoice { id: string; name: string; intradayOnly: boolean }
export interface Choices { strategies: StrategyChoice[]; names: NameChoice[] }
export interface Allowance { limit: number; used: number; remaining: number; resetsAt: string }
export type RunStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

/** Decimals come as text. */
type Num = string | number | null;
export interface RunRow {
  id: string;
  label: string | null;
  status: RunStatus;
  failureReason: string | null;
  strategyId: string;
  strategyName: string;
  symbol: string;
  timeframe: string;
  startAt: string;
  endAt: string;
  firstBarAt: string | null;
  lastBarAt: string | null;
  barCount: number;
  initialCapital: Num;
  finalCapital: Num;
  totalPnl: Num;
  totalReturnPct: Num;
  maxDrawdownPct: Num;
  winRatePct: Num;
  totalTrades: number | null;
  createdAt: string;
}
export interface Metrics {
  winningTrades: number;
  losingTrades: number;
  averageWin: number | null;
  averageLoss: number | null;
  maxDrawdownAmount: number;
  totalFees: number;
  totalSlippage: number;
  exposurePct: number;
  refusalReasons: Record<string, number>;
}
export interface Run extends RunRow { metrics: Metrics | null; configuration: { sizingValue?: number; feeRate?: number; slippageRate?: number; timeoutBars?: number; rewardRisk?: number } }
export interface RunTrade { id: string; sequence: number; instrumentSymbol: string; side: 'BUY' | 'SELL'; entryTime: string; entryPrice: string; entryQuantity: number; exitTime: string; exitPrice: string; exitReason: string; netPnl: string; fees: string; slippageCost: string; holdingSeconds: number; barsHeld: number }
export interface EquityPoint { at: string; portfolioValue: string }
export interface Comparison { rows: Array<RunRow & { metrics: Metrics | null }>; incompatibilities: string[] }
export interface AnalysisFinding { statement: string; basis: string[]; values: Record<string, number | string | null> }
export interface AnalysisOutput {
  strengths: AnalysisFinding[];
  weaknesses: AnalysisFinding[];
  failurePatterns: AnalysisFinding[];
  conditions: AnalysisFinding[];
  consistency: AnalysisFinding[];
  caveats: string[];
}
export interface BacktestAnalysis {
  id: string;
  backtestId: string;
  output: AnalysisOutput;
  generatedBy: string;
  promptVersion: string;
  createdAt: string;
}

export const num = (v: Num | undefined): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
export const going = (s: RunStatus) => s === 'QUEUED' || s === 'RUNNING';

export const backtests = {
  choices: () => api('/backtests/choices') as Promise<Choices>,
  allowance: () => api('/backtests/allowance') as Promise<Allowance>,
  list: () => api('/backtests?limit=25') as Promise<{ total: number; rows: RunRow[] }>,
  get: (id: string) => api(`/backtests/${encodeURIComponent(id)}`) as Promise<Run>,
  trades: (id: string) => api(`/backtests/${encodeURIComponent(id)}/trades?limit=500`) as Promise<{ total: number; rows: RunTrade[] }>,
  equity: (id: string) => api(`/backtests/${encodeURIComponent(id)}/equity`) as Promise<{ rows: EquityPoint[] }>,
  cancel: (id: string) => api(`/backtests/${encodeURIComponent(id)}/cancel`, { method: 'POST' }) as Promise<Run>,
  compare: (ids: string[]) => api('/backtests/compare', { method: 'POST', body: JSON.stringify({ ids }) }) as Promise<Comparison>,
  create: (body: object) => api('/backtests', { method: 'POST', body: JSON.stringify(body) }) as Promise<RunRow>,
  analysis: (id: string) => api(`/backtests/${encodeURIComponent(id)}/analysis`, { method: 'POST' }) as Promise<BacktestAnalysis>,
};

/** How the analysis names who wrote it. */
export const generatedByInWords = (generatedBy: string) =>
  generatedBy === 'deterministic' ? 'Written from the stored figures, without a language model' : generatedBy;

export interface Rule { strategyId: string; symbol: string; timeframe: '1d' | '15m'; from: string; to: string; risk: number; capital: number; charges: boolean }

/** What is sent. Without charges both are zero, and the result says so. */
/** The end is the last minute of that day in India. */
export function requestOf(r: Rule): object {
  return {
    strategyId: r.strategyId, symbol: r.symbol, timeframe: r.timeframe, startAt: `${r.from}T00:00:00.000Z`, endAt: `${r.to}T18:29:00.000Z`,
    initialCapital: r.capital, sizingMode: 'RISK_PCT', sizingValue: r.risk, minConfidence: 0,
    ...(r.charges ? {} : { feeRate: 0, slippageRate: 0 }),
  };
}

/** The days that can be tested for a name at a candle size; the chosen days pulled inside them. */
export function within(span: Span | null, from: string, to: string): { from: string; to: string } | null {
  if (!span) return null;
  const f = from >= span.from && from < span.to ? from : span.from;
  return { from: f, to: to > f && to <= span.to ? to : span.to };
}

const REASONS: Record<string, string> = { STOP: 'Stop reached', TARGET: 'Target reached', TIMEOUT: 'Held long enough', SESSION_END: 'End of the day', SQUARE_OFF: 'End of the day', EXPIRY: 'Contract ended', RUN_END: 'End of the test' };
export const exitInWords = (reason: string) => REASONS[reason] ?? reason.toLowerCase().replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

const REFUSED: Array<[RegExp, string]> = [
  [/short entries are disabled/i, 'The rule pointed down, and this test only buys'],
  [/insufficient funds/i, 'There was not enough paper money left'],
  [/last bar/i, 'It came at the end, with no candle left to buy at'],
  [/rounded to zero/i, 'The money was too little for one lot'],
  [/daily loss limit/i, 'The loss of that day had reached its limit'],
  [/cooldown/i, 'It came too soon after the trade before'],
];
/** Why a signal made no trade. A reason without words here is shown as the server says it. */
export const refusalInWords = (reason: string) => REFUSED.find(([r]) => r.test(reason))?.[1] ?? reason;

/** At most `most` points, always with the first, the last, the highest and the lowest: a line that hides a fall is wrong. */
export function thin(points: readonly number[], most: number): number[] {
  if (points.length <= most) return points.map((_, i) => i);
  const size = points.length / (most / 2);
  const keep = new Set([0, points.length - 1]);
  for (let a = 0; a < points.length; a += size) {
    const [start, end] = [Math.floor(a), Math.min(points.length, Math.floor(a + size))];
    let [low, high] = [start, start];
    for (let i = start; i < end; i++) { if (points[i]! < points[low]!) low = i; if (points[i]! > points[high]!) high = i; }
    keep.add(low).add(high);
  }
  return Array.from(keep).sort((a, b) => a - b);
}
