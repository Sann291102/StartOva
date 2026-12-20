import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isoSecond } from './evidence-record.service';

/** Pins per user. A watch list, not a portfolio: small on purpose. */
export const MAX_PINS = 20;

export interface PinList {
  pins: { symbol: string; pinnedAt: string }[];
  max: number;
}

/**
 * Milestone 4: "Pin to my watch" from the evidence panel. Every read and
 * write is scoped to the caller's id from the verified JWT; there is no route
 * that takes a user id.
 */
@Injectable()
export class IntelligencePinsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<PinList> {
    const rows = await this.prisma.intelligencePin.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: MAX_PINS,
      select: { symbol: true, createdAt: true },
    });
    return { pins: rows.map((r) => ({ symbol: r.symbol, pinnedAt: isoSecond(r.createdAt) })), max: MAX_PINS };
  }

  /** Idempotent: pinning a pinned symbol changes nothing. */
  async pin(userId: string, symbol: string): Promise<PinList> {
    const existing = await this.prisma.intelligencePin.findUnique({ where: { userId_symbol: { userId, symbol } }, select: { id: true } });
    if (!existing) {
      const count = await this.prisma.intelligencePin.count({ where: { userId } });
      if (count >= MAX_PINS) throw new ConflictException(`At most ${MAX_PINS} pins. Unpin one first.`);
      try {
        await this.prisma.intelligencePin.create({ data: { userId, symbol } });
      } catch (err) {
        // A second tab pinned the same symbol at the same moment: already pinned.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      }
    }
    return this.list(userId);
  }

  /** Idempotent: unpinning a symbol that is not pinned changes nothing. */
  async unpin(userId: string, symbol: string): Promise<PinList> {
    await this.prisma.intelligencePin.deleteMany({ where: { userId, symbol } });
    return this.list(userId);
  }
}
