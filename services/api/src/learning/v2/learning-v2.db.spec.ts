/**
 * Learning v2 against a real Postgres: access per track, server-side grading
 * that happens once, ownership of attempts, repeat attempts, adaptation and
 * analytics.
 *
 *     TEST_DATABASE_URL=postgresql://…:5435/… npx vitest run src/learning/v2/learning-v2.db.spec.ts
 *
 * Skips without TEST_DATABASE_URL; refuses port 5433 (the shared development
 * database). It creates its own throwaway @example.com users and deletes
 * their rows afterwards. Entitlement checks are stubbed here (they have their
 * own tests); everything else is the real service and the real database.
 */
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import type { LearningApiService } from '../learning.service';
import { LearningV2Service } from './learning-v2.service';
import { questionKey, type AnswerInput, type StoredQuestion } from './quiz-engine';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
const hasDatabase = DATABASE_URL.length > 0;
if (/:5433\//.test(DATABASE_URL)) {
  throw new Error('learning-v2.db.spec refuses to run against port 5433 (the shared development database).');
}

const MARK = `learnv2-${Date.now()}`;

function rightAnswer(q: StoredQuestion): AnswerInput {
  if (q.options) return { choice: q.options.find((o) => o.correct)!.letter };
  if (q.numeric) return { value: q.numeric.answer };
  return { order: q.correctOrder };
}

function wrongAnswer(q: StoredQuestion): AnswerInput {
  if (q.options) return { choice: q.options.find((o) => !o.correct)!.letter };
  if (q.numeric) return { value: q.numeric.answer + 1000 };
  return { order: [...q.correctOrder!].reverse() };
}

describe.skipIf(!hasDatabase)('Learning v2 (real Postgres)', () => {
  let prisma: PrismaClient;
  let svc: LearningV2Service;
  const users: string[] = [];
  const pro = new Set<string>();

  async function user(opts: { pro?: boolean } = {}): Promise<string> {
    const u = await prisma.user.create({ data: { email: `${MARK}-${users.length}@example.com`, passwordHash: 'not-a-real-hash' } as never });
    users.push(u.id);
    if (opts.pro) pro.add(u.id);
    return u.id;
  }

  const stored = async (attemptId: string) =>
    (await prisma.learningQuizAttempt.findUniqueOrThrow({ where: { id: attemptId } })).questions as unknown as StoredQuestion[];

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
    const access = {
      isAdmin: async () => false,
      hasPro: async (userId: string) => pro.has(userId),
    } as unknown as LearningApiService;
    svc = new LearningV2Service(prisma as unknown as PrismaService, access);
    svc.onModuleInit();
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.learningQuizAttempt.deleteMany({ where: { userId: { in: users } } });
    await prisma.learningLessonCompletion.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('opens the beginner track to everyone and locks the others without Learning Pro', async () => {
    const free = await user();
    const v = { userId: free };
    await expect(svc.startQuiz(v, 'candlestick-anatomy')).resolves.toMatchObject({ lessonId: 'candlestick-anatomy' });
    await expect(svc.startQuiz(v, 'order-blocks')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.lesson(v, 'market-structure')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.lesson(v, 'no-such-lesson')).rejects.toBeInstanceOf(NotFoundException);
    const paths = await svc.paths(v);
    expect(paths.tracks.find((t) => t.id === 'beginner')!.locked).toBe(false);
    expect(paths.tracks.find((t) => t.id === 'advanced')!.locked).toBe(true);

    const paid = await user({ pro: true });
    await expect(svc.startQuiz({ userId: paid }, 'order-blocks')).resolves.toMatchObject({ lessonId: 'order-blocks' });
  });

  it('serves lessons with synthetic illustrations only', async () => {
    const u = await user();
    const res = await svc.lesson({ userId: u }, 'support-resistance');
    const charts = res.lesson.sections.map((s) => s.chart).filter(Boolean);
    expect(charts.length).toBeGreaterThan(0);
    for (const c of charts) expect(c!.synthetic).toBe(true);
    expect(res.illustrationNote).toMatch(/not a market chart/);
  });

  it('grades on the server, once per question, and scores the attempt', async () => {
    const u = await user();
    const v = { userId: u };
    const start = await svc.startQuiz(v, 'risk-basics');
    expect(JSON.stringify(start.questions)).not.toMatch(/"correct"|"explanation"|"seed"|"mistakes"/);
    const qs = await stored(start.attemptId);

    const first = await svc.answer(v, start.attemptId, 0, rightAnswer(qs[0]));
    expect(first.correct).toBe(true);
    // A second try at the same question returns the original grading.
    const again = await svc.answer(v, start.attemptId, 0, wrongAnswer(qs[0]));
    expect(again).toMatchObject({ correct: true, alreadyAnswered: true });

    for (const q of qs.slice(1)) await svc.answer(v, start.attemptId, q.position, rightAnswer(q));
    const row = await prisma.learningQuizAttempt.findUniqueOrThrow({ where: { id: start.attemptId } });
    expect(row).toMatchObject({ answered: qs.length, correct: qs.length });

    const done = await svc.finish(v, start.attemptId);
    expect(done.scorePct).toBe(100);
    await expect(svc.answer(v, start.attemptId, 1, rightAnswer(qs[1]))).rejects.toBeInstanceOf(BadRequestException);

    const a = await svc.analytics(v);
    expect(a.attempts).toBe(1);
    expect(a.lessons.find((l) => l.lessonId === 'risk-basics')).toMatchObject({ passed: true, bestScorePct: 100 });
  });

  it('explains the specific mistake for a wrong answer', async () => {
    const u = await user();
    const v = { userId: u };
    const start = await svc.startQuiz(v, 'candlestick-anatomy');
    const qs = await stored(start.attemptId);
    const fb = await svc.answer(v, start.attemptId, 0, wrongAnswer(qs[0]));
    expect(fb.correct).toBe(false);
    expect(fb.correctAnswer.length).toBeGreaterThan(0);
    expect(fb.mistake && fb.mistake.length).toBeGreaterThan(0);
    expect(fb.explanation.length).toBeGreaterThan(0);
  });

  it('refuses answers that do not fit the question', async () => {
    const u = await user();
    const v = { userId: u };
    const start = await svc.startQuiz(v, 'candlestick-patterns');
    await expect(svc.answer(v, start.attemptId, 99, { choice: 'A' })).rejects.toBeInstanceOf(BadRequestException);
    const qs = await stored(start.attemptId);
    const bad: AnswerInput = qs[0].options ? { choice: 'F' } : qs[0].numeric ? { choice: 'A' } : { order: ['x'] };
    await expect(svc.answer(v, start.attemptId, 0, bad)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps attempts private to their owner', async () => {
    const owner = await user();
    const other = await user();
    const start = await svc.startQuiz({ userId: owner }, 'trend-basics');
    const qs = await stored(start.attemptId);
    await expect(svc.getAttempt({ userId: other }, start.attemptId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.answer({ userId: other }, start.attemptId, 0, rightAnswer(qs[0]))).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.finish({ userId: other }, start.attemptId)).rejects.toBeInstanceOf(NotFoundException);
    expect(await prisma.learningAnswer.count({ where: { attemptId: start.attemptId } })).toBe(0);
  });

  it('a new attempt closes the previous one and asks different questions', async () => {
    const u = await user();
    const v = { userId: u };
    const one = await svc.startQuiz(v, 'support-resistance');
    const two = await svc.startQuiz(v, 'support-resistance');
    expect((await prisma.learningQuizAttempt.findUniqueOrThrow({ where: { id: one.attemptId } })).status).toBe('abandoned');
    const a = (await stored(one.attemptId)).map(questionKey);
    const b = (await stored(two.attemptId)).map(questionKey);
    expect(b.filter((k) => a.includes(k))).toEqual([]);
  });

  it('raises difficulty after a strong attempt', async () => {
    const u = await user();
    const v = { userId: u };
    for (let i = 0; i < 2; i++) {
      const s = await svc.startQuiz(v, 'options-basics');
      for (const q of await stored(s.attemptId)) await svc.answer(v, s.attemptId, q.position, rightAnswer(q));
      await svc.finish(v, s.attemptId);
    }
    const next = await svc.startQuiz(v, 'options-basics');
    const diffs = (await stored(next.attemptId)).map((q) => q.difficulty);
    expect(Math.min(...diffs)).toBeGreaterThanOrEqual(2);
  });

  it('points weak concepts back to their lesson', async () => {
    const u = await user();
    const v = { userId: u };
    for (let i = 0; i < 2; i++) {
      const s = await svc.startQuiz(v, 'candlestick-patterns');
      for (const q of await stored(s.attemptId)) await svc.answer(v, s.attemptId, q.position, wrongAnswer(q));
      await svc.finish(v, s.attemptId);
    }
    const a = await svc.analytics(v);
    expect(a.weakConcepts.map((c) => c.concept)).toContain('candlestick-patterns');
    expect(a.recommendations[0]).toMatchObject({ lessonId: 'candlestick-patterns', kind: 'review' });
  });

  it('records a lesson as read, once', async () => {
    const u = await user();
    const v = { userId: u };
    await svc.completeLesson(v, 'candlestick-anatomy');
    await svc.completeLesson(v, 'candlestick-anatomy');
    expect(await prisma.learningLessonCompletion.count({ where: { userId: u } })).toBe(1);
    const a = await svc.analytics(v);
    expect(a.lessonsRead).toBe(1);
    // Today in India, once, and nobody else's day.
    expect(a.activeDays).toEqual([new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)]);
    expect((await svc.analytics({ userId: await user() })).activeDays).toEqual([]);
  });
});
