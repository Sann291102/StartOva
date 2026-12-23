/**
 * Task 9B: while the bridge serves 15-minute delayed prices, every tick is at
 * least 15 minutes old by design. The operator's feed-health read must not
 * call that an outage, and must still call a genuinely silent feed one.
 *
 * A real local HTTP server stands in for the bridge (no fetch mock).
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let server: Server;
let base = '';
let display: { mode: string; delayMinutes: number } | undefined;
let tickAgeMs = 0;
let MarketPriceService: typeof import('./market-price.service').MarketPriceService;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url?.startsWith('/status')) {
      res.end(JSON.stringify({ marketOpen: true, feedStatus: 'connected', credential: { healthy: true }, display }));
      return;
    }
    if (req.url?.startsWith('/quotes')) {
      const updatedAt = new Date(Date.now() - tickAgeMs).toISOString();
      res.end(JSON.stringify({ marketOpen: true, indices: [{ symbol: 'NIFTY', updatedAt }], stocks: [], etfs: [], commodities: [], display }));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // The service reads the bridge URL when it is imported: import it once,
  // after the env points at this server.
  vi.resetModules();
  process.env.DHAN_LIVE_URL = base;
  process.env.DHAN_LIVE_TIMEOUT_MS = '2000';
  ({ MarketPriceService } = await import('./market-price.service'));
}, 30_000);

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function read(): Promise<string> {
  // A fresh service each time: it caches /quotes briefly.
  const svc = new MarketPriceService({} as never);
  return (await svc.feedHealth(new Date(), 120_000)).health;
}

describe('feedHealth with a delayed display', () => {
  it('a 16-minute-old tick is ticking when prices are delayed 15 minutes, silent when live', async () => {
    tickAgeMs = 16 * 60_000;
    display = { mode: 'delayed', delayMinutes: 15 };
    expect(await read()).toBe('ticking');
    display = { mode: 'live', delayMinutes: 0 };
    expect(await read()).toBe('silent');
    display = undefined; // an older bridge with no stamp is live
    expect(await read()).toBe('silent');
  }, 20_000);

  it('a delayed feed that has truly stopped is still reported', async () => {
    tickAgeMs = 30 * 60_000; // 15 min delay + 2 min allowance is exceeded
    display = { mode: 'delayed', delayMinutes: 15 };
    expect(await read()).toBe('silent');
  }, 20_000);
});
