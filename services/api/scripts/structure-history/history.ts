import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitCsvLine } from '@startova/market-data';
import { closedCandles, type Candle } from '../../src/workstation/structure-engine';

/** The stocks of the study and their candles on disk: one file per stock, prices as Dhan gave them. */

export interface Stock {
  symbol: string;
  securityId: string;
}

/** NSE stocks that have a future today, from Dhan's public instrument list. */
export function futureStocks(csv: string): Stock[] {
  const lines = csv.split(/\r?\n/);
  const head = splitCsvLine(lines[0]);
  const column = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`The instrument list has no ${name} column.`);
    return i;
  };
  const [exchange, segment, id, instrument, trading, series] = [
    'SEM_EXM_EXCH_ID',
    'SEM_SEGMENT',
    'SEM_SMST_SECURITY_ID',
    'SEM_INSTRUMENT_NAME',
    'SEM_TRADING_SYMBOL',
    'SEM_SERIES',
  ].map(column);
  const withFuture = new Set<string>();
  const shares = new Map<string, string>();
  for (const line of lines) {
    if (!line.startsWith('NSE,')) continue;
    const row = splitCsvLine(line);
    if (row[exchange] !== 'NSE') continue;
    // A stock's own name may hold a dash (BAJAJ-AUTO-Dec2026-FUT).
    if (row[instrument] === 'FUTSTK') withFuture.add(row[trading].replace(/-[A-Za-z]{3}\d{4}-FUT$/, ''));
    else if (row[segment] === 'E' && row[series] === 'EQ') shares.set(row[trading], row[id]);
  }
  return [...withFuture]
    // The exchange's own test entries (011NSETEST) look like stocks and never trade.
    .filter((symbol) => shares.has(symbol) && !symbol.endsWith('NSETEST'))
    .sort()
    .map((symbol) => ({ symbol, securityId: shares.get(symbol)! }));
}

/** Dhan gives at most 90 days of 5-minute candles a call. Oldest first, each starting on the end date Dhan left out of the last. */
export function dateWindows(days: number, now: Date): Array<{ fromDate: string; toDate: string }> {
  const day = (ago: number) => new Date(now.getTime() - ago * 86_400_000).toISOString().slice(0, 10);
  const out = [];
  for (let from = days; from > 0; from -= 90) out.push({ fromDate: day(from), toDate: day(from > 90 ? from - 90 : -1) });
  return out;
}

export interface DhanCandles {
  timestamp: number[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
}

/** One clean series from Dhan's answers: no repeats, no impossible bars, none of its placeholders for "nothing traded". */
export function joinCandles(answers: DhanCandles[], now: number): Candle[] {
  const raw = answers.flatMap((a) =>
    a.timestamp.map((t, i) => ({ t: t * 1000, o: a.open[i], h: a.high[i], l: a.low[i], c: a.close[i], v: a.volume[i] ?? 0 })),
  );
  return closedCandles(raw.filter((c) => !(c.v === 0 && c.o === c.h && c.h === c.l && c.l === c.c)), now);
}

export function saveStock(folder: string, symbol: string, candles: Candle[]): void {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${symbol}.json`);
  // Written aside and renamed: a stopped run leaves no half file that looks whole.
  writeFileSync(`${file}.part`, JSON.stringify({ symbol, source: 'dhan', timeframe: '5m', candles: candles.map((c) => [c.t, c.o, c.h, c.l, c.c, c.v]) }));
  renameSync(`${file}.part`, file);
}

export function savedStocks(folder: string): string[] {
  return readdirSync(folder)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .sort();
}

export function loadStock(folder: string, symbol: string): Candle[] {
  const { candles } = JSON.parse(readFileSync(join(folder, `${symbol}.json`), 'utf8')) as { candles: number[][] };
  return candles.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
}
