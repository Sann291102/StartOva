/**
 * TEST DATA price bridge for the isolated stack. Every price here is invented.
 *
 * It answers the few live-feed routes the paper engine reads, so the REAL
 * scanner, Trader CEO, execution gates, order engine and position manager can
 * be watched taking a trade from start to finish at any time, and so a price
 * can be moved to reach a stop. It holds no credentials and calls nobody.
 *
 *   node support/test-data-bridge.mjs            (port 4610, or TEST_BRIDGE_PORT)
 *
 * Point the isolated API at it with DHAN_LIVE_URL. It refuses the owner's
 * bridge port (4600), so it can never stand in for the real feed.
 *
 *   NIFTY      a setup that validates, with contracts that pay the required reward
 *   BANKNIFTY  a setup that validates, with contracts too expensive in time decay: refused
 *   others     flat: no setup
 *
 *   POST /test/move?symbol=NIFTY&points=-300   move the spot price
 *   POST /test/outage?on=1                     serve no option prices (orders cannot fill)
 */
import http from 'node:http';

const PORT = Number(process.env.TEST_BRIDGE_PORT || 4610);
if (PORT === 4600) throw new Error('4600 is the real feed bridge. Use another port.');

const BAR = 15 * 60_000;
const IST = 330 * 60_000;
const MARKETS = {
  NIFTY: { base: 24_500, seed: 5, step: 50, lot: 75, theta: 4 },
  BANKNIFTY: { base: 55_000, seed: 9, step: 100, lot: 30, theta: 900 },
  FINNIFTY: { base: 26_000, seed: null, step: 50, lot: 65, theta: 4 },
  MIDCPNIFTY: { base: 14_000, seed: null, step: 25, lot: 120, theta: 4 },
  SENSEX: { base: 80_000, seed: null, step: 100, lot: 20, theta: 4 },
};
const moved = Object.fromEntries(Object.keys(MARKETS).map((s) => [s, 0]));
let outage = false;

function rng(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The last `n` 15-minute session slots, the forming bar last. */
function slots(n, now) {
  const out = [];
  for (let t = Math.floor(now / BAR) * BAR; out.length < n; t -= BAR) {
    const ist = new Date(t + IST);
    const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (ist.getUTCDay() % 6 !== 0 && minute >= 555 && minute < 930) out.push(t);
  }
  return out.reverse();
}

const round = (v) => Math.round(v * 100) / 100;

function candles(symbol, now = Date.now()) {
  const m = MARKETS[symbol];
  if (!m) return [];
  const r = rng(m.seed ?? 1);
  let p = m.base;
  const drift = m.seed ? m.base * 0.0004 * (0.5 + r()) : 0;
  return slots(125, now).map((t, i) => {
    const open = p;
    const close = m.seed ? open + drift + (r() - 0.5) * m.base * 0.0016 : open;
    const high = Math.max(open, close) + r() * m.base * 0.0004;
    const low = Math.min(open, close) - r() * m.base * 0.0004;
    p = close;
    return { timestamp: new Date(t).toISOString(), open: round(open), high: round(high), low: round(low), close: round(close), volume: Math.round(1e5 * (1 + r() * (i > 119 ? 2 : 0.6))) };
  });
}

/** The last CLOSED bar's close, plus whatever the test moved it by. */
function spot(symbol) {
  const c = candles(symbol);
  return round((c.at(-2)?.close ?? MARKETS[symbol].base) + moved[symbol]);
}

function expiry() {
  const d = new Date(Date.now() + IST + 7 * 86_400_000);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const cdf = (x) => 1 / (1 + Math.exp(-1.7 * x));

function leg(symbol, strike, type) {
  const m = MARKETS[symbol];
  const width = m.base * 0.012;
  const d = ((type === 'CE' ? 1 : -1) * (spot(symbol) - strike)) / width;
  // Logistic price curve: smooth, always positive, and its slope is the delta below.
  const ltp = Math.max(0.05, round((width / 1.7) * Math.log(1 + Math.exp(1.7 * d))));
  const delta = cdf(d) * (type === 'CE' ? 1 : -1);
  return { ltp, bid: round(ltp * 0.998), ask: round(ltp * 1.002), oi: 500_000, volume: 200_000, iv: 13, delta, gamma: 0.0004, theta: -m.theta, previousClose: ltp };
}

function chain(symbol, wanted) {
  const m = MARKETS[symbol];
  if (outage || !m) return { spot: null, strikes: [], fault: 'test-outage', error: 'TEST DATA: outage switched on' };
  const atm = Math.round(spot(symbol) / m.step) * m.step;
  // Wide enough that a contract stays listed after the test moves the price.
  const strikes = Array.from({ length: 41 }, (_, i) => atm + (i - 20) * m.step);
  return { spot: spot(symbol), expiry: wanted, resolvedExpiry: expiry(), testData: true, strikes: strikes.map((k) => ({ strike: k, ce: leg(symbol, k, 'CE'), pe: leg(symbol, k, 'PE') })) };
}

const json = (res, body, status = 200) => {
  res.writeHead(status, { 'content-type': 'application/json', 'x-startova-test-data': 'true' });
  res.end(JSON.stringify(body));
};

http
  .createServer((req, res) => {
    const u = new URL(req.url, `http://localhost:${PORT}`);
    const symbol = (u.searchParams.get('symbol') || '').toUpperCase();
    if (req.method === 'POST' && u.pathname === '/test/move') {
      if (!MARKETS[symbol]) return json(res, { error: 'unknown symbol' }, 400);
      moved[symbol] = Number(u.searchParams.get('points')) || 0;
      return json(res, { symbol, spot: spot(symbol) });
    }
    if (req.method === 'POST' && u.pathname === '/test/outage') {
      outage = u.searchParams.get('on') === '1';
      return json(res, { outage });
    }
    switch (u.pathname) {
      case '/health':
      case '/status':
        return json(res, { ok: true, testData: true, marketOpen: true, feedStatus: 'connected', credential: { healthy: true }, display: { mode: 'live', delayMinutes: 0 } });
      case '/quotes': {
        const updatedAt = new Date().toISOString();
        const today = new Date(Date.now() + IST).toISOString().slice(0, 10);
        const indices = Object.keys(MARKETS).map((s) => ({ symbol: s, displayName: `${s} (TEST DATA)`, ltp: spot(s), bid: 0, ask: 0, previousClose: MARKETS[s].base, marketStatus: 'open', session: today, updatedAt }));
        return json(res, { testData: true, marketOpen: true, indices, stocks: [], etfs: [], commodities: [] });
      }
      case '/candles':
        return json(res, { source: 'test-data', candles: candles(symbol) });
      case '/optionchain/expirylist':
        return json(res, { expiries: [expiry()] });
      case '/optionchain':
        return json(res, chain(symbol, u.searchParams.get('expiry')));
      case '/instrument/option': {
        const m = MARKETS[symbol];
        const strike = Number(u.searchParams.get('strike'));
        const type = u.searchParams.get('type');
        const exp = u.searchParams.get('expiry');
        return json(res, {
          instrument: m
            ? { securityId: `TEST-${symbol}-${strike}-${type}`, exchangeSegment: 'NSE_FNO', dhanInstrument: 'OPTIDX', lotSize: m.lot, tickSize: 0.05, tradingSymbol: `TEST ${symbol} ${strike} ${type}`, displayName: `${symbol} ${strike} ${type} (TEST DATA)`, underlying: symbol, expiry: exp, strike, optionType: type }
            : null,
        });
      }
      default:
        return json(res, { error: 'not served by the TEST DATA bridge' }, 404);
    }
  })
  .listen(PORT, '127.0.0.1', () => console.log(`TEST DATA bridge on http://127.0.0.1:${PORT} (invented prices)`));
