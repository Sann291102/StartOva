/**
 * TEST DATA price feed for the journeys that need a price and no provider:
 * three TEST stocks (TESTONE stays at 100), the index and sector names the screens
 * look for with round made-up values, always "open", in the shapes of the live-feed
 * bridge. The prices never move, so a journey can say to the paisa what a paper
 * account must hold.
 *
 * Run: node test-feed.mjs [port] [many], and point DHAN_LIVE_URL and FEED_PROXY_TARGET
 * of an isolated stack at it. With `many` there are 205 more TEST stocks, some ETFs
 * and commodities, to look at full pages and to measure them. It listens on this machine only and must never
 * stand behind a stack that a customer uses.
 */
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4640);
const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const quote = (symbol, ltp, before = ltp) => ({
  instrumentId: symbol, symbol, displayName: `Test data ${symbol}`, ltp,
  change: ltp - before, changePct: ((ltp - before) / before) * 100,
  open: before, high: Math.max(ltp, before), low: Math.min(ltp, before), close: before, previousClose: before,
  bid: ltp, ask: ltp, volume: 1000, priceSource: 'live',
  marketStatus: 'open', session: today(), updatedAt: new Date().toISOString(),
});
const many = process.argv[3] === 'many';
/** Between -1 and 1, always the same for the same number. */
const wave = (i) => Math.sin(i * 12.9898) * Math.cos(i * 4.1414);
const crowd = (prefix, n) => Array.from({ length: many ? n : 0 }, (_, i) => {
  const before = 100 + ((i * 397) % 2900);
  const q = quote(`${prefix}${String(i + 1).padStart(3, '0')}`, Math.round(before * (1 + wave(i + 1) * 0.035) * 20) / 20, before);
  const open = before * (1 + wave(i + 50) * 0.015);
  return { ...q, open, high: Math.max(q.ltp, open) * 1.006, low: Math.min(q.ltp, open) * 0.995, volume: Math.round(1e5 + Math.abs(wave(i + 9)) ** 2 * 9e6) };
});
const SECTORS = ['Banks', 'Metals', 'IT services', 'Pharma', 'Energy', 'Autos', 'Consumer', 'Finance', 'Construction', 'Power', 'Chemicals', 'Telecom'];
/** Test sectors, in the shape of the company information of the bridge. */
const sectorOf = (symbol) => SECTORS[[...symbol].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % SECTORS.length];
/** Made-up company figures: a P/E above its sector, a P/B below its industry. */
const company = (symbol) => ({
  symbol,
  fetchedAt: new Date().toISOString(),
  sections: {
    CO: { MARKET_CAP: '184210', SECTOR: sectorOf(symbol), INDUSTRY: 'TEST DATA', DIVIDEND_YIELD: '0.72', EPS: '131.2', EBITDA: '20790', BOOK_VALUE: '1044.6', FIFTY_TWO_WEEK_HIGH: '270.5', FIFTY_TWO_WEEK_LOW: '180.25' },
    RATIOS: { PE_RATIO: '18.4', PB_RATIO: '2.31', DEBT_TO_EQUITY: '0.44', PE_TO_SECTOR_PE: '1.09', ROE: '14.8', ROCE: '7.9', INDUSTRY_PB_RATIO: '2.6', INDUSTRY_DEBT_TO_EQUITY: '0.44', INDUSTRY_DIVIDEND_YIELD: '0.5' },
    SHP: { REPORTING_PERIOD: '202609', PROMOTER_HOLDING: '26', FII_HOLDING: '38', DII_HOLDING: '24', PUBLIC_HOLDING: '12' },
  },
});
const display = { mode: 'live', delayMinutes: 0, source: 'TEST DATA' };
const snapshot = () => ({
  marketOpen: true,
  indices: [quote('NIFTY', 10_100, 10_000), quote('BANKNIFTY', 19_800, 20_000), quote('SENSEX', 30_000), quote('FINNIFTY', 9_090, 9_000), quote('INDIAVIX', 10)],
  sectors: [quote('NIFTYIT', 5_100, 5_000), quote('NIFTYPHARMA', 4_950, 5_000)],
  stocks: [quote('TESTONE', 100), quote('TESTTWO', 252.5, 250), quote('TESTTHREE', 49.5, 50), ...crowd('TEST', 205)], etfs: crowd('TESTETF', 40),
  commodities: many ? [quote('GOLD', 96_550, 96_250), quote('SILVER', 91_205, 91_590), quote('CRUDEOIL', 6_124, 6_056), quote('NATURALGAS', 248.3, 253.1), quote('COPPER', 850)] : [], display,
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
  if (url.pathname === '/companyinfo') return json({ info: company((url.searchParams.get('symbol') ?? '').toUpperCase()) });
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
