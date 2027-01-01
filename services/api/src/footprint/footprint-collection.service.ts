import { BadRequestException, Injectable } from '@nestjs/common';
import { FIRST_FOOTPRINT_SETTINGS, FOOTPRINT_LIMITS, readFootprintSettings, sessionStart, shareKey, shareName, type FootprintSettings } from '@startova/market-data';
import { PrismaService } from '../prisma/prisma.service';
import { footprintRetentionDays } from './footprint-retention.service';
import { FootprintService } from './footprint.service';

const ID = 'main';
/** The size of the table is read from the disk of the database; once a minute is enough. */
const STORAGE_TTL_MS = 60_000;

export interface FootprintStorage {
  bytes: number;
  /** An estimate of the database, not a count. */
  minutes: number;
  today: number;
  oldest: string | null;
  keptDays: number;
}

/** What the recorder collects, as an operator sees and sets it. The bridge reads the row by itself. */
@Injectable()
export class FootprintCollectionService {
  private storage: { at: number; value: Promise<FootprintStorage> } | null = null;

  constructor(private readonly prisma: PrismaService, private readonly footprint: FootprintService) {}

  async overview(now = Date.now()) {
    const [{ health, why }, row] = await Promise.all([this.footprint.health(), this.prisma.footprintSetting.findUnique({ where: { id: ID } })]);
    if (!this.storage || now - this.storage.at >= STORAGE_TTL_MS) this.storage = { at: now, value: this.readStorage(now) };
    return {
      settings: this.now(row, health?.settings),
      limits: FOOTPRINT_LIMITS,
      changedAt: row?.updatedAt.toISOString() ?? null,
      health,
      why,
      storage: await this.storage.value.catch(() => { this.storage = null; return null; }),
    };
  }

  /** The switches and the breadth. A field that is absent stays as it is. */
  async change(next: Partial<Omit<FootprintSettings, 'shareList'>>) {
    return this.save((s) => ({ ...s, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) }));
  }

  async addShare(raw: string) {
    const name = shareName(raw);
    if (!name) throw new BadRequestException('Write the symbol of one share, such as RELIANCE or BSE:RELIANCE.');
    // While the bridge does not answer nobody can say it; the page then shows a name that is not there as such.
    if ((await this.footprint.knows(shareKey(name))) === false) throw new BadRequestException(`${name} is not on the list of shares of the exchange.`);
    if ((await this.footprint.health()).health?.stage?.includes(name)) throw new BadRequestException(`${name} is collected already, with the stocks of the Intelligence stage.`);
    return this.save((s) => {
      if (s.shareList.includes(name)) throw new BadRequestException(`${name} is on the list already.`);
      if (s.shareList.length >= FOOTPRINT_LIMITS.shareList) throw new BadRequestException(`The list may have ${FOOTPRINT_LIMITS.shareList} shares.`);
      return { ...s, shareList: [...s.shareList, name] };
    });
  }

  async removeShare(raw: string) {
    const name = shareName(raw);
    return this.save((s) => {
      if (!name || !s.shareList.includes(name)) throw new BadRequestException('It is not on the list.');
      return { ...s, shareList: s.shareList.filter((n) => n !== name) };
    });
  }

  /** The row, or before there is one what the bridge works with, or the built-in values. */
  private now(row: unknown, bridge: unknown): FootprintSettings {
    return readFootprintSettings(row ?? bridge, FIRST_FOOTPRINT_SETTINGS);
  }

  /** One change at a time: two operators who add a share each both find it on the list. */
  private async save(change: (s: FootprintSettings) => FootprintSettings) {
    const bridge = (await this.footprint.health()).health?.settings;
    const settings = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('footprint-setting'))`;
      const next = readFootprintSettings(change(this.now(await tx.footprintSetting.findUnique({ where: { id: ID } }), bridge)), FIRST_FOOTPRINT_SETTINGS);
      await tx.footprintSetting.upsert({ where: { id: ID }, create: { id: ID, ...next }, update: next });
      return next;
    });
    return { settings, active: await this.footprint.refresh() };
  }

  private async readStorage(now: number): Promise<FootprintStorage> {
    const [size, today, oldest] = await Promise.all([
      this.prisma.$queryRaw<Array<{ bytes: number; rows: number }>>`SELECT pg_total_relation_size('"FootprintMinute"')::float8 AS "bytes", GREATEST(reltuples, 0)::float8 AS "rows" FROM pg_class WHERE oid = '"FootprintMinute"'::regclass`,
      this.prisma.footprintMinute.count({ where: { minute: { gte: new Date(sessionStart(now)) } } }),
      this.prisma.footprintMinute.findFirst({ orderBy: { minute: 'asc' }, select: { minute: true } }),
    ]);
    return { bytes: size[0]?.bytes ?? 0, minutes: size[0]?.rows ?? 0, today, oldest: oldest?.minute.toISOString() ?? null, keptDays: footprintRetentionDays() };
  }
}
