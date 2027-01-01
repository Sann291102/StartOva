import { learningUpgradeHref } from '../../billing/plans-on-sale';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { candleIngestionSymbols } from '../../market-data/candle-ingestion.service';
import { PrismaService } from '../../prisma/prisma.service';
import { LearningApiService } from '../learning.service';
import { curriculumProblems, LESSONS, lessonById, TRACKS } from '../curriculum';
import { ILLUSTRATION_NOTE, illustration } from '../curriculum/charts';
import { freshSeed, seededRng } from '../curriculum/rng';
import type { Lesson } from '../curriculum/types';
import {
  answerProblem,
  buildAttempt,
  conceptStats,
  grade,
  lessonStats,
  publicQuestion,
  questionKey,
  recommend,
  STRONG,
  WEAK,
  type AnswerInput,
  type AnswerRecord,
  type Feedback,
  type FinishedAttempt,
  type StoredQuestion,
} from './quiz-engine';
import { examplesForLesson, HISTORICAL_NOTE, REAL_SOURCES, UNAVAILABLE_MESSAGE, type HistoricalSeries, type Timeframe } from './historical-examples';

/** How far back analytics read. Bounded so one learner's history never becomes an unbounded scan. */
const HISTORY_LIMIT = 2000;
const FINISHED_LIMIT = 500;
/** Candles read per (instrument, timeframe) for historical examples: bounded and indexed. */
const SERIES_LIMIT = 250;
/**
 * Stored candles for historical examples are re-read at most this often.
 * Per-process cache of public, non-user market history: safe to lose, and a
 * second replica simply reads its own copy (scaling rule 1).
 */
const SERIES_TTL_MS = 15 * 60_000;

/** The last days (IST) on which something was done, each once, newest first. */
export function activeDays(times: readonly Date[]): string[] {
  const days = new Set(times.map((t) => new Date(t.getTime() + 330 * 60_000).toISOString().slice(0, 10)));
  return [...days].sort().reverse().slice(0, 60);
}

export interface Viewer {
  userId: string;
  email?: string | null;
}

export interface Access {
  isAdmin: boolean;
  hasPro: boolean;
}

/**
 * Learning v2: lessons with stated objectives, adaptive quizzes graded on the
 * server, and analytics from real answers. The beginner track is open to every
 * signed-in user; intermediate and advanced need Learning Pro (or the existing
 * capability that unlocks Learning today) or learning-admin rights, exactly as
 * the premium Learning courses do.
 */
@Injectable()
export class LearningV2Service implements OnModuleInit {
  private readonly logger = new Logger('LearningV2');
  private seriesCache: { at: number; promise: Promise<HistoricalSeries[]> } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LearningApiService,
  ) {}

  onModuleInit(): void {
    const problems = curriculumProblems();
    if (problems.length) throw new Error(`Learning v2 curriculum is broken: ${problems.join('; ')}`);
  }

  // -------------------------------------------------------------------- access

  async accessFor(v: Viewer): Promise<Access> {
    const [isAdmin, hasPro] = await Promise.all([this.access.isAdmin(v.userId, v.email), this.access.hasPro(v.userId)]);
    return { isAdmin, hasPro };
  }

  private allowed(lesson: Lesson, a: Access): boolean {
    return lesson.track === 'beginner' || a.isAdmin || a.hasPro;
  }

  lockedPayload(lesson: Lesson) {
    return {
      locked: true,
      lesson: { id: lesson.id, title: lesson.title, track: lesson.track },
      title: 'Requires Learning Pro',
      message: 'The beginner track is open to everyone. Intermediate and advanced lessons, their quizzes and their analytics come with Learning Pro.',
      upgradeHref: learningUpgradeHref(),
    };
  }

  private async lessonFor(v: Viewer, lessonId: string): Promise<{ lesson: Lesson; access: Access }> {
    const lesson = lessonById(lessonId);
    if (!lesson) throw new NotFoundException('Unknown lesson');
    const access = await this.accessFor(v);
    if (!this.allowed(lesson, access)) throw new ForbiddenException(this.lockedPayload(lesson));
    return { lesson, access };
  }

  // ------------------------------------------------------------------- reading

  private async history(userId: string): Promise<{ answers: AnswerRecord[]; finished: FinishedAttempt[]; read: Set<string>; activeDays: string[] }> {
    const [answers, finished, read] = await Promise.all([
      this.prisma.learningAnswer.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: HISTORY_LIMIT,
        select: { attemptId: true, lessonId: true, objectiveId: true, concept: true, templateId: true, difficulty: true, correct: true, createdAt: true },
      }),
      this.prisma.learningQuizAttempt.findMany({
        where: { userId, status: 'finished' },
        orderBy: { createdAt: 'desc' },
        take: FINISHED_LIMIT,
        select: { lessonId: true, total: true, correct: true, finishedAt: true, createdAt: true },
      }),
      this.prisma.learningLessonCompletion.findMany({ where: { userId }, select: { lessonId: true, completedAt: true }, take: 500 }),
    ]);
    return {
      answers,
      finished: finished.map((f) => ({ lessonId: f.lessonId, total: f.total, correct: f.correct, finishedAt: f.finishedAt ?? f.createdAt })),
      read: new Set(read.map((r) => r.lessonId)),
      activeDays: activeDays([...answers.map((a) => a.createdAt), ...read.map((r) => r.completedAt)]),
    };
  }

  async paths(v: Viewer) {
    const [access, h] = await Promise.all([this.accessFor(v), this.history(v.userId)]);
    const stats = new Map(lessonStats(h.answers, h.finished, h.read).map((s) => [s.lessonId, s]));
    const passed = [...stats.values()].filter((s) => s.passed).length;
    return {
      access,
      progress: { lessonsPassed: passed, lessonsTotal: LESSONS.length, pct: Math.round((passed / LESSONS.length) * 100) },
      tracks: TRACKS.map((t) => ({
        ...t,
        locked: t.id !== 'beginner' && !access.hasPro && !access.isAdmin,
        lessons: LESSONS.filter((l) => l.track === t.id).map((l) => ({
          id: l.id,
          title: l.title,
          summary: l.summary,
          topic: l.topic,
          minutes: l.minutes,
          objectives: l.objectives.length,
          prerequisites: l.prerequisites.map((p) => ({ id: p, title: lessonById(p)?.title ?? p, passed: stats.get(p)?.passed ?? false })),
          locked: !this.allowed(l, access),
          status: stats.get(l.id),
        })),
      })),
    };
  }

  async lesson(v: Viewer, lessonId: string) {
    const { lesson } = await this.lessonFor(v, lessonId);
    const h = await this.history(v.userId);
    const status = lessonStats(h.answers, h.finished, h.read).find((s) => s.lessonId === lesson.id);
    return {
      locked: false,
      illustrationNote: ILLUSTRATION_NOTE,
      lesson: {
        ...lesson,
        prerequisites: lesson.prerequisites.map((p) => ({ id: p, title: lessonById(p)?.title ?? p })),
        sections: lesson.sections.map((s) => ({ ...s, chart: s.illustration ? illustration(s.illustration) : null })),
      },
      status,
    };
  }

  // ------------------------------------------------------ historical examples

  /** The stored real candles the examples are drawn from (source allowlist, newest SERIES_LIMIT each). */
  private loadSeries(): Promise<HistoricalSeries[]> {
    const now = Date.now();
    if (this.seriesCache && now - this.seriesCache.at < SERIES_TTL_MS) return this.seriesCache.promise;
    const promise = (async () => {
      const instruments = await this.prisma.instrument.findMany({
        where: { symbol: { in: candleIngestionSymbols() } },
        select: { id: true, symbol: true, displayName: true, exchange: true },
        take: 50,
      });
      const jobs = instruments.flatMap((inst) =>
        (['1d', '15m'] as Timeframe[]).map(async (timeframe) => {
          const rows = await this.prisma.candle.findMany({
            where: { instrumentId: inst.id, timeframe, source: { in: [...REAL_SOURCES] } },
            orderBy: { bucketStart: 'desc' },
            take: SERIES_LIMIT,
            select: { bucketStart: true, open: true, high: true, low: true, close: true, volume: true, source: true },
          });
          const bySource = new Map<string, HistoricalSeries>();
          for (const r of rows.reverse()) {
            const series =
              bySource.get(r.source) ??
              bySource.set(r.source, { symbol: inst.symbol, name: inst.displayName, exchange: inst.exchange, timeframe, source: r.source, bars: [] }).get(r.source)!;
            series.bars.push({ t: r.bucketStart.getTime(), o: Number(r.open), h: Number(r.high), l: Number(r.low), c: Number(r.close), v: Number(r.volume) });
          }
          return [...bySource.values()];
        }),
      );
      return (await Promise.all(jobs)).flat();
    })();
    this.seriesCache = { at: now, promise };
    // A failed read is not cached: the next request tries again.
    promise.catch(() => {
      if (this.seriesCache?.promise === promise) this.seriesCache = null;
    });
    return promise;
  }

  /**
   * Historical examples for one lesson: real stored candles where the
   * lesson's idea can be seen, or the reason there is none. Same access rule
   * as the lesson itself.
   */
  async examples(v: Viewer, lessonId: string) {
    const { lesson } = await this.lessonFor(v, lessonId);
    const { examples, unavailable } = examplesForLesson(lesson.id, await this.loadSeries(), Date.now());
    return {
      lessonId: lesson.id,
      note: HISTORICAL_NOTE,
      examples,
      unavailable: unavailable ? { reason: unavailable, message: UNAVAILABLE_MESSAGE[unavailable] } : null,
    };
  }

  async completeLesson(v: Viewer, lessonId: string) {
    const { lesson } = await this.lessonFor(v, lessonId);
    await this.prisma.learningLessonCompletion.upsert({
      where: { userId_lessonId: { userId: v.userId, lessonId: lesson.id } },
      create: { userId: v.userId, lessonId: lesson.id },
      update: {},
    });
    return { ok: true };
  }

  // ---------------------------------------------------------------------- quiz

  async startQuiz(v: Viewer, lessonId: string) {
    const { lesson } = await this.lessonFor(v, lessonId);
    const h = await this.history(v.userId);
    const last = await this.prisma.learningQuizAttempt.findFirst({
      where: { userId: v.userId, lessonId: lesson.id },
      orderBy: { createdAt: 'desc' },
      select: { questions: true },
    });
    const lastQs = (last?.questions as unknown as StoredQuestion[] | undefined) ?? [];
    const { questions, failures } = buildAttempt(
      lesson,
      h.answers.filter((a) => a.lessonId === lesson.id),
      { templateIds: lastQs.map((q) => q.templateId), prompts: lastQs.map(questionKey) },
      seededRng(freshSeed()),
      freshSeed,
    );
    for (const f of failures) this.logger.warn(`quality gate rejected ${f.templateId} seed ${f.seed}: ${f.problems.slice(0, 3).join('; ')}`);
    if (questions.length === 0) throw new BadRequestException('No questions could be generated for this lesson right now.');

    // Starting a new attempt closes any earlier open attempt on the same lesson.
    const attempt = await this.prisma.$transaction(async (tx) => {
      await tx.learningQuizAttempt.updateMany({ where: { userId: v.userId, lessonId: lesson.id, status: 'open' }, data: { status: 'abandoned' } });
      return tx.learningQuizAttempt.create({
        data: { userId: v.userId, lessonId: lesson.id, questions: questions as unknown as object, total: questions.length },
        select: { id: true, createdAt: true },
      });
    });
    return { attemptId: attempt.id, lessonId: lesson.id, total: questions.length, questions: questions.map((q) => publicQuestion(q, lesson)), answered: [] as Feedback[] };
  }

  private async attemptFor(v: Viewer, attemptId: string) {
    // Scoped to the caller: another learner's attempt id is simply not found.
    const attempt = await this.prisma.learningQuizAttempt.findFirst({ where: { id: attemptId, userId: v.userId } });
    if (!attempt) throw new NotFoundException('Unknown quiz attempt');
    const { lesson } = await this.lessonFor(v, attempt.lessonId);
    return { attempt, lesson, questions: attempt.questions as unknown as StoredQuestion[] };
  }

  async getAttempt(v: Viewer, attemptId: string) {
    const { attempt, lesson, questions } = await this.attemptFor(v, attemptId);
    const answers = await this.prisma.learningAnswer.findMany({ where: { attemptId: attempt.id }, orderBy: { position: 'asc' }, select: { position: true, response: true } });
    return {
      attemptId: attempt.id,
      lessonId: lesson.id,
      status: attempt.status,
      total: attempt.total,
      questions: questions.map((q) => publicQuestion(q, lesson)),
      answered: answers.map((a) => grade(questions[a.position], a.response as AnswerInput)),
    };
  }

  async answer(v: Viewer, attemptId: string, position: number, input: AnswerInput): Promise<Feedback & { alreadyAnswered?: boolean }> {
    const { attempt, lesson, questions } = await this.attemptFor(v, attemptId);
    if (attempt.status !== 'open') throw new BadRequestException('This quiz attempt is closed.');
    const q = questions.find((x) => x.position === position);
    if (!q) throw new BadRequestException('Unknown question');
    const problem = answerProblem(q, input);
    if (problem) throw new BadRequestException(`Answer not accepted: ${problem}.`);

    // Keep only the field this format uses, so stored responses stay small and typed.
    const response: AnswerInput = q.options ? { choice: input.choice } : q.numeric ? { value: input.value } : { order: input.order };
    const feedback = grade(q, response);
    try {
      await this.prisma.$transaction([
        this.prisma.learningAnswer.create({
          data: {
            attemptId: attempt.id,
            userId: v.userId,
            lessonId: lesson.id,
            objectiveId: q.objectiveId,
            concept: q.concept,
            templateId: q.templateId,
            format: q.format,
            difficulty: q.difficulty,
            position: q.position,
            response: response as object,
            correct: feedback.correct,
          },
        }),
        this.prisma.learningQuizAttempt.update({
          where: { id: attempt.id },
          data: { answered: { increment: 1 }, correct: { increment: feedback.correct ? 1 : 0 } },
        }),
      ]);
    } catch (err) {
      // Each question is graded once. A repeat (or a concurrent double submit)
      // returns the original grading, not a second chance.
      if ((err as { code?: string })?.code === 'P2002') {
        const first = await this.prisma.learningAnswer.findUnique({ where: { attemptId_position: { attemptId: attempt.id, position } }, select: { response: true } });
        return { ...grade(q, first!.response as AnswerInput), alreadyAnswered: true };
      }
      throw err;
    }
    return feedback;
  }

  async finish(v: Viewer, attemptId: string) {
    const { attempt, lesson, questions } = await this.attemptFor(v, attemptId);
    const answers = await this.prisma.learningAnswer.findMany({ where: { attemptId: attempt.id }, select: { objectiveId: true, correct: true, position: true } });
    if (answers.length === 0) throw new BadRequestException('Answer at least one question before finishing.');
    if (attempt.status === 'open') {
      await this.prisma.learningQuizAttempt.updateMany({ where: { id: attempt.id, status: 'open' }, data: { status: 'finished', finishedAt: new Date() } });
    }
    const correct = answers.filter((a) => a.correct).length;
    const byObjective = lesson.objectives.map((o) => {
      const rows = answers.filter((a) => a.objectiveId === o.id);
      return { id: o.id, text: o.text, answered: rows.length, correct: rows.filter((r) => r.correct).length };
    });
    const analytics = await this.analytics(v);
    return {
      attemptId: attempt.id,
      lessonId: lesson.id,
      total: questions.length,
      answered: answers.length,
      correct,
      scorePct: Math.round((correct / questions.length) * 100),
      objectives: byObjective,
      recommendations: analytics.recommendations,
    };
  }

  // ----------------------------------------------------------------- analytics

  async analytics(v: Viewer) {
    const [access, h] = await Promise.all([this.accessFor(v), this.history(v.userId)]);
    const concepts = conceptStats(h.answers);
    const lessons = lessonStats(h.answers, h.finished, h.read);
    const answered = h.answers.length;
    const correct = h.answers.filter((a) => a.correct).length;
    const recs = recommend(concepts, lessons).map((r) => {
      const l = lessonById(r.lessonId)!;
      return { ...r, track: l.track, locked: !this.allowed(l, access) };
    });
    return {
      attempts: h.finished.length,
      answered,
      accuracy: answered ? correct / answered : null,
      lessonsRead: lessons.filter((l) => l.read).length,
      lessonsPassed: lessons.filter((l) => l.passed).length,
      lessonsTotal: LESSONS.length,
      progressPct: Math.round((lessons.filter((l) => l.passed).length / LESSONS.length) * 100),
      strongConcepts: concepts.filter((c) => c.answered >= STRONG.minAnswers && c.accuracy >= STRONG.accuracy),
      weakConcepts: concepts.filter((c) => c.answered >= WEAK.minAnswers && c.accuracy < WEAK.accuracy),
      concepts,
      lessons: lessons.map((l) => ({ ...l, title: lessonById(l.lessonId)!.title, track: lessonById(l.lessonId)!.track })),
      recommendations: recs,
      /** Days in India with an answer or a finished lesson, newest first. */
      activeDays: h.activeDays,
      thresholds: { strong: STRONG, weak: WEAK, passPct: 70 },
    };
  }
}
