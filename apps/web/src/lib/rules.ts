import type { DisciplineLimit, DisciplineSessionDto, TradingRules } from './discipline';

/** Words and small sums for the trading rules (boards Limits-Gate, Limits-Every-Day). Every count is the server's. */
export const FULL_DAY = 24 * 60;
export const LIMIT_WORD: Record<DisciplineLimit, string> = { MAX_TRADES: 'Trades', MAX_LOSS: 'Loss', MAX_MINUTES: 'Time' };
export const START: TradingRules = { maxMinutes: 240, maxTrades: 10, maxLoss: 10_000, targetProfit: null };

export const rupees = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

/** "4 hours", "1 hour", "2.5 hours", "Full day"; a rule from before in odd minutes stays exact. */
export function hoursText(minutes: number): string {
  if (minutes >= FULL_DAY) return 'Full day';
  if (minutes % 30) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`.replace(/^0 h /, '');
  return minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
}
/** Time used: "50 min", "3 h 40 min". */
export const usedText = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`);

/** What was typed as hours, in half-hour steps, or null when it is not between half an hour and a day. */
export function minutesFrom(hours: string): number | null {
  const n = Number(hours.trim().replace(',', '.'));
  if (hours.trim() === '' || !Number.isFinite(n)) return null;
  const minutes = Math.round(n * 2) * 30;
  return minutes >= 30 && minutes <= FULL_DAY ? minutes : null;
}
/** A whole number typed with or without commas, or null outside the bounds the server has too. */
export function wholeFrom(typed: string, max: number): number | null {
  const digits = typed.replace(/[,\s₹]/g, '');
  const n = Number(digits);
  return /^\d+$/.test(digits) && n >= 1 && n <= max ? n : null;
}

/** The choices of the pause after a losing trade, in minutes. */
export const PAUSES = [0, 5, 15, 30];
export const pauseText = (minutes: number) => (minutes ? `${minutes} min` : 'No pause');
/** Whole minutes as typed, 0 included, or null outside what the server takes. */
export const pauseFrom = (typed: string) => (/^\d{1,3}$/.test(typed.trim()) && Number(typed) <= 240 ? Number(typed) : null);
/** The first full minute at which an order passes again, in Indian time. The refusal of the server says the same. */
export const pauseEnd = (iso: string) => new Date(Math.ceil(Date.parse(iso) / 60_000) * 60_000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export const summary = (r: TradingRules) => `${hoursText(r.maxMinutes)}, ${r.maxTrades === 1 ? '1 trade' : `${r.maxTrades} trades`}, ${rupees(r.maxLoss)} loss`;

export interface RuleMeter {
  label: 'Time' | 'Trades' | 'Loss';
  used: string;
  of: string;
  /** 0 to 1. */
  share: number;
  /** Close to the rule, or at it. */
  amber: boolean;
}
/** From this share on a rule counts as close. */
const CLOSE = 0.8;

/** The line above the chart: what is used of each rule, and the one sentence that matters now. */
export function rulesLine(s: Pick<DisciplineSessionDto, 'maxMinutes' | 'maxTrades' | 'maxLoss' | 'pausedUntil' | 'budget'>): { title: string; amber: boolean; meters: RuleMeter[] } {
  const { elapsedMinutes, tradesTaken, realizedPnl, breachedLimits } = s.budget;
  const lost = Math.max(0, -realizedPnl);
  const meter = (label: RuleMeter['label'], used: string, of: string, share: number): RuleMeter => ({ label, used, of, share: Math.min(1, share), amber: share >= CLOSE });
  const meters = [
    meter('Time', usedText(Math.min(elapsedMinutes, s.maxMinutes)), hoursText(s.maxMinutes).replace('Full day', 'the full day'), elapsedMinutes / s.maxMinutes),
    meter('Trades', String(tradesTaken), String(s.maxTrades), tradesTaken / s.maxTrades),
    meter('Loss', rupees(lost), rupees(s.maxLoss), lost / s.maxLoss),
  ];
  if (s.pausedUntil) return { title: `Paused after a loss until ${pauseEnd(s.pausedUntil)}`, amber: true, meters };
  const reached = { MAX_LOSS: 'Your loss limit is reached', MAX_TRADES: 'Your last trade of the day is taken', MAX_MINUTES: 'Your trading time is over' } as const;
  for (const limit of ['MAX_LOSS', 'MAX_TRADES', 'MAX_MINUTES'] as const) if (breachedLimits.includes(limit)) return { title: reached[limit], amber: true, meters };
  const [time, trades, loss] = meters;
  if (s.maxTrades - tradesTaken === 1 && s.maxTrades > 1) return { title: 'One trade left today', amber: true, meters };
  if (loss!.amber) return { title: `${rupees(s.maxLoss - lost)} of loss left`, amber: true, meters };
  if (trades!.amber) return { title: `${s.maxTrades - tradesTaken} trades left today`, amber: true, meters };
  if (time!.amber) return { title: `${usedText(s.maxMinutes - elapsedMinutes)} left today`, amber: true, meters };
  return { title: 'Your rules are on', amber: false, meters };
}
