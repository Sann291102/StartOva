/**
 * Conversations against a real Postgres: several a day, whose they are, and the race of two
 * first messages.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/ai/conversation/conversations.db.spec.ts
 *
 * Skips without TEST_DATABASE_URL; refuses port 5433 (the shared development database).
 */
import { NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import { PersonaService } from '../persona/persona.service';
import { ConversationService } from './conversation.service';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) throw new Error('conversations.db.spec refuses to run against port 5433 (the shared development database).');

const DAY = new Date('2026-12-24T06:00:00Z'), LATER = new Date('2026-12-24T07:00:00Z'), NEXT = new Date('2026-12-28T05:00:00Z');

describe.skipIf(!DATABASE_URL)('conversations (real Postgres)', () => {
  let prisma: PrismaClient, talks: ConversationService, a = '', b = '';
  const ask = (userId: string, content: string, now = DAY, choice = {}) => talks.append(userId, { role: 'user', content }, now, choice);

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    talks = new ConversationService(prisma as unknown as PrismaService, new PersonaService(prisma as unknown as PrismaService));
  });
  beforeEach(async () => {
    const make = (n: string) => prisma.user.create({ data: { email: `talks-${n}-${Date.now()}-${Math.random()}@example.com`, passwordHash: 'not-a-real-hash' } as never });
    [a, b] = [(await make('a')).id, (await make('b')).id];
  });
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { startsWith: 'talks-' } } });
    await prisma.$disconnect();
  });

  it('goes on with the thread of the day, named after its first question', async () => {
    const first = await ask(a, '  Why did   NIFTY fall?  ', DAY, { symbol: 'NIFTY', timeframe: '15m' }), second = await ask(a, 'and now?', LATER);
    expect(second.conversationId).toBe(first.conversationId);
    expect(await talks.history(a)).toMatchObject([{ title: 'Why did NIFTY fall?', symbol: 'NIFTY', timeframe: '15m', _count: { messages: 2 } }]);
  });

  it('two first messages at the same moment make one thread', async () => {
    const made = await Promise.all(Array.from({ length: 6 }, (_, i) => ask(a, `question ${i}`)));
    expect(new Set(made.map((m) => m.conversationId)).size).toBe(1);
  });

  it('a new one starts empty, and an older one goes on with its own turns only', async () => {
    const first = await ask(a, 'about NIFTY'), other = await ask(a, 'about TCS', LATER, { fresh: true });
    expect(other.conversationId).not.toBe(first.conversationId);
    expect(await talks.recentTurns(a, 10, LATER, { fresh: true })).toEqual([]);
    expect((await talks.recentTurns(a, 10, LATER, { conversationId: first.conversationId })).map((m) => m.content)).toEqual(['about NIFTY']);
    // Days later the same one can be gone on with, and the day itself starts anew.
    await ask(a, 'NIFTY again', NEXT, { conversationId: first.conversationId });
    expect((await talks.recentTurns(a, 10, NEXT, { conversationId: first.conversationId })).map((m) => m.content)).toEqual(['about NIFTY', 'NIFTY again']);
    expect(await talks.recentTurns(a, 10, NEXT)).toEqual([]);
    expect((await talks.history(a)).map((t) => t.title)).toEqual(['about NIFTY', 'about TCS']);
  });

  it('finds words in names and messages, and treats a wildcard as a character', async () => {
    await ask(a, 'Explain the order block');
    await ask(a, 'Volume on RELIANCE is 100% higher', LATER, { fresh: true });
    expect((await talks.history(a, 30, 0, 'ORDER')).map((t) => t.title)).toEqual(['Explain the order block']);
    expect(await talks.history(a, 30, 0, '100%')).toHaveLength(1);
    expect(await talks.history(a, 30, 0, '%')).toHaveLength(1);
    expect(await talks.history(a, 30, 0, 'no such words')).toEqual([]);
  });

  it('a renamed one keeps its name; a deleted one is never read or gone on with again', async () => {
    const { conversationId: id } = await ask(a, 'first question');
    expect(await talks.rename(a, id, '  Expiry   day ')).toBe(true);
    await ask(a, 'second question', LATER);
    expect((await talks.history(a))[0]!.title).toBe('Expiry day');
    expect(await talks.remove(a, id, LATER)).toBe(true);
    expect(await talks.history(a)).toEqual([]);
    expect(await talks.messagesOf(a, id)).toBeNull();
    expect(await talks.recentTurns(a, 10, LATER)).toEqual([]);
    await expect(ask(a, 'still there?', LATER, { conversationId: id })).rejects.toBeInstanceOf(NotFoundException);
    expect((await ask(a, 'a new talk', LATER)).conversationId).not.toBe(id);
  });

  it('the thread of somebody else does not exist, for every way to reach it', async () => {
    const { conversationId: id } = await ask(a, 'my private question');
    expect(await talks.messagesOf(b, id)).toBeNull();
    expect(await talks.rename(b, id, 'mine now')).toBe(false);
    expect(await talks.remove(b, id)).toBe(false);
    expect(await talks.history(b, 30, 0, 'private')).toEqual([]);
    await expect(ask(b, 'hello', DAY, { conversationId: id })).rejects.toBeInstanceOf(NotFoundException);
    await expect(talks.recentTurns(b, 10, DAY, { conversationId: id })).rejects.toBeInstanceOf(NotFoundException);
    expect((await talks.messagesOf(a, id))!.map((m) => m.content)).toEqual(['my private question']);
  });
});
