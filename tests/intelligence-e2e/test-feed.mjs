/**
 * TEST DATA price feed for the journeys that need a price and no provider:
 * three TEST stocks (TESTONE stays at 100), the index and sector names the screens
 * look for with round made-up values, always "open", in the shapes of the live-feed
 * bridge. A price moves only when a journey asks for it (`/test/price?symbol=TESTTWO&ltp=245`,
 * with `&old=1` for a price of twenty minutes ago, and without `ltp` to put it back; its days follow a
 * story with `/test/story?symbol=TESTTWO&part=rise`, then `&part=fall`, and without `part` no longer), so a journey can say to the paisa what a paper
 * account must hold.
 *
 * `/test/fault?candles=1` refuses every chart as the bridge does when its source is asked too often,
 * `&stream=1` ends the price streams and answers new ones with an error, as the website does while
 * the bridge starts; without them both work again.
 *
 * `/test/setup?symbol=TESTTWO` gives a symbol (and its options) the candles of one complete setup of the
 * institutional rulebook, whose return to the block is at noon of the newest trading day; `&off=1` takes it back.
 *
 * With `TEST_FUND=1` there is the fund NIFTYBEES too, which the Quant bots trade.
 *
 * Run: node test-feed.mjs [port] [many] [closed], and point DHAN_LIVE_URL and FEED_PROXY_TARGET
 * of an isolated stack at it. With `many` there are 205 more TEST stocks, some ETFs
 * and commodities, to look at full pages and to measure them. The four indices have an
 * option chain, worked out with the usual formula from the fixed price. It listens on this machine only and must never
 * stand behind a stack that a customer uses.
 */
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4640);
/** `TEST_DAY=2026-12-24` with `closed` stands still on a finished day, to go with the footprint demo of that day. */
const today = () => process.env.TEST_DAY ?? new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
/** What a journey has broken, and the open price streams. */
let fault = { candles: false, stream: false };
const streams = new Set();
/** Prices a journey has moved, by symbol. */
const moved = new Map();
const quote = (symbol, fixed, before = fixed) => quoteAt(symbol, moved.get(symbol)?.ltp ?? fixed, before);
const quoteAt = (symbol, ltp, before) => ({
  instrumentId: symbol, symbol, displayName: `Test data ${symbol}`, ltp,
  change: ltp - before, changePct: ((ltp - before) / before) * 100,
  open: before, high: Math.max(ltp, before), low: Math.min(ltp, before), close: before, previousClose: before,
  bid: ltp, ask: ltp, volume: 1000, priceSource: 'live',
  marketStatus: openNow ? 'open' : 'closed', session: today(), updatedAt: new Date().toISOString(),
});
const many = process.argv[3] === 'many';
/** With `closed` the exchange is shut, to look at a finished day. */
const openNow = process.argv[4] !== 'closed';
/** Between -1 and 1, always the same for the same number. */
const wave = (i) => Math.sin(i * 12.9898) * Math.cos(i * 4.1414);
const crowd = (prefix, n) => Array.from({ length: many ? n : 0 }, (_, i) => {
  const before = 100 + ((i * 397) % 2900);
  const q = quote(`${prefix}${String(i + 1).padStart(3, '0')}`, Math.round(before * (1 + wave(i + 1) * 0.035) * 20) / 20, before);
  const open = before * (1 + wave(i + 50) * 0.015);
  return { ...q, open, high: Math.max(q.ltp, open) * 1.006, low: Math.min(q.ltp, open) * 0.995, volume: Math.round(1e5 + Math.abs(wave(i + 9)) ** 2 * 9e6) };
});
/** TEST shares outside F&O, for the market map; the last one has never traded. `TEST_CASH=2400` makes as many as NSE has. */
const cash = () => {
  const n = Number(process.env.TEST_CASH ?? 12);
  const fields = ['id', 'symbol', 'name', 'ltp', 'previousClose', 'changePct', 'open', 'high', 'low', 'volume', 'session', 'at', 'live'];
  const rows = Array.from({ length: n }, (_, i) => {
    const symbol = `CASH${String(i + 1).padStart(4, '0')}`;
    if (i === n - 1) return [symbol, symbol, `Test data ${symbol}`, null, null, null, null, null, null, null, null, null, 0];
    const before = 50 + ((i * 131) % 900);
    const ltp = Math.round(before * (1 + wave(i + 7 + (process.env.TEST_CASH ? Date.now() / 1e4 : 0)) * 0.04) * 20) / 20;
    return [symbol, symbol, `Test data ${symbol}`, ltp, before, ((ltp - before) / before) * 100, before, Math.max(ltp, before) * 1.01, Math.min(ltp, before) * 0.99, 1000 * (i + 1), today(), new Date().toISOString(), 1];
  });
  return { marketOpen: openNow, servedAt: new Date().toISOString(), display, fields, rows };
};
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
const move = (q) => {
  const m = moved.get(q.symbol);
  if (!m) return q;
  return { ...q, ltp: m.ltp, change: m.ltp - q.previousClose, changePct: ((m.ltp - q.previousClose) / q.previousClose) * 100, updatedAt: new Date(Date.now() - (m.old ? 20 * 60_000 : 0)).toISOString() };
};
/**
 * With `TEST_FOOTPRINT=<address of the footprint demo>` the first stocks trade what the demo
 * trades (its finished day, as `TEST_DAY`), so that a footprint fits its candle.
 */
const demo = new Map();
for (const s of process.env.TEST_FOOTPRINT ? ['TESTONE', 'TESTTWO', 'TESTTHREE'] : []) {
  const { candles } = await (await fetch(`${process.env.TEST_FOOTPRINT}/footprint/candles?key=NSE:${s}&tf=5`)).json();
  demo.set(s, candles.filter((c) => c.time >= Date.parse(`${today()}T09:15:00+05:30`)).map(({ time, ...c }) => ({ timestamp: time, ...c })));
}
const FIRST = [['TESTONE', 100, 100], ['TESTTWO', 252.5, 250], ['TESTTHREE', 49.5, 50]].map(([s, ltp, before]) => (demo.has(s) ? [s, demo.get(s).at(-1).close, Math.round(demo.get(s)[0].open * 0.985)] : [s, ltp, before]));
const snapshot = () => ({
  marketOpen: openNow,
  indices: [quote('NIFTY', 10_100, 10_000), quote('BANKNIFTY', 19_800, 20_000), quote('SENSEX', 30_000), quote('FINNIFTY', 9_090, 9_000), quote('INDIAVIX', 10)],
  sectors: [quote('NIFTYIT', 5_100, 5_000), quote('NIFTYPHARMA', 4_950, 5_000)],
  stocks: [...FIRST.map(([s, ltp, before]) => quote(s, ltp, before)), ...crowd('TEST', 205)].map(move), etfs: [...crowd('TESTETF', 40), ...(process.env.TEST_FUND ? [quote('NIFTYBEES', 275)] : [])],
  commodities: many ? [quote('GOLD', 96_550, 96_250), quote('SILVER', 91_205, 91_590), quote('CRUDEOIL', 6_124, 6_056), quote('NATURALGAS', 248.3, 253.1), quote('COPPER', 850)] : [], display,
});

/** Lots of the test indices, in the numbers of the exchange. */
const LOTS = { NIFTY: 65, BANKNIFTY: 30, FINNIFTY: 60, SENSEX: 20 };
const STEPS = { NIFTY: 50, BANKNIFTY: 100, FINNIFTY: 50, SENSEX: 100 };
/** The next Thursdays: test expiries that are never in the past. */
const expiries = () => {
  const now = Date.parse(`${today()}T00:00:00Z`);
  const first = now + ((4 - new Date(now).getUTCDay() + 7) % 7 || 7) * 86_400_000;
  return [0, 1, 2, 4].map((w) => new Date(first + w * 7 * 86_400_000).toISOString().slice(0, 10));
};
const normal = (x) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const p = 0.3989423 * Math.exp((-x * x) / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
};
/** One side of one strike by the usual formula: made up, but every strike fits the others. */
const optionLeg = (spot, strike, years, type) => {
  const iv = 0.13;
  const root = iv * Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + ((iv * iv) / 2) * years) / root;
  const call = spot * normal(d1) - strike * normal(d1 - root);
  const ltp = Math.max(0.05, Math.round((type === 'CE' ? call : call - spot + strike) * 20) / 20);
  const density = 0.3989423 * Math.exp((-d1 * d1) / 2);
  const oi = Math.round(6e4 * Math.exp(-(((strike - spot) / (spot * 0.02)) ** 2)) + 5000 + Math.abs(wave(strike + (type === 'CE' ? 1 : 2))) * 2e4);
  return {
    ltp, previousClose: Math.round(ltp * (1 - wave(strike) * 0.08) * 20) / 20, oi, previousOi: Math.round(oi * 0.92), volume: oi * 3, previousVolume: oi * 2, iv: iv * 100, bid: ltp, ask: ltp,
    delta: type === 'CE' ? normal(d1) : normal(d1) - 1, gamma: density / (spot * root), theta: (-spot * density * iv) / (2 * Math.sqrt(years)) / 365, vega: (spot * density * Math.sqrt(years)) / 100,
  };
};
const chain = (symbol, asked) => {
  const spot = snapshot().indices.find((q) => q.symbol === symbol)?.ltp;
  if (!spot || !LOTS[symbol]) return null;
  const list = expiries();
  const expiry = list.includes(asked) ? asked : list[0];
  const years = (Date.parse(`${expiry}T15:30:00+05:30`) - Date.now()) / (365 * 86_400_000);
  const step = STEPS[symbol];
  const at = Math.round(spot / step) * step;
  const strikes = Array.from({ length: 41 }, (_, i) => at + (i - 20) * step);
  return { spot, resolvedExpiry: expiry, requestedExpiry: asked, autoRolled: expiry !== asked, strikes: strikes.map((strike) => ({ strike, ce: optionLeg(spot, strike, years, 'CE'), pe: optionLeg(spot, strike, years, 'PE') })) };
};

/**
 * Finished 5-minute candles inside the hours of the exchange, for the last five weekdays and
 * today: every day ends where the next begins, and today runs from the open to the fixed price
 * of the stock, through a dip or a rise that differs from stock to stock.
 */
const sessions = (symbol) => {
  const all = snapshot();
  const list = [...all.indices, ...all.sectors, ...all.stocks, ...all.etfs];
  const i = list.findIndex((q) => q.symbol === symbol);
  if (i < 0) return [];
  const { previousClose: before, open, ltp } = list[i];
  const index = i < all.indices.length + all.sectors.length;
  const opens = (days) => Date.parse(`${today()}T09:15:00+05:30`) - days * 86_400_000;
  const back = Array.from({ length: 9 }, (_, d) => d + 1).filter((d) => ![0, 6].includes(new Date(opens(d)).getUTCDay())).slice(0, 5).reverse();
  const market = (x) => -0.006 * Math.sin(Math.PI * Math.min(1, x * 1.15)) + 0.002 * Math.sin(x * 9);
  const day = (days, from, to) => {
    const level = (k) => from + (to - from) * (k / 75) + before * ((days ? 0.4 : 1) * (market(k / 75) - market(1) * (k / 75)) * (0.6 + Math.abs(wave(i + 2))) + 0.0035 * Math.sin(k / 6 + i) * Math.sin((Math.PI * k) / 75) + (k % 75 ? 0.0012 * wave(k + i * 7 + days) : 0));
    return Array.from({ length: 75 }, (_, k) => {
      const [o, c] = [level(k), level(k + 1)];
      const wick = before * 0.0008 * (1 + Math.abs(wave(k + i)));
      return { timestamp: opens(days) + k * 300_000, open: o, close: c, high: Math.max(o, c) + wick, low: Math.min(o, c) - wick, volume: index ? 0 : Math.round((2e4 + Math.abs(wave(k + i + days)) * 5e4) * (1 + 1.5 * Math.cos((Math.PI * k) / 75) ** 2) * (days ? 1 : 0.6 + Math.abs(wave(i + 4)) * 1.4)) };
    });
  };
  const ends = back.map((_, n) => before * (1 + 0.012 * wave(i + n * 3)));
  ends[back.length - 1] = before;
  const past = back.flatMap((d, n) => day(d, n ? ends[n - 1] : before * 0.99, ends[n]));
  return [...past, ...(demo.get(symbol) ?? day(0, open, ltp))].filter((c) => c.timestamp + 300_000 <= Date.now());
};

/** Days that rise in three steps, and then fall through the last low of the rise. In percent of the fixed price. */
const STORY = { rise: [[0, 80], [10, 90], [17, 86], [28, 97], [36, 92], [48, 104], [55, 100], [59, 103]] };
STORY.fall = [...STORY.rise, [66, 108], [78, 88], [84, 92], [94, 80], [99, 83]];
const told = new Map();
const storyBars = (base, corners) => {
  const n = corners.at(-1)[0] + 1, midnight = Date.parse(`${today()}T00:00:00+05:30`);
  const level = (i) => { const k = Math.max(1, corners.findIndex(([b]) => b >= i)), [a, p] = corners[k - 1], [b, q] = corners[k]; return (base * (p + ((q - p) * (Math.max(a, i) - a)) / (b - a))) / 100; };
  // The same days in both parts: what comes later is added at the end, and moves nothing before it.
  return Array.from({ length: n }, (_, i) => { const [open, close] = [level(i - 1), level(i)], wick = base * 0.003 * (1 + Math.abs(wave(i))); return { timestamp: midnight - (110 - i) * 86_400_000, open, close, high: Math.max(open, close) + wick, low: Math.min(open, close) - wick, volume: 1000 + i * 10 }; });
};

/** Symbols that show the setup of the rulebook, and its candles as they are asserted in services/api (institutional/test-candles.ts). */
const setups = new Set();
const SETUP_BARS = [[106, 106.6, 104.8, 105], [105, 105.4, 102.6, 103], [103, 103.4, 100.1, 101], [101, 103.6, 100.8, 103.2], [103.2, 105, 102.8, 104.6], [104.6, 105.2, 103.8, 104], [104, 104.3, 102, 102.4], [102.4, 102.8, 100, 100.9], [100.9, 102.9, 100.7, 102.4], [102.4, 102.8, 101.2, 101.5], [101.5, 101.8, 98.2, 100.8], [100.8, 101.6, 100.3, 100.6], [100.6, 103.6, 100.5, 103.4], [103.4, 106.8, 103.2, 106.5], [106.5, 108, 105.9, 107.6], [107.6, 108.2, 106.4, 106.8], [106.8, 107, 104.6, 104.9], [104.9, 105.1, 102.6, 102.9], [102.9, 103.2, 101.2, 102.6]];
const setupCandles = (price, interval) => {
  const FIVE = 300_000, DAY = 86_400_000, weekend = (t) => [0, 6].includes(new Date(t + 19_800_000).getUTCDay());
  let noon = Date.parse(`${today()}T12:00:00+05:30`);
  while (weekend(noon) || noon + FIVE > Date.now()) noon -= DAY;
  const open = noon - 165 * 60_000, start = noon - (SETUP_BARS.length - 1) * FIVE, out = [], add = (t, o, h, l, c, v) => out.push([t, o, h, l, c, v]);
  for (let d = 9; d >= 1; d--) {
    const wave = (i) => 104 + (9 - d) * 0.6 + Math.sin((i / 75) * 2 * Math.PI) * 5 + (i / 75) * 0.6;
    for (let i = 0; i < 75; i++) add(open - d * DAY + i * FIVE, wave(i), Math.max(wave(i), wave(i + 1)) + 0.5, Math.min(wave(i), wave(i + 1)) - 0.5, wave(i + 1), 1000);
  }
  for (let t = open, i = 0; t < start; t += FIVE, i++) add(t, ...(i === 5 ? [107, 115, 106, 106.6] : i % 2 ? [107, 108, 106, 106.6] : [106.6, 107.9, 106.1, 107]), 1000);
  SETUP_BARS.forEach((r, i) => add(start + i * FIVE, ...r, 1500));
  // The newest price of the feed is that of the last candle.
  const scale = price / 102.6, size = { '15m': 3, '1h': 12 }[interval] ?? 1, bars = [];
  for (const [t, o, h, l, c, v] of out) {
    const last = bars.at(-1), at = t - ((t - open) % (size * FIVE) + size * FIVE) % (size * FIVE);
    if (size > 1 && last?.timestamp === at) Object.assign(last, { high: Math.max(last.high, h * scale), low: Math.min(last.low, l * scale), close: c * scale, volume: last.volume + v });
    else bars.push({ timestamp: at, open: o * scale, high: h * scale, low: l * scale, close: c * scale, volume: v });
  }
  return bars;
};

/** Sixty completed days that swing one percent around the fixed price; with `many` a year, and shorter candles too. */
const candles = (symbol, interval = '1d', price = null) => {
  const { indices, sectors, stocks, etfs, commodities } = snapshot();
  const base = price ?? [...indices, ...sectors, ...stocks, ...(many ? [...etfs, ...commodities] : [])].find((q) => q.symbol === symbol.toUpperCase())?.previousClose;
  if (!base) return [];
  if (interval === '1d' && told.has(symbol.toUpperCase())) return storyBars(base, STORY[told.get(symbol.toUpperCase())]);
  if (many && interval === '5m' && price === null) return sessions(symbol.toUpperCase());
  if (many) {
    const [n, ms] = { '1m': [375, 60_000], '5m': [225, 300_000], '15m': [200, 900_000], '1h': [180, 3_600_000] }[interval] ?? [420, 86_400_000];
    const end = interval === '1d' ? Date.parse(`${today()}T00:00:00+05:30`) : Math.floor(Date.now() / ms) * ms;
    const wide = interval === '1d' ? 1 : 0.25;
    const swing = (i) => Math.sin(i / 23) * 4 + Math.sin(i / 7) * 1.5 + wave(i) * 0.8;
    const level = (i) => base * (1 + (wide * (swing(i) - swing(n))) / 100);
    return Array.from({ length: n }, (_, i) => {
      const [open, close] = [level(i), level(i + 1)];
      const wick = base * wide * 0.004 * (1 + Math.abs(wave(i + 3)));
      return { timestamp: end - (n - i) * ms, open, close, high: Math.max(open, close) + wick, low: Math.min(open, close) - wick, volume: indices.some((q) => q.symbol === symbol) ? 0 : Math.round(4e4 + Math.abs(wave(i + 7)) * 9e4) };
    });
  }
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
  if (url.pathname === '/status') return json({ marketOpen: openNow, feedStatus: 'connected', display });
  if (url.pathname === '/health') return json({ status: 'ok', reason: null, marketOpen: openNow, feedStatus: 'connected', feedReason: null, lastTickAgeMs: 0, credential: { healthy: true, lastFault: null }, display });
  if (url.pathname === '/quotes') return json(snapshot());
  if (url.pathname === '/quotes/cash') return json(cash());
  if (url.pathname === '/test/price') {
    const symbol = url.searchParams.get('symbol') ?? '';
    const ltp = Number(url.searchParams.get('ltp'));
    if (ltp > 0) moved.set(symbol, { ltp, old: url.searchParams.get('old') === '1' });
    else moved.delete(symbol);
    return json({ moved: Object.fromEntries(moved) });
  }
  if (url.pathname === '/test/fault') {
    fault = { candles: url.searchParams.get('candles') === '1', stream: url.searchParams.get('stream') === '1' };
    if (fault.stream) for (const open of streams) open.destroy();
    return json({ fault });
  }
  if (url.pathname === '/candles' && fault.candles) return json({ candles: [], source: 'error', fault: 'rate-limit', error: 'TEST DATA fault', needsOperator: false });
  if (url.pathname === '/stream' && fault.stream) return json({ message: 'TEST DATA fault' }, 500);
  if (url.pathname === '/test/story') {
    const symbol = (url.searchParams.get('symbol') ?? '').toUpperCase(), part = url.searchParams.get('part') ?? '';
    if (STORY[part]) told.set(symbol, part);
    else told.delete(symbol);
    return json({ told: Object.fromEntries(told) });
  }
  if (url.pathname === '/companyinfo') return json({ info: company((url.searchParams.get('symbol') ?? '').toUpperCase()) });
  if (url.pathname === '/instrument') {
    const symbol = (url.searchParams.get('symbol') ?? '').toUpperCase();
    if (LOTS[symbol]) return json({ instrument: { symbol, displayName: `Test data ${symbol}`, tradingSymbol: symbol, exchange: symbol === 'SENSEX' ? 'BSE' : 'NSE', exchangeSegment: 'IDX_I', securityId: symbol, instrumentType: 'INDEX', isin: null, lotSize: 1, derivativeLotSize: LOTS[symbol], tickSize: 0.05, expiryDate: null } });
    const fund = snapshot().etfs.some((q) => q.symbol === symbol);
    const known = fund || snapshot().stocks.some((q) => q.symbol === symbol);
    return json({
      instrument: known
        ? { symbol, displayName: `Test data ${symbol}`, tradingSymbol: symbol, exchange: 'NSE', exchangeSegment: 'NSE_EQ', securityId: symbol, instrumentType: fund ? 'ETF' : 'EQUITY', isin: null, lotSize: 1, derivativeLotSize: null, tickSize: 0.05, expiryDate: null }
        : null,
    });
  }
  // The chart draws nothing from any other source, which is right; only here is the name borrowed.
  const ask = Object.fromEntries(url.searchParams);
  if (url.pathname === '/test/setup') {
    if (ask.off) setups.delete(ask.symbol); else setups.add(ask.symbol);
    return json({ setups: [...setups] });
  }
  if (url.pathname === '/candles' && setups.has(ask.symbol) && ask.interval !== '1d') {
    const q = [...snapshot().indices, ...snapshot().stocks].find((x) => x.symbol === ask.symbol);
    return json({ candles: q ? setupCandles(q.ltp, ask.interval) : [], source: 'dhan' });
  }
  if (url.pathname === '/candles') return json({ candles: candles(ask.symbol ?? '', ask.interval), source: 'dhan' });
  if (url.pathname === '/optionchain/expirylist') return json({ expiries: LOTS[ask.symbol] ? expiries() : [] });
  if (url.pathname === '/optionchain') return json(chain(ask.symbol, ask.expiry) ?? { spot: null, strikes: [], resolvedExpiry: null });
  if (url.pathname === '/candles/option' || url.pathname === '/instrument/option') {
    const row = expiries().includes(ask.expiry) ? chain(ask.symbol, ask.expiry)?.strikes.find((x) => x.strike === Number(ask.strike)) : undefined;
    const leg = ask.type === 'CE' ? row?.ce : row?.pe;
    if (url.pathname === '/candles/option') return json({ candles: !leg ? [] : setups.has(ask.symbol) && ask.interval !== '1d' ? setupCandles(leg.ltp, ask.interval) : candles(ask.symbol, ask.interval, leg.previousClose), source: leg ? 'dhan' : 'none' });
    const id = [ask.symbol, ask.expiry, ask.strike, ask.type].join('-');
    return json({ instrument: leg ? { securityId: `T${id}`, exchangeSegment: 'NSE_FNO', dhanInstrument: 'OPTIDX', lotSize: LOTS[ask.symbol], tickSize: 5, tradingSymbol: id, displayName: `${ask.symbol} ${ask.expiry} ${ask.strike} ${ask.type === 'CE' ? 'CALL' : 'PUT'}`, underlying: ask.symbol, expiry: ask.expiry, strike: Number(ask.strike), optionType: ask.type } : null });
  }
  if (url.pathname === '/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' });
    const send = () => res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    send();
    const timer = setInterval(send, 1000);
    streams.add(res);
    req.on('close', () => { clearInterval(timer); streams.delete(res); });
    return undefined;
  }
  return json({ message: 'not in the test feed' }, 404);
}).listen(port, '127.0.0.1', () => console.log(`TEST DATA feed on ${port}`));
