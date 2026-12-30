import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type AiConversation, type AiInputMode, type AiMessage } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PersonaService } from '../persona/persona.service';
import { nextRollAt, tradingDayDate, tradingDayFor } from './trading-day';

export interface AppendMessageInput {
  role: 'user' | 'assistant';
  content: string;
  inputMode?: AiInputMode;
  intent?: string | null;
  actions?: unknown;
  complianceVerdict?: unknown;
  provenance?: unknown;
}

/** Which thread a turn goes to, and the chart it is about. */
export interface ThreadChoice {
  /** Go on with this one. It has to belong to the person, or it is not found. */
  conversationId?: string;
  /** Start another one, whatever is open. */
  fresh?: boolean;
  symbol?: string;
  timeframe?: string;
}

/** The name of a thread is its first question, up to this many characters. */
export const TITLE_MAX = 80;
const SEARCH_MAX = 80;
const titleOf = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);

/**
 * Persistent conversations with the trading-day lifecycle
 * (`AI-CONVERSATION-LIFECYCLE.md`).
 *
 * ## The roll is lazy
 *
 * There is no scheduled job. The day's thread is archived the first time the
 * user touches the assistant after 02:30 IST, which is both simpler and more
 * robust than a cron: nothing to miss if the process was down at 02:30, no
 * clock-skew window, no work done for users who aren't there. §9 of the doc
 * left this open; lazy is the choice, and the reason is here rather than in a
 * commit message.
 *
 * ## Several threads a day
 *
 * The day still has one thread that goes on by itself: the newest of the day. The person
 * can start another one, and go on with an older one by its id. An older thread keeps its
 * own turns, so nothing of one talk reaches the next.
 *
 * ## Concurrency
 *
 * Two first messages at the same moment must not make two threads. Threads are looked for
 * and made inside one transaction that holds a lock of that person, so the second request
 * waits and then finds the thread of the first.
 *
 * ## Deleting
 *
 * "Delete" takes a thread off every list and out of every prompt at once. The row stays
 * until the account goes (`STARTOVA-OS.md` §2.7: archive, never delete).
 */
@Injectable()
export class ConversationService {
  private readonly log = new Logger(ConversationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly persona: PersonaService,
  ) {}

  /**
   * The thread a turn belongs to: the one that is named, a new one when asked for, otherwise
   * the newest of this trading day, made when there is none.
   */
  async active(userId: string, now: Date = new Date(), choice: ThreadChoice = {}): Promise<AiConversation> {
    if (choice.conversationId) {
      const named = await this.prisma.aiConversation.findFirst({ where: { id: choice.conversationId, userId, deletedAt: null } });
      if (!named) throw new NotFoundException('This conversation does not exist.');
      return named;
    }
    const day = tradingDayDate(now);
    if (!choice.fresh) {
      const open = await this.newestOf(this.prisma, userId, day);
      if (open) return open;
    }
    await this.archiveStale(userId, day, now);
    const personaName = await this.persona.nameFor(userId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ai-conversation:${userId}`}, 0))`;
      const made = choice.fresh ? null : await this.newestOf(tx, userId, day);
      return made ?? tx.aiConversation.create({ data: { userId, tradingDay: day, personaName, status: 'active' } });
    });
  }

  private newestOf(db: Pick<Prisma.TransactionClient, 'aiConversation'>, userId: string, day: Date): Promise<AiConversation | null> {
    return db.aiConversation.findFirst({ where: { userId, tradingDay: day, deletedAt: null }, orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'first' } }, { startedAt: 'desc' }] });
  }

  /**
   * Archive any active thread from an earlier trading day.
   *
   * Archive, never delete (`STARTOVA-OS.md` §2.7): the row stays readable and
   * searchable, it just stops accepting writes.
   */
  private async archiveStale(userId: string, today: Date, now: Date): Promise<void> {
    const { count } = await this.prisma.aiConversation.updateMany({
      where: { userId, status: 'active', tradingDay: { lt: today } },
      data: { status: 'archived', archivedAt: now },
    });
    if (count > 0) {
      this.log.log(`rolled ${count} conversation(s) for user ${userId} into ${tradingDayFor(now)}`);
    }
  }

  /** Append a turn to the active thread and stamp `lastMessageAt`. */
  async append(
    userId: string,
    input: AppendMessageInput,
    now: Date = new Date(),
    choice: ThreadChoice = {},
  ): Promise<AiMessage> {
    const conversation = await this.active(userId, now, choice);
    const [message] = await this.prisma.$transaction([
      this.prisma.aiMessage.create({
        data: {
          conversationId: conversation.id,
          role: input.role,
          content: input.content,
          inputMode: input.inputMode ?? 'text',
          intent: input.intent ?? null,
          actions: (input.actions ?? undefined) as Prisma.InputJsonValue | undefined,
          complianceVerdict: (input.complianceVerdict ?? undefined) as Prisma.InputJsonValue | undefined,
          provenance: (input.provenance ?? undefined) as Prisma.InputJsonValue | undefined,
        },
      }),
      this.prisma.aiConversation.update({
        where: { id: conversation.id },
        data: {
          lastMessageAt: now,
          ...(conversation.title === null && input.role === 'user' ? { title: titleOf(input.content) } : {}),
          ...(choice.symbol ? { symbol: choice.symbol, timeframe: choice.timeframe ?? null } : {}),
        },
      }),
    ]);
    return message;
  }

  /**
   * The active thread with its most recent messages, for restore.
   *
   * Returns `null` when the user has not spoken today — the thread is created
   * lazily on first message, so a user who hasn't should generate no row
   * (`AI-CONVERSATION-LIFECYCLE.md` §2).
   */
  async restore(
    userId: string,
    limit = 50,
    now: Date = new Date(),
  ): Promise<{ conversation: AiConversation; messages: AiMessage[]; rollsAt: Date } | null> {
    const day = tradingDayDate(now);
    const conversation = await this.newestOf(this.prisma, userId, day);
    if (!conversation) {
      await this.archiveStale(userId, day, now);
      return null;
    }

    const messages = await this.prisma.aiMessage.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    return { conversation, messages: messages.reverse(), rollsAt: nextRollAt(now) };
  }

  /** Recent context for the model: the last turns of the thread that goes on, and of no other. */
  async recentTurns(userId: string, limit = 12, now: Date = new Date(), choice: ThreadChoice = {}): Promise<AiMessage[]> {
    if (choice.fresh) return [];
    if (!choice.conversationId) return (await this.restore(userId, limit, now))?.messages ?? [];
    const { id } = await this.active(userId, now, choice);
    return (await this.prisma.aiMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'desc' }, take: limit })).reverse();
  }

  /** The person's threads, the newest talk first. With `search`, those with these words in the name or in a message. */
  async history(userId: string, take = 30, skip = 0, search?: string) {
    const words = search?.trim().slice(0, SEARCH_MAX), has = words ? { contains: words.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const } : null;
    return this.prisma.aiConversation.findMany({
      where: { userId, deletedAt: null, messages: { some: {} }, ...(has ? { OR: [{ title: has }, { symbol: has }, { messages: { some: { content: has } } }] } : {}) },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { startedAt: 'desc' }],
      take,
      skip,
      select: { id: true, title: true, symbol: true, timeframe: true, status: true, tradingDay: true, personaName: true, startedAt: true, lastMessageAt: true, archivedAt: true, _count: { select: { messages: true } } },
    });
  }

  /** Another name for a thread of theirs. False when there is none. */
  async rename(userId: string, id: string, title: string): Promise<boolean> {
    return (await this.prisma.aiConversation.updateMany({ where: { id, userId, deletedAt: null }, data: { title: titleOf(title) } })).count > 0;
  }

  /** Off every list and out of every prompt, at once. False when there is none. */
  async remove(userId: string, id: string, now: Date = new Date()): Promise<boolean> {
    return (await this.prisma.aiConversation.updateMany({ where: { id, userId, deletedAt: null }, data: { deletedAt: now, status: 'archived', archivedAt: now } })).count > 0;
  }

  /**
   * Messages of one thread the caller owns.
   *
   * `userId` is part of the WHERE, not checked afterwards — an
   * ownership check that happens after the read is a check that can be
   * forgotten, and this is the query that would leak another user's
   * conversation.
   */
  async messagesOf(userId: string, conversationId: string, take = 200, skip = 0) {
    const conversation = await this.prisma.aiConversation.findFirst({
      where: { id: conversationId, userId, deletedAt: null },
      select: { id: true },
    });
    if (!conversation) return null;

    return this.prisma.aiMessage.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'asc' },
      take,
      skip,
    });
  }
}
