import type { FootprintStatus } from '@startova/market-data';

/**
 * What the exchange counted today beside what the footprint recorded, per stock, from
 * the running recorder. It asks this machine's bridge only and changes nothing.
 *
 *   npm run footprint:check -w @startova/market-data-service [-- http://127.0.0.1:4600]
 */
const base = (process.argv[2] ?? 'http://127.0.0.1:4600').replace(/\/$/, '');
const n = (v: number | null) => (v === null ? '-' : v.toLocaleString('en-IN'));

async function main(): Promise<void> {
  const res = await fetch(`${base}/footprint/status`, { signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(res.status === 503 ? 'the recorder is off: set FOOTPRINT_RECORDER=on and start the bridge again' : `the bridge answered ${res.status}`);
  const s = (await res.json()) as FootprintStatus;
  console.log(`${s.testData ? 'TEST DATA. ' : ''}Market ${s.marketOpen ? 'open' : 'closed'}, feed ${s.feed.state}${s.feed.reason ? ` (${s.feed.reason})` : ''}, saving ${s.storage.ok ? 'ok' : s.storage.reason}`);
  console.table(s.instruments.map(({ key, volume: v, lastTradeAt }) => ({
    stock: key,
    'exchange volume': n(v.exchange),
    recorded: n(v.recorded),
    'not recorded': v.exchange === null ? '-' : n(v.exchange - v.recorded),
    'recorded %': v.exchange ? ((v.recorded / v.exchange) * 100).toFixed(2) : '-',
    'last trade': lastTradeAt ? new Date(lastTradeAt).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata' }) : '-',
  })));
  console.log('Not recorded: the opening and closing auctions, trades before the start, and trades while the line was down.');
}
main().catch((err) => { console.error(`[footprint-check] ${err instanceof Error ? err.message : err}`); process.exit(1); });
