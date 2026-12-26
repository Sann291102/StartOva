/**
 * Fetches 5-minute candles of every NSE stock with a future, for the structure
 * history study. Reads from Dhan and writes files; it opens no database.
 *
 *   npm run structure:fetch -- --out <folder> [--days 365] [--symbols A,B]
 *
 * Needs DHAN_ACCESS_TOKEN and DHAN_CLIENT_ID. One call at a time, a second
 * apart, because the account is shared with the live feed. Run it while the
 * market is closed. It stops at the first refusal, and a second run goes on
 * from the first stock without a file.
 *
 * The files are exchange data under the owner's own licence: keep the folder
 * out of the repository and off any customer screen.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { dateWindows, futureStocks, joinCandles, saveStock, type DhanCandles, type Stock } from './history';

const GAP_MS = 1_000;
const LIST_URL = process.env.DHAN_SCRIP_MASTER_URL || 'https://images.dhan.co/api-data/api-scrip-master.csv';

const flag = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : process.argv[i + 1];
};

async function candles(stock: Stock, window: { fromDate: string; toDate: string }, token: string, client: string): Promise<DhanCandles> {
  const res = await fetch('https://api.dhan.co/v2/charts/intraday', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'access-token': token, 'client-id': client },
    body: JSON.stringify({ securityId: stock.securityId, exchangeSegment: 'NSE_EQ', instrument: 'EQUITY', interval: '5', oi: false, ...window }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<DhanCandles> & { errorCode?: string; errorMessage?: string };
  if (!res.ok || !Array.isArray(body.timestamp)) {
    // Dhan answers with these for a window before a stock was listed. Anything else ends the run.
    if (body.errorCode === 'DH-905' || body.errorCode === 'DH-907') return { timestamp: [], open: [], high: [], low: [], close: [], volume: [] };
    throw new Error(`Dhan refused ${stock.symbol} ${window.fromDate}: ${res.status} ${body.errorCode ?? ''} ${body.errorMessage ?? ''}`.trim());
  }
  return body as DhanCandles;
}

async function main(): Promise<void> {
  const out = flag('out');
  const token = process.env.DHAN_ACCESS_TOKEN;
  const client = process.env.DHAN_CLIENT_ID;
  if (!out) throw new Error('Say where the files go: --out <folder>');
  if (!token || !client) throw new Error('DHAN_ACCESS_TOKEN and DHAN_CLIENT_ID are not set.');

  const only = flag('symbols')?.split(',');
  const list = await fetch(LIST_URL, { signal: AbortSignal.timeout(120_000) });
  if (!list.ok) throw new Error(`The instrument list answered ${list.status}.`);
  const stocks = futureStocks(await list.text()).filter((s) => !only || only.includes(s.symbol));
  const windows = dateWindows(Number(flag('days') ?? 365), new Date());
  const missing = stocks.filter((s) => !existsSync(join(out, `${s.symbol}.json`)));
  console.log(`${stocks.length} stocks, ${missing.length} to fetch, ${missing.length * windows.length} calls.`);

  for (const [k, stock] of missing.entries()) {
    const answers: DhanCandles[] = [];
    for (const window of windows) {
      answers.push(await candles(stock, window, token, client));
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
    const joined = joinCandles(answers, Date.now());
    // A listed stock always has some candles, so none at all means the calls were wrong.
    if (joined.length === 0) throw new Error(`Dhan gave no candles at all for ${stock.symbol}.`);
    saveStock(out, stock.symbol, joined);
    console.log(`${k + 1}/${missing.length} ${stock.symbol}: ${joined.length} candles`);
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
