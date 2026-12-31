import type { ChartTime, FootprintCoverageState, FootprintInstrumentKind, FootprintOpening } from './api';

/** The way from a chart into Footprints, and the words for how an instrument stands there. Pure. */

const KEY = /^(NSE|BSE|NSE_FNO|BSE_FNO):[A-Z0-9&._-]{1,60}$/;
const TIMES: readonly ChartTime[] = ['1m', '5m', '15m', '1H', '1D', '1W'];
export const isFootprintKey = (v: unknown): v is string => typeof v === 'string' && KEY.test(v);

export const footprintHref = (key: string, time: ChartTime) => `/intelligence?view=footprint&key=${encodeURIComponent(key)}&time=${time}`;

/** What an address asks for, or null when it names no instrument. A time it does not know becomes five minutes. */
export function readFootprintAddress(params: { get(name: string): string | null }): { key: string; time: ChartTime } | null {
  const key = params.get('key')?.trim().toUpperCase();
  if (!isFootprintKey(key)) return null;
  const time = params.get('time');
  return { key, time: TIMES.find((t) => t === time) ?? '5m' };
}

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const expiryText = day;

/** "BANKNIFTY 25 Jan 2027 62,300 Call", "NIFTY future, 25 Jan 2027", "RELIANCE". */
export function instrumentTitle(i: { symbol: string; instrumentType?: string; underlying?: string | null; expiry?: string | null; strike?: number | null; optionType?: string | null }): string {
  if (i.underlying && i.expiry && i.strike != null && i.optionType) return `${i.underlying} ${day(i.expiry)} ${i.strike.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${i.optionType === 'CE' ? 'Call' : 'Put'}`;
  if (i.underlying && i.expiry) return `${i.underlying} future, ${day(i.expiry)}`;
  return i.symbol;
}

export const isContract = (type: FootprintInstrumentKind | string | undefined) => !!type && type !== 'EQUITY';

/** One word for a state; the reason stands beside it. */
export const STATE_WORDS: Record<FootprintCoverageState, { word: string; tone: 'accent' | 'amber' | 'plain' }> = {
  RECORDING: { word: 'Recording', tone: 'accent' },
  SUBSCRIBED_NO_TICKS: { word: 'Waiting for a trade', tone: 'plain' },
  MARKET_CLOSED: { word: 'Starts at the open', tone: 'plain' },
  NOT_COLLECTED: { word: 'Not collected', tone: 'plain' },
  HIST_ONLY: { word: 'Earlier days only', tone: 'plain' },
  UNSUBSCRIBED_BUDGET: { word: 'No room', tone: 'amber' },
  UNAVAILABLE_PROVIDER: { word: 'Not available', tone: 'amber' },
};

const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const date = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });

/** What there is of it already, in one sentence. */
export function savedText(saved: FootprintOpening['saved']): string {
  if (!saved) return 'Nothing of it is saved yet.';
  const from = date(saved.from), to = date(saved.to);
  return `${saved.minutes.toLocaleString('en-IN')} ${saved.minutes === 1 ? 'minute is' : 'minutes are'} saved, ${from === to ? `${from} from ${clock(saved.from)} to ${clock(saved.to + 60_000)}` : `from ${from} to ${to}`}.`;
}

/** How much of the day's volume is in the rows, where it is known. */
export function completeText(v: FootprintOpening['volume']): string | null {
  if (!v.exchange || v.recorded === 0) return null;
  const part = Math.min(100, (v.recorded / v.exchange) * 100);
  return part >= 99.5 ? 'All of today’s volume is in it.' : `${part >= 10 ? Math.round(part) : part.toFixed(1)}% of today’s volume is in it; the rest traded in the auctions, before the recording began, or while the line was down.`;
}
