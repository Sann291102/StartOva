import type * as http from 'node:http';
import { FOOTPRINT_TIMEFRAMES, type FootprintRecorder, type FootprintSource, type FootprintStatus, type FootprintTimeframe } from '@startova/market-data';
import type { FootprintCoverageFilter, FootprintCoverageSnapshot } from './dhan-host';

const PREFIX = '/footprint/';
export const isFootprintRoute = (pathname: string) => pathname.startsWith(PREFIX);

type CoverageCapableSource = FootprintSource & {
  coverageSnapshot?: (filter: FootprintCoverageFilter) => FootprintCoverageSnapshot;
};

/**
 * GET /footprint/status, GET /footprint/coverage and GET /footprint/candles, for
 * services/api alone: they are NOT on the web app's /feed allowlist
 * (apps/web/feed-proxy-routes.mjs) and must stay off it. services/api checks the
 * subscription before it asks here.
 */
export function answerFootprint(source: CoverageCapableSource | null, recorder: FootprintRecorder | null, url: URL, res: http.ServerResponse): void {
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
      instruments: source.instruments.map(({ key, exchange, symbol, name, tickSize, instrumentType, underlying, expiry, strike, optionType, lotSize, priorityTier, coverageState, coverageReason }) => ({
        key,
        exchange,
        symbol,
        name,
        tickSize,
        ...(instrumentType ? { instrumentType } : {}),
        ...(underlying ? { underlying } : {}),
        ...(expiry ? { expiry } : {}),
        ...(strike !== undefined ? { strike } : {}),
        ...(optionType ? { optionType } : {}),
        ...(lotSize !== undefined ? { lotSize } : {}),
        ...(priorityTier !== undefined ? { priorityTier } : {}),
        ...(coverageState ? { coverageState } : {}),
        ...(coverageReason ? { coverageReason } : {}),
        lastTradeAt: recorder.lastTradeAt(key),
        volume: recorder.volume(key),
      })),
    };
    return send(200, status);
  }
  if (what === 'coverage') {
    if (!source.coverageSnapshot) return send(404, { error: 'coverage not supported by this source' });
    const limit = Number(url.searchParams.get('limit') ?? '50');
    const offset = Number(url.searchParams.get('offset') ?? '0');
    return send(
      200,
      source.coverageSnapshot({
        type: url.searchParams.get('type') ?? undefined,
        underlying: url.searchParams.get('underlying') ?? undefined,
        state: url.searchParams.get('state') ?? undefined,
        q: url.searchParams.get('q') ?? undefined,
        limit: Number.isFinite(limit) ? limit : 50,
        offset: Number.isFinite(offset) ? offset : 0,
      }),
    );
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
