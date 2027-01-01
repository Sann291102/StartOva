import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const MOODS = new Set(['focused', 'anxious', 'confident', 'frustrated', 'calm', 'tired']);
const MAX_CONTENT = 4_000;
const MAX_TAGS = 8;

export interface JournalWrite {
  content: string;
  mood?: string | null;
  tags?: string[];
}

/** The customer's paper journal. Notes about their own simulated trading, never advice. */
@Injectable()
export class JournalService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string, limit = 50) {
    return this.prisma.journalEntry.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 200),
    });
  }

  async add(userId: string, input: JournalWrite) {
    return this.prisma.journalEntry.create({ data: { userId, ...clean(input) } });
  }

  async update(userId: string, id: string, input: JournalWrite) {
    const row = await this.prisma.journalEntry.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('Journal entry not found.');
    return this.prisma.journalEntry.update({ where: { id }, data: clean(input) });
  }

  async remove(userId: string, id: string) {
    const row = await this.prisma.journalEntry.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('Journal entry not found.');
    await this.prisma.journalEntry.delete({ where: { id } });
    return { ok: true };
  }
}

function clean(input: JournalWrite): { content: string; mood: string | null; tags: string[] } {
  const content = input.content.trim();
  if (!content) throw new BadRequestException('Write something before saving.');
  if (content.length > MAX_CONTENT) throw new BadRequestException(`A note can be at most ${MAX_CONTENT} characters.`);
  const mood = input.mood?.trim() ? input.mood.trim().toLowerCase() : null;
  if (mood && !MOODS.has(mood)) throw new BadRequestException('That mood is not one this journal uses.');
  const tags = (input.tags ?? []).map((t) => t.trim()).filter(Boolean).slice(0, MAX_TAGS);
  if (tags.some((t) => t.length > 32)) throw new BadRequestException('A tag can be at most 32 characters.');
  return { content, mood, tags };
}
