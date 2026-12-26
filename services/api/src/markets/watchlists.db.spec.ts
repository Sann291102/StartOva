import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import type { MarketIntelService } from '../workstation/market-intel.service';
import type { SectorMapService } from '../workstation/sector-map.service';
import { MAX_SAVED_SCANS, ScansService } from './scans.service';
import { FIRST_LIST, MAX_ITEMS, MAX_LISTS, WatchlistsService } from './watchlists.service';

/** Watchlists and saved scans against a REAL Postgres. The prices of the scan are TEST DATA. */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('watchlists.db.spec refuses port 5433 (the shared dev database).');

describe.skipIf(!DATABASE_URL)('watchlists and saved scans (real Postgres)', () => {
  let prisma: PrismaService;
  let lists: WatchlistsService;
  let scans: ScansService;
  let me: string;
  let other: string;
  const person = async () => (await prisma.user.create({ data: { email: `lists-${randomUUID()}@example.com` } })).id;

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    lists = new WatchlistsService(prisma);
    const feed = { feed: async () => ({ stocks: [{ symbol: 'TESTONE', ltp: 100 }, { symbol: 'TESTTWO', ltp: 200 }] }) } as unknown as MarketIntelService;
    scans = new ScansService(prisma, feed, { sectorOf: async () => new Map([['TESTONE', 'Test sector']]) } as unknown as SectorMapService, { figures: async () => new Map() } as never);
  }, 60_000);
  beforeEach(async () => {
    me = await person();
    other = await person();
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.userPreference.deleteMany({ where: { user: { email: { startsWith: 'lists-', endsWith: '@example.com' } } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: 'lists-', endsWith: '@example.com' } } });
    await prisma.$disconnect();
  });

  it('copies the old list once and leaves the old record alone', async () => {
    const value = { watchlist: [{ symbol: 'reliance', name: 'Reliance', exchange: 'NSE' }, { symbol: 'TCS' }, { symbol: 'TCS' }, { symbol: '<b>' }, null], saved: [], history: [] };
    await prisma.userPreference.create({ data: { userId: me, key: 'research', value } });
    const answers = await Promise.all(Array.from({ length: 6 }, () => lists.all(me)));
    expect(answers[0].lists).toHaveLength(1);
    expect(answers[0].lists[0]).toMatchObject({ name: FIRST_LIST });
    expect(answers[0].lists[0].items.map((i) => i.symbol).sort()).toEqual(['RELIANCE', 'TCS']);
    expect(new Set(answers.map((a) => a.lists[0].id)).size).toBe(1);

    await lists.removeItems(me, answers[0].lists[0].id, answers[0].lists[0].items.map((i) => i.id));
    expect((await lists.all(me)).lists[0].items).toEqual([]);
    expect((await prisma.userPreference.findFirstOrThrow({ where: { userId: me } })).value).toEqual(value);
  });

  it('makes, names and deletes lists, and keeps the last one', async () => {
    const first = (await lists.all(me)).lists[0];
    const metals = (await lists.create(me, 'Metals')).lists[1];
    await expect(lists.create(me, 'metals')).rejects.toMatchObject({ status: 409 });
    await expect(lists.rename(me, metals.id, 'MY WATCHLIST')).rejects.toMatchObject({ status: 409 });
    expect((await lists.rename(me, metals.id, 'METALS')).lists[1].name).toBe('METALS');
    expect((await lists.remove(me, first.id)).lists).toHaveLength(1);
    await expect(lists.remove(me, metals.id)).rejects.toMatchObject({ status: 409 });
  });

  it('takes a name as it is written, not as a pattern', async () => {
    await lists.all(me);
    await lists.create(me, '5% movers');
    for (const name of ['5%', '5_', 'back\\']) expect((await lists.create(me, name)).lists.map((l) => l.name)).toContain(name);
  });

  it('adds twice without a double, tells a contract from its stock, and moves', async () => {
    const a = (await lists.all(me)).lists[0].id;
    const b = (await lists.create(me, 'Second')).lists[1].id;
    await lists.addItems(me, a, [{ symbol: 'NIFTY' }, { symbol: 'NIFTY', contract: '24000 CE 30 Dec 2026' }]);
    const items = (await lists.addItems(me, a, [{ symbol: 'NIFTY' }])).lists[0].items;
    expect(items).toHaveLength(2);
    await lists.addItems(me, b, [{ symbol: 'NIFTY' }]);
    const moved = await lists.moveItems(me, a, items.map((i) => i.id), b);
    expect(moved.lists.map((l) => l.items.length)).toEqual([0, 2]);
  });

  it('holds the limits when requests arrive together', async () => {
    await lists.all(me);
    const made = await Promise.allSettled(Array.from({ length: MAX_LISTS + 3 }, (_, i) => lists.create(me, `List ${i}`)));
    expect(made.filter((r) => r.status === 'fulfilled')).toHaveLength(MAX_LISTS - 1);
    const id = (await lists.all(me)).lists[0].id;
    await lists.addItems(me, id, Array.from({ length: MAX_ITEMS }, (_, i) => ({ symbol: `S${i}` })));
    await expect(lists.addItems(me, id, [{ symbol: 'ONEMORE' }])).rejects.toMatchObject({ status: 409 });
    expect((await lists.addItems(me, id, [{ symbol: 'S1' }])).lists[0].items).toHaveLength(MAX_ITEMS);
  });

  it('never shows or changes what belongs to somebody else', async () => {
    const theirs = (await lists.all(other)).lists[0].id;
    const item = (await lists.addItems(other, theirs, [{ symbol: 'TCS' }])).lists[0].items[0].id;
    const mine = (await lists.all(me)).lists[0].id;
    for (const attempt of [
      () => lists.rename(me, theirs, 'Taken'),
      () => lists.remove(me, theirs),
      () => lists.addItems(me, theirs, [{ symbol: 'X' }]),
      () => lists.removeItems(me, theirs, [item]),
      () => lists.moveItems(me, theirs, [item], mine),
      () => lists.moveItems(me, mine, [item], theirs),
      () => scans.run(me, { listId: theirs }),
    ]) await expect(attempt()).rejects.toMatchObject({ status: 404 });
    await lists.removeItems(me, mine, [item]);
    expect((await lists.all(other)).lists[0].items).toHaveLength(1);

    const scan = (await scans.save(other, 'Theirs', { priceMin: 1 })).scans[0].id;
    await expect(scans.remove(me, scan)).rejects.toMatchObject({ status: 404 });
    expect((await scans.saved(me)).scans).toEqual([]);
  });

  it('runs a scan over a list, and keeps scans up to the limit', async () => {
    const id = (await lists.all(me)).lists[0].id;
    await lists.addItems(me, id, [{ symbol: 'TESTTWO' }]);
    expect(await scans.run(me, { listId: id })).toMatchObject({ of: 2, rows: [{ symbol: 'TESTTWO', sector: null }] });

    await scans.save(me, 'One', { priceMin: 5 });
    expect((await scans.save(me, 'One', { priceMin: 6 })).scans).toEqual([{ id: expect.any(String), name: 'One', conditions: { priceMin: 6 } }]);
    const many = await Promise.allSettled(Array.from({ length: MAX_SAVED_SCANS + 2 }, (_, i) => scans.save(me, `Scan ${i}`, {})));
    expect(many.filter((r) => r.status === 'fulfilled')).toHaveLength(MAX_SAVED_SCANS - 1);
  });
});
