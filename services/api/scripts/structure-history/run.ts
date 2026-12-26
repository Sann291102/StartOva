/**
 * The structure history study: what the structure engine would have read on
 * every past 5-minute candle, and what price did in the hour after.
 *
 *   npm run structure:study -- --data <folder of structure:fetch>
 *
 * For the owner. It describes the past; it is not a forecast and not advice.
 */
import { performance } from 'node:perf_hooks';
import { readHistory } from './engine';
import { loadStock, savedStocks } from './history';
import { HOLD_CANDLES, MIN_STOCKS, QUESTIONS, Study, type Part } from './study';

/** Stocks held in memory at once. The engine gives each its own thread. */
const BATCH = 24;

const part = (p: Part) =>
  [
    String(p.cases).padStart(7),
    (p.averagePct === null ? '-' : p.averagePct.toFixed(3)).padStart(8),
    (p.aheadShare === null ? '-' : `${(p.aheadShare * 100).toFixed(1)}%`).padStart(7),
    (p.t === null ? '-' : p.t.toFixed(1)).padStart(6),
  ].join('');

async function main(): Promise<void> {
  const at = process.argv.indexOf('--data');
  const folder = at < 0 ? undefined : process.argv[at + 1];
  if (!folder) throw new Error('Say where the candles are: --data <folder>');
  const symbols = savedStocks(folder);
  if (symbols.length < MIN_STOCKS) throw new Error(`${symbols.length} stocks in ${folder}; the study needs at least ${MIN_STOCKS}.`);

  const study = new Study();
  for (const symbol of symbols) study.addToMarket(loadStock(folder, symbol));
  let candles = 0;
  let engineMs = 0;
  for (let i = 0; i < symbols.length; i += BATCH) {
    const batch = symbols.slice(i, i + BATCH).map((s) => loadStock(folder, s));
    const from = performance.now();
    const reads = await readHistory(batch);
    engineMs += performance.now() - from;
    batch.forEach((b, k) => study.addCases(b, reads[k]));
    candles += batch.reduce((n, b) => n + b.length, 0);
  }

  const t = study.table();
  console.log(`${symbols.length} stocks, ${t.days} days (${t.from} to ${t.to}), ${candles} reads by the C++ engine in ${(engineMs / 1000).toFixed(1)} s.`);
  console.log(`First part ${t.from} to the day before ${t.checkedFrom}; last part from ${t.checkedFrom}.`);
  console.log(`Average move over the next ${(HOLD_CANDLES * 5) / 60} hour against all stocks, in %, before costs. ${QUESTIONS} questions asked.\n`);
  console.log(`${''.padEnd(40)}${'first part'.padStart(28)}${'last part'.padStart(28)}`);
  const head = `${'cases'.padStart(7)}${'move %'.padStart(8)}${'ahead'.padStart(7)}${'t'.padStart(6)}`;
  console.log(`${''.padEnd(40)}${head}${head}`);
  for (const r of t.rows) console.log(`${`${r.label}, ${r.side === 'bull' ? 'bullish' : 'bearish'}`.padEnd(40)}${part(r.first)}${part(r.last)}  ${r.verdict}`);
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
