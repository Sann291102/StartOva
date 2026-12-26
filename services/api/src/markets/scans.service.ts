import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MarketIntelService } from '../workstation/market-intel.service';
import { SectorMapService } from '../workstation/sector-map.service';
import { DailyHistoryService } from '../daily-history/daily-history.service';
import { asRowNames, runScan, scanRows, type ScanConditions } from './scan';

export const MAX_SAVED_SCANS = 20;

@Injectable()
export class ScansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly market: MarketIntelService,
    private readonly sectors: SectorMapService,
    private readonly history: DailyHistoryService,
  ) {}

  /** Reads the same quotes the browser gets, in the same display mode: the bridge delays them, not this. */
  async run(userId: string, conditions: ScanConditions) {
    let list: string[] | undefined;
    if (conditions.listId) {
      const own = await this.prisma.watchlist.findFirst({ where: { id: conditions.listId, userId }, select: { items: { select: { symbol: true } } } });
      if (!own) throw new NotFoundException('This list does not exist.');
      list = own.items.map((i) => i.symbol);
    }
    const [feed, sectorOf, daily] = await Promise.all([
      this.market.feed().catch(() => {
        throw new ServiceUnavailableException('Live prices are not available right now, so nothing can be searched.');
      }),
      this.sectors.sectorOf(),
      this.history.figures(),
    ]);
    const all = scanRows(feed.stocks, sectorOf, daily);
    return { of: all.length, rows: runScan(all, conditions, list && asRowNames(feed.stocks, list)) };
  }

  async saved(userId: string) {
    const scans = await this.prisma.savedScan.findMany({ where: { userId }, orderBy: { name: 'asc' }, take: MAX_SAVED_SCANS, select: { id: true, name: true, conditions: true } });
    return { scans, max: MAX_SAVED_SCANS };
  }

  /** Saving under a name that exists replaces that scan. */
  async save(userId: string, name: string, conditions: ScanConditions) {
    await this.prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
      const value = { ...conditions } as Prisma.InputJsonObject;
      await db.savedScan.upsert({ where: { userId_name: { userId, name } }, create: { userId, name, conditions: value }, update: { conditions: value } });
      if ((await db.savedScan.count({ where: { userId } })) > MAX_SAVED_SCANS) throw new ConflictException(`You can keep ${MAX_SAVED_SCANS} scans. Delete one first.`);
    });
    return this.saved(userId);
  }

  async remove(userId: string, id: string) {
    const { count } = await this.prisma.savedScan.deleteMany({ where: { id, userId } });
    if (count === 0) throw new NotFoundException('This scan does not exist.');
    return this.saved(userId);
  }
}
