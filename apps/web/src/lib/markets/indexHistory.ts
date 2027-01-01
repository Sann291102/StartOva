import type { DailyFigures } from './daily';
import { moveSince } from './daily';
import { ALL_NSE_INDICES, NSE_INDICES_AS_OF, type NseIndexRow } from '@/lib/reference/nseIndices';

/** Feed symbols whose stored daily candles can replace the dated NSE file. */
export const HISTORY_INDEX: Record<string, string> = {
  'NIFTY 50': 'NIFTY',
  'NIFTY BANK': 'BANKNIFTY',
  'NIFTY FINANCIAL SERVICES': 'FINNIFTY',
  'NIFTY MIDCAP SELECT': 'MIDCPNIFTY',
};

export interface IndexHistory {
  high52: number | null;
  low52: number | null;
  d30: number | null;
  d365: number | null;
  fromCandles: boolean;
}

/** Prefer stored candles; otherwise the dated file, marked as such. */
export function indexHistoryOf(row: NseIndexRow, price: number | null, figures: DailyFigures | undefined): IndexHistory {
  if (figures && (figures.high52 !== null || figures.before.m1 !== null || figures.before.y1 !== null)) {
    return {
      high52: figures.high52,
      low52: figures.low52,
      d30: moveSince(price, figures, 'm1'),
      d365: moveSince(price, figures, 'y1'),
      fromCandles: true,
    };
  }
  return { high52: row.week52High, low52: row.week52Low, d30: row.chg30D, d365: row.chg365D, fromCandles: false };
}

export function indexHistoryCaption(fromCandles: number, stale: number): string {
  if (fromCandles > 0 && stale === 0) return `52W, 30D and 365D are worked out from stored daily candles.`;
  if (fromCandles > 0) return `52W, 30D and 365D for ${fromCandles} ${fromCandles === 1 ? 'index' : 'indices'} come from stored daily candles. The other columns still come from the exchange file of ${NSE_INDICES_AS_OF}.`;
  return `52W, 30D and 365D come from the exchange file and carry its date: ${NSE_INDICES_AS_OF}.`;
}

export const indexRows = () => ALL_NSE_INDICES;
