/**
 * TEST DATA price feed for the journeys that need a price and no provider:
 * three TEST stocks (TESTONE stays at 100), the index and sector names the screens
 * look for with round made-up values, always "open", in the shapes of the live-feed
 * bridge. The prices never move, so a journey can say to the paisa what a paper
 * account must hold.
 *
 * Run: node test-feed.mjs [port], and point DHAN_LIVE_URL and FEED_PROXY_TARGET
 * of an isolated stack at it. It listens on this machine only and must never
 * stand behind a stack that a customer uses.
 */
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4640);
const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const quote = (symbol, ltp, before = ltp) => ({
  instrumentId: symbol, symbol, displayName: `Test data ${symbol}`, ltp,
  change: ltp - before, changePct: ((ltp - before) / before) * 100,
  open: before, high: Math.max(ltp, before), low: Math.min(ltp, before), close: before, previousClose: before,
  bid: ltp, ask: ltp, volume: 1000,
  marketStatus: 'open', session: today(), updatedAt: new Date().toISOString(),
});
const display = { mode: 'live', delayMinutes: 0, source: 'TEST DATA' };
const snapshot = () => ({
  marketOpen: true,
  indices: [quote('NIFTY', 10_100, 10_000), quote('BANKNIFTY', 19_800, 20_000), quote('SENSEX', 30_000), quote('FINNIFTY', 9_090, 9_000), quote('INDIAVIX', 10)],
  sectors: [quote('NIFTYIT', 5_100, 5_000), quote('NIFTYPHARMA', 4_950, 5_000)],
  stocks: [quote('TESTONE', 100), quote('TESTTWO', 252.5, 250), quote('TESTTHREE', 49.5, 50)], etfs: [], commodities: [], display,
});

/** Sixty completed days that swing one percent around the fixed price. */
const candles = (symbol) => {
  const { indices, sectors, stocks } = snapshot();
  const base = [...indices, ...sectors, ...stocks].find((q) => q.symbol === symbol.toUpperCase())?.previousClose;
  if (!base) return [];
  const midnight = Date.parse(`${today()}T00:00:00+05:30`);
  return Array.from({ length: 60 }, (_, i) => {
    const open = base * (1 + Math.sin(i / 5) / 100);
    const close = base * (1 + Math.sin((i + 1) / 5) / 100);
    return { timestamp: midnight - (60 - i) * 86_400_000, open, close, high: Math.max(open, close), low: Math.min(open, close), volume: 1000 };
  });
};

createServer((req, res) => {
  const url = new URL(req.url, 'http://feed');
  const json = (body, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === '/status') return json({ marketOpen: true, feedStatus: 'connected', display });
  if (url.pathname === '/health') return json({ status: 'ok', reason: null, marketOpen: true, feedStatus: 'connected', feedReason: null, lastTickAgeMs: 0, credential: { healthy: true, lastFault: null }, display });
  if (url.pathname === '/quotes') return json(snapshot());
  if (url.pathname === '/instrument') {
    const symbol = (url.searchParams.get('symbol') ?? '').toUpperCase();
    const known = snapshot().stocks.some((q) => q.symbol === symbol);
    return json({
      instrument: known
        ? { symbol, displayName: `Test data ${symbol}`, tradingSymbol: symbol, exchange: 'NSE', exchangeSegment: 'NSE_EQ', securityId: symbol, instrumentType: 'EQUITY', isin: null, lotSize: 1, tickSize: 0.05, expiryDate: null }
        : null,
    });
  }
  // The chart draws nothing from any other source, which is right; only here is the name borrowed.
  if (url.pathname === '/candles') return json({ candles: candles(url.searchParams.get('symbol') ?? ''), source: 'dhan' });
  if (url.pathname === '/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' });
    const send = () => res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    send();
    const timer = setInterval(send, 1000);
    req.on('close', () => clearInterval(timer));
    return undefined;
  }
  return json({ message: 'not in the test feed' }, 404);
}).listen(port, '127.0.0.1', () => console.log(`TEST DATA feed on ${port}`));
