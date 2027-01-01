import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FIRST_FOOTPRINT_SETTINGS } from '@startova/market-data';
import { PrismaService } from '../prisma/prisma.service';
import { FootprintCollectionService } from './footprint-collection.service';
import type { FootprintService } from './footprint.service';

/**
 * What an operator sets for the footprint recorder, against a REAL Postgres: the row the
 * bridge reads, two changes at the same time, and what is kept of a person's request.
 *
 *     TEST_DATABASE_URL=postgresql://…:5436/… npx vitest run src/footprint/footprint-collection.db.spec.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('footprint-collection.db.spec refuses port 5433 (the shared dev database).');

describe.skipIf(!DATABASE_URL)('what is collected, set by an operator (real Postgres)', () => {
  let prisma: PrismaService;
  let known: boolean | null = true;
  /** The bridge, only as far as these rules need it: what it works with, and whether it knows a share. */
  const bridge = (settings: object | null) => ({ health: async () => ({ health: settings && { settings }, why: settings ? null : 'unreachable' }), refresh: async () => settings !== null, knows: async () => known }) as unknown as FootprintService;
  const make = (settings: object | null = null) => new FootprintCollectionService(prisma, bridge(settings));

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    prisma = new PrismaService();
    await prisma.$connect();
  });
  beforeEach(async () => { known = true; await prisma.footprintSetting.deleteMany(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.footprintSetting.deleteMany();
    await prisma.$disconnect();
  });

  it('before the first change it shows what the bridge works with, or the built-in values', async () => {
    expect((await make().overview()).settings).toEqual(FIRST_FOOTPRINT_SETTINGS);
    expect((await make({ ...FIRST_FOOTPRINT_SETTINGS, shareList: ['ITC'] }).overview()).settings.shareList).toEqual(['ITC']);
    expect(await prisma.footprintSetting.count()).toBe(0);
  });

  it('a change keeps everything it does not name, also what the bridge had before there was a row', async () => {
    const s = make({ ...FIRST_FOOTPRINT_SETTINGS, shareList: ['ITC'], indexStrikes: 7 });
    expect(await s.change({ options: false })).toMatchObject({ active: true, settings: { futures: true, options: false, shareList: ['ITC'], indexStrikes: 7 } });
    await s.change({ indexExpiries: 5, options: undefined });
    expect(await prisma.footprintSetting.findUnique({ where: { id: 'main' } })).toMatchObject({ options: false, indexExpiries: 5, shareList: ['ITC'] });
  });

  it('adds and removes one share, and refuses what is no share, is there already, or is not on the exchange', async () => {
    const s = make({ ...FIRST_FOOTPRINT_SETTINGS, shareList: ['ITC'] });
    expect((await s.addShare('nse:tcs')).settings.shareList).toEqual(['ITC', 'TCS']);
    await expect(s.addShare('TCS')).rejects.toThrow(/already/);
    await expect(s.addShare('*')).rejects.toThrow(/symbol of one share/);
    known = false;
    await expect(s.addShare('NOTHERE')).rejects.toThrow(/not on the list of shares/);
    expect((await s.removeShare('ITC')).settings.shareList).toEqual(['TCS']);
    await expect(s.removeShare('ITC')).rejects.toThrow(/not on the list/);
  });

  it('refuses a stock of the stage, which is collected anyway, and never saves those stocks as the list', async () => {
    const s = new FootprintCollectionService(prisma, { health: async () => ({ health: { settings: { ...FIRST_FOOTPRINT_SETTINGS, shareList: ['ITC'] }, stage: ['IREDA', 'TCS'] }, why: null }), refresh: async () => true, knows: async () => true } as unknown as FootprintService);
    await expect(s.addShare('IREDA')).rejects.toThrow(/collected already/);
    expect((await s.addShare('BSE:IREDA')).settings.shareList).toEqual(['ITC', 'BSE:IREDA']);
  });

  it('two operators at the same moment lose nothing of each other', async () => {
    const s = make({ ...FIRST_FOOTPRINT_SETTINGS, shareList: [] });
    await Promise.all(['TCS', 'INFY', 'ITC', 'SBIN'].map((n) => s.addShare(n)));
    expect([...(await prisma.footprintSetting.findUniqueOrThrow({ where: { id: 'main' } })).shareList].sort()).toEqual(['INFY', 'ITC', 'SBIN', 'TCS']);
  });

  it('is saved also when the bridge does not answer, and says that it is not at work yet', async () => {
    expect(await make(null).change({ shares: false })).toMatchObject({ active: false, settings: { shares: false } });
  });

  it('knows how much the recording takes', async () => {
    const { storage } = await make().overview();
    expect(storage).toMatchObject({ keptDays: 30 });
    expect(storage!.bytes).toBeGreaterThan(0);
  });
});
