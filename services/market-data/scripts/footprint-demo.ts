import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';
loadEnv({ path: resolve(__dirname, '../../../.env') });
import * as http from 'node:http';
import { PrismaClient } from '@prisma/client';
import { DemoFootprint, FootprintRecorder, isTradingDay, sessionStart, type FootprintFeedState } from '@startova/market-data';
import { answerFootprint, isFootprintRoute } from './footprint/routes';
import { prismaFootprintStore } from './footprint/store';

/**
 * TEST DATA for the footprint screen: made-up packets through the real recorder into
 * the database, and the two routes services/api reads. No Dhan, no open market.
 *
 *   npm run footprint:demo -w @startova/market-data-service -- [port] [connected|disconnected|auth] [closed]
 *
 * Point FOOTPRINT_FEED_URL of an isolated API at it. Its rows are saved as source
 * "demo", so they never mix with recorded ones.
 */
if (process.env.NODE_ENV === 'production') {
  console.error('[footprint-demo] test data is not for production');
  process.exit(1);
}
const [port = '4611', state = 'connected', closed] = process.argv.slice(2);
let day = new Date();
while (!isTradingDay(day)) day = new Date(day.getTime() - 86_400_000);
// 11:42 of the newest trading day, or half past three when it is to be closed.
const until = sessionStart(day.getTime()) + (closed === 'closed' ? 375 : 147) * 60_000;
const demo = new DemoFootprint({ until, state: state as FootprintFeedState, closed: closed === 'closed', silent: ['TESTFOUR'] });

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  const recorder = new FootprintRecorder({ keys: demo.instruments.map((i) => i.key), store: prismaFootprintStore(prisma, demo.name), now: () => demo.now(), log: (line) => console.log(line) });
  // The made-up day is drawn anew each time, so yesterday's run must not add to it.
  await prisma.footprintMinute.deleteMany({ where: { source: demo.name } });
  await recorder.load();
  demo.fill((t) => recorder.push(t));
  await recorder.flush();
  setInterval(() => demo.step((t) => recorder.push(t)), 500);
  setInterval(() => void recorder.flush(), 1_000);
  http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (isFootprintRoute(url.pathname)) return answerFootprint(demo, recorder, url, res);
    res.writeHead(404).end();
  }).listen(Number(port), '127.0.0.1', () => console.log(`[footprint-demo] TEST DATA on http://127.0.0.1:${port}, ${demo.instruments.length} stocks, feed ${state}${closed ? ', closed' : ''}`));
}
main().catch((err) => { console.error('[footprint-demo]', err instanceof Error ? err.message : err); process.exit(1); });
