import type * as http from 'node:http';
import { FOOTPRINT_TIMEFRAMES, type FootprintRecorder, type FootprintSource, type FootprintStatus, type FootprintTimeframe } from '@startova/market-data';

const PREFIX = '/footprint/';
export const isFootprintRoute = (pathname: string) => pathname.startsWith(PREFIX);

/**
 * GET /footprint/status and GET /footprint/candles, for services/api alone: they are
 * NOT on the web app's /feed allowlist (apps/web/feed-proxy-routes.mjs) and must
 * stay off it. services/api checks the subscription before it asks here.
 */
export function answerFootprint(source: FootprintSource | null, recorder: FootprintRecorder | null, url: URL, res: http.ServerResponse): void {
  const send = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (!source || !recorder) return send(503, { error: 'The footprint recorder is off (FOOTPRINT_RECORDER).' });
  const what = url.pathname.slice(PREFIX.length);
  if (what === 'status') {
    const status: FootprintStatus = {
      source: source.name,
      testData: source.testData,
      now: source.now(),
      marketOpen: source.marketOpen(),
      feed: source.feed(),
      storage: recorder.storage(),
      instruments: source.instruments.map(({ key, exchange, symbol, name, tickSize }) => ({ key, exchange, symbol, name, tickSize, lastTradeAt: recorder.lastTradeAt(key), volume: recorder.volume(key) })),
    };
    return send(200, status);
  }
  if (what === 'candles') {
    const key = url.searchParams.get('key') ?? '';
    const tf = Number(url.searchParams.get('tf')) as FootprintTimeframe;
    if (!FOOTPRINT_TIMEFRAMES.includes(tf) || !source.instruments.some((i) => i.key === key)) return send(400, { error: 'unknown stock or candle length' });
    source.candles(key, tf).then((candles) => send(200, { candles }), () => send(502, { error: 'The candles cannot be read right now.' }));
    return;
  }
  send(404, { error: 'no such route' });
}
