import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import { MarketPriceService } from './market-price.service';

/**
 * The first orders on an instrument nobody traded before, at the same moment,
 * against a REAL Postgres. Each used to create the row, and all but one failed on
 * the exchange number, which is unique too. STUBBED: the feed's answer (TEST DATA).
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/sim/instrument-race.db.spec.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('instrument-race.db.spec refuses port 5433 (the shared dev database).');
const PREFIX = `TESTIR${randomBytes(6).toString('hex').toUpperCase()}`;

describe.skipIf(!DATABASE_URL)('an instrument that is new to several people at once (real Postgres)', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    await Promise.all(Array.from({ length: 8 }, () => prisma.$queryRaw`SELECT 1 FROM pg_sleep(0.05)`));
  }, 60_000);
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    if (!prisma) return;
    await prisma.instrument.deleteMany({ where: { symbol: { startsWith: PREFIX } } });
    await prisma.$disconnect();
  });

  const feedSays = (securityId: string) =>
    vi.stubGlobal('fetch', async (url: string) => {
      const symbol = new URL(url).searchParams.get('symbol');
      const instrument = { symbol, displayName: `${symbol} (TEST DATA)`, tradingSymbol: symbol, exchange: 'NSE', exchangeSegment: 'NSE_EQ', securityId, instrumentType: 'EQUITY', isin: null, lotSize: 1, tickSize: 0.05, expiryDate: null };
      return new Response(JSON.stringify({ instrument }));
    });

  it('is the same row for all of them, every time', async () => {
    const service = new MarketPriceService(prisma);
    for (let round = 0; round < 60; round++) {
      const symbol = `${PREFIX}N${round}`;
      feedSays(`test-${symbol}`);
      const rows = await Promise.all(Array.from({ length: 12 }, () => service.resolveInstrument(symbol)));
      expect(new Set(rows.map((r) => r.id)).size).toBe(1);
    }
  }, 60_000);

  it('still refuses an exchange number that belongs to another symbol', async () => {
    const service = new MarketPriceService(prisma);
    feedSays(`test-${PREFIX}-taken`);
    await service.resolveInstrument(`${PREFIX}FIRST`);
    await expect(service.resolveInstrument(`${PREFIX}SECOND`)).rejects.toMatchObject({ code: 'P2002' });
  });
});
