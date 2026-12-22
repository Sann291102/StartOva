import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { TEMPLATES } from '../curriculum';
import { freshSeed } from '../curriculum/rng';
import type { GeneratedQuestion } from '../curriculum/types';
import { GATE_SAMPLE_PER_DIFFICULTY, gateCheck, QUALITY_THRESHOLDS, templateQuality, type GateCheck } from './question-quality';

/**
 * The generator sample is CPU only and does not depend on learners, so it is
 * re-run at most this often. Per-process cache, safe to lose (scaling rule 1).
 */
const GATE_TTL_MS = 10 * 60_000;

/**
 * Learning v2 question quality for owners and admins (Task 4D). Read-only
 * aggregates: no learner is named, no answer row is returned.
 */
@Injectable()
export class LearningQualityService {
  private gates: { at: number; promise: Promise<{ at: number; byTemplate: Map<string, { gate: GateCheck; sample: GeneratedQuestion | null }> }> } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * One template at a time, yielding to the event loop between templates, so
   * the sample (about a second of CPU in all) never stalls other requests.
   * Concurrent callers share one run.
   */
  private gateResults() {
    const now = Date.now();
    if (this.gates && now - this.gates.at < GATE_TTL_MS) return this.gates.promise;
    const promise = (async () => {
      const byTemplate = new Map<string, { gate: GateCheck; sample: GeneratedQuestion | null }>();
      for (const t of TEMPLATES) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        const { gate, sample } = gateCheck(t, freshSeed);
        byTemplate.set(t.id, { gate, sample });
      }
      return { at: now, byTemplate };
    })();
    this.gates = { at: now, promise };
    promise.catch(() => {
      if (this.gates?.promise === promise) this.gates = null;
    });
    return promise;
  }

  async quality(days: number) {
    const since = new Date(Date.now() - days * 86_400_000);
    const [groups, attempts, learners] = await Promise.all([
      this.prisma.learningAnswer.groupBy({
        by: ['templateId', 'difficulty', 'correct'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
      }),
      this.prisma.learningQuizAttempt.groupBy({
        by: ['status'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<Array<{ n: number }>>`SELECT COUNT(DISTINCT "userId")::int AS n FROM "LearningAnswer" WHERE "createdAt" >= ${since}`,
    ]);
    const gates = await this.gateResults();
    const { rows, orphanAnswers } = templateQuality(
      TEMPLATES,
      groups.map((g) => ({ templateId: g.templateId, difficulty: g.difficulty, correct: g.correct, count: g._count._all })),
      gates.byTemplate,
    );
    const answers = rows.reduce((s, r) => s + r.answers, 0) + orphanAnswers;
    const correct = rows.reduce((s, r) => s + r.correct, 0);
    const byStatus = Object.fromEntries(attempts.map((a) => [a.status, a._count._all]));
    return {
      windowDays: days,
      since: since.toISOString(),
      gateCheckedAt: new Date(gates.at).toISOString(),
      gateSamplePerDifficulty: GATE_SAMPLE_PER_DIFFICULTY,
      thresholds: QUALITY_THRESHOLDS,
      totals: {
        answers,
        accuracy: answers > 0 ? correct / answers : null,
        learners: learners[0]?.n ?? 0,
        attemptsStarted: attempts.reduce((s, a) => s + a._count._all, 0),
        attemptsFinished: byStatus.finished ?? 0,
        templates: rows.length,
        flagged: rows.filter((r) => !r.flags.includes('ok') && !(r.flags.length === 1 && (r.flags[0] === 'unused' || r.flags[0] === 'low-data'))).length,
        orphanAnswers,
      },
      templates: rows,
    };
  }
}
