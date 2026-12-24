import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** The same for every plan. */
export const MAX_LISTS = 10;
export const MAX_ITEMS = 100;
export const FIRST_LIST = 'My watchlist';
/** Also the characters a feed symbol may have. */
export const SYMBOL_RE = /^[A-Z0-9&\-./ ]{1,40}$/;

export interface NewItem {
  symbol: string;
  name?: string;
  contract?: string;
}

/** What the old research settings hold, read defensively: a browser wrote them. */
export function oldWatchlist(value: unknown): NewItem[] {
  const list = (value as { watchlist?: unknown } | null)?.watchlist;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const items: NewItem[] = [];
  for (const raw of list) {
    const { symbol, name } = (raw ?? {}) as { symbol?: unknown; name?: unknown };
    const s = typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';
    if (!SYMBOL_RE.test(s) || seen.has(s)) continue;
    seen.add(s);
    items.push({ symbol: s, name: typeof name === 'string' ? name.slice(0, 80) : undefined });
  }
  return items.slice(0, MAX_ITEMS);
}

/**
 * Watchlists of one person. Every read and write starts from the id of the
 * verified token; a list of somebody else is "not found". Writes of one person
 * wait for each other, so a limit holds when two tabs write together.
 */
@Injectable()
export class WatchlistsService {
  constructor(private readonly prisma: PrismaService) {}

  async all(userId: string) {
    const lists = await this.read(this.prisma, userId);
    if (lists.length > 0) return this.answer(lists);
    return this.change(userId, async (db) => {
      if ((await db.watchlist.count({ where: { userId } })) > 0) return;
      const old = await db.userPreference.findUnique({ where: { userId_key: { userId, key: 'research' } }, select: { value: true } });
      const list = await db.watchlist.create({ data: { userId, name: FIRST_LIST } });
      await this.put(db, list.id, oldWatchlist(old?.value));
    });
  }

  create(userId: string, name: string) {
    return this.change(userId, async (db) => {
      if ((await db.watchlist.count({ where: { userId } })) >= MAX_LISTS) throw new ConflictException(`You can have ${MAX_LISTS} lists. Delete one first.`);
      await this.nameIsFree(db, userId, name);
      await db.watchlist.create({ data: { userId, name } });
    });
  }

  rename(userId: string, id: string, name: string) {
    return this.change(userId, async (db) => {
      await this.mine(db, userId, id);
      await this.nameIsFree(db, userId, name, id);
      await db.watchlist.update({ where: { id }, data: { name } });
    });
  }

  remove(userId: string, id: string) {
    return this.change(userId, async (db) => {
      await this.mine(db, userId, id);
      if ((await db.watchlist.count({ where: { userId } })) === 1) throw new ConflictException('This is your only list. Make another one first.');
      await db.watchlist.delete({ where: { id } });
    });
  }

  /** Adding what is already there changes nothing. */
  addItems(userId: string, id: string, items: NewItem[]) {
    return this.change(userId, async (db) => {
      await this.mine(db, userId, id);
      await this.put(db, id, items);
    });
  }

  removeItems(userId: string, id: string, itemIds: string[]) {
    return this.change(userId, async (db) => {
      await this.mine(db, userId, id);
      await db.watchlistItem.deleteMany({ where: { watchlistId: id, id: { in: itemIds } } });
    });
  }

  moveItems(userId: string, id: string, itemIds: string[], to: string) {
    return this.change(userId, async (db) => {
      await this.mine(db, userId, id);
      await this.mine(db, userId, to);
      if (id === to) return;
      const items = await db.watchlistItem.findMany({ where: { watchlistId: id, id: { in: itemIds } } });
      await this.put(db, to, items);
      await db.watchlistItem.deleteMany({ where: { id: { in: items.map((i) => i.id) } } });
    });
  }

  private async put(db: Prisma.TransactionClient, watchlistId: string, items: NewItem[]) {
    if (items.length === 0) return;
    await db.watchlistItem.createMany({
      data: items.map((i) => ({ watchlistId, symbol: i.symbol, contract: i.contract ?? '', name: i.name?.trim() || i.symbol })),
      skipDuplicates: true,
    });
    // Counted after writing, so what was already there costs nothing. Too many: the whole change is undone.
    if ((await db.watchlistItem.count({ where: { watchlistId } })) > MAX_ITEMS) throw new ConflictException(`A list holds ${MAX_ITEMS} names. Remove some first.`);
  }

  private async mine(db: Prisma.TransactionClient, userId: string, id: string) {
    if (!(await db.watchlist.findFirst({ where: { id, userId }, select: { id: true } }))) throw new NotFoundException('This list does not exist.');
  }

  private async nameIsFree(db: Prisma.TransactionClient, userId: string, name: string, except?: string) {
    const mine = await db.watchlist.findMany({ where: { userId }, take: MAX_LISTS, select: { id: true, name: true } });
    if (mine.some((l) => l.id !== except && l.name.toLowerCase() === name.toLowerCase())) throw new ConflictException('You already have a list with this name.');
  }

  private read(db: Prisma.TransactionClient, userId: string) {
    return db.watchlist.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      take: MAX_LISTS,
      select: {
        id: true,
        name: true,
        items: { orderBy: [{ createdAt: 'desc' }, { symbol: 'asc' }], take: MAX_ITEMS, select: { id: true, symbol: true, contract: true, name: true } },
      },
    });
  }

  private answer(lists: Awaited<ReturnType<WatchlistsService['read']>>) {
    return { lists, limits: { lists: MAX_LISTS, items: MAX_ITEMS } };
  }

  private async change(userId: string, work: (db: Prisma.TransactionClient) => Promise<void>) {
    return this.answer(
      await this.prisma.$transaction(async (db) => {
        // NO KEY: rows that point at the person can still be written meanwhile.
        const rows = await db.$queryRaw<unknown[]>`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
        if (rows.length === 0) throw new NotFoundException('This account does not exist.');
        await work(db);
        return this.read(db, userId);
      }),
    );
  }
}
