import type * as http from 'node:http';
import { FOOTPRINT_TIMEFRAMES, type FootprintCollector, type FootprintInstrument, type FootprintKind, type FootprintRecorder, type FootprintSource, type FootprintStatus, type FootprintTimeframe } from '@startova/market-data';

const PREFIX = '/footprint/';
export const isFootprintRoute = (pathname: string) => pathname.startsWith(PREFIX);

type CollectingSource = FootprintSource & { collector: FootprintCollector<never> | FootprintCollector<FootprintInstrument> };

/**
 * The footprint for services/api alone. These routes are NOT on the web app's /feed
 * allowlist (apps/web/feed-proxy-routes.mjs) and must stay off it: services/api checks
 * the subscription, or the operator, before it asks here.
 *
 *   GET  status    state of market, feed and storage; `list=0` leaves out the instruments
 *   GET  find      the instrument on a chart, and how it stands with its footprint
 *   GET  search    everything there is, collected or not
 *   GET  candles   ordinary candles of any instrument on the list
 *   GET  coverage  what is wanted and what is left out, with the reason
 *   GET  health    the numbers for an operator
 *   POST refresh   the database has a new setting or request: read it now, not in a few seconds
 */
export function answerFootprint(source: CollectingSource | null, recorder: FootprintRecorder | null, method: string, caller: string | undefined, url: URL, res: http.ServerResponse): void {
  const send = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (!source || !recorder) return send(503, { error: 'The footprint recorder is off (FOOTPRINT_RECORDER).' });
  const what = url.pathname.slice(PREFIX.length), q = url.searchParams;
  const text = (name: string) => q.get(name)?.trim() || undefined;
  const number = (name: string) => { const n = Number(q.get(name)); return q.get(name)?.trim() && Number.isFinite(n) ? n : undefined; };
  const side = () => { const s = text('side'); return s === 'CE' || s === 'PE' ? s : undefined; };
  const { collector } = source;

  if (what === 'refresh') {
    // The header keeps a web page of somebody's browser from sending this.
    if (method !== 'POST' || !caller) return send(405, { error: 'POST with a caller' });
    collector.refresh().then(() => send(200, { version: collector.version }), () => send(502, { error: 'It cannot be read right now.' }));
    return;
  }
  if (method !== 'GET') return send(405, { error: 'GET only' });
  if (what === 'status') {
    const brief: Omit<FootprintStatus, 'instruments'> = { source: source.name, testData: source.testData, now: source.now(), marketOpen: source.marketOpen(), feed: source.feed(), storage: recorder.storage(), version: collector.version };
    if (q.get('list') === '0') return send(200, brief);
    return send(200, {
      ...brief,
      instruments: source.instruments.map(({ key, exchange, symbol, name, tickSize, instrumentType, underlying, expiry, strike, optionType }) => ({ key, exchange, symbol, name, tickSize, instrumentType, underlying, expiry, strike, optionType, lastTradeAt: recorder.lastTradeAt(key), volume: recorder.volume(key) })),
    });
  }
  if (what === 'find') {
    const found = collector.find({ key: text('key'), symbol: text('symbol'), expiry: text('expiry'), strike: number('strike'), side: side() });
    return send(found.ok ? 200 : 404, found);
  }
  if (what === 'search') {
    const kind = text('kind');
    return send(200, collector.search({ words: text('q')?.slice(0, 80), kind: kind === 'SHARE' || kind === 'FUTURE' || kind === 'OPTION' ? (kind as FootprintKind) : undefined, underlying: text('underlying'), expiry: text('expiry'), strike: number('strike'), side: side(), limit: number('limit') }));
  }
  if (what === 'coverage') return send(200, collector.snapshot(source.name, { type: text('type'), underlying: text('underlying'), state: text('state'), q: text('q'), limit: number('limit'), offset: number('offset') }));
  if (what === 'health') {
    return send(200, { source: source.name, testData: source.testData, now: source.now(), marketOpen: source.marketOpen(), feed: source.feed(), storage: { ...recorder.storage(), waiting: recorder.waiting(), savedAt: recorder.savedAt() }, delayMs: recorder.delayMs(), ...collector.health() });
  }
  if (what === 'candles') {
    const key = text('key') ?? '', tf = number('tf') as FootprintTimeframe;
    if (!FOOTPRINT_TIMEFRAMES.includes(tf) || !collector.get(key)) return send(400, { error: 'unknown instrument or candle length' });
    source.candles(key, tf).then((candles) => send(200, { candles }), () => send(502, { error: 'The candles cannot be read right now.' }));
    return;
  }
  send(404, { error: 'no such route' });
}
