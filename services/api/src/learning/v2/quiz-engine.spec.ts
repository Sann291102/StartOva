import { describe, expect, it } from 'vitest';
import { LESSONS, lessonById } from '../curriculum';
import { seededRng } from '../curriculum/rng';
import {
  answerProblem,
  buildAttempt,
  conceptStats,
  grade,
  lessonStats,
  nextDifficulty,
  planObjectives,
  publicQuestion,
  questionKey,
  recommend,
  type AnswerRecord,
  type StoredQuestion,
} from './quiz-engine';

/**
 * Learning v2 quiz engine (Task 4). The adaptive-quiz requirement, as tests:
 * different questions and order across attempts, formats mixed, difficulty
 * that follows performance, answers never sent ahead, grading with the
 * specific mistake explained, and recommendations from real answers.
 */

let seedCounter = 1000;
const nextSeed = () => ++seedCounter;

function answer(partial: Partial<AnswerRecord>, minutesAgo: number): AnswerRecord {
  return {
    attemptId: 'a1',
    lessonId: 'risk-basics',
    objectiveId: 'position-size',
    concept: 'position-sizing',
    templateId: 'rk-position-size',
    difficulty: 1,
    correct: true,
    createdAt: new Date(Date.UTC(2026, 11, 22, 10, 0) - minutesAgo * 60_000),
    ...partial,
  };
}

const keyOf = (q: StoredQuestion) => questionKey(q);

/** The first question matching `pred` across seeded attempts on a lesson. */
function findQuestion(lessonId: string, pred: (q: StoredQuestion) => boolean): StoredQuestion {
  for (let seed = 1; seed < 500; seed++) {
    const q = buildAttempt(lessonById(lessonId)!, [], { templateIds: [], prompts: [] }, seededRng(seed), nextSeed).questions.find(pred);
    if (q) return q;
  }
  throw new Error(`no matching question in ${lessonId}`);
}

describe('building an attempt', () => {
  it('asks 5 or 6 questions per lesson, covering every stated objective, all through the quality gate', () => {
    for (const lesson of LESSONS) {
      const { questions, failures } = buildAttempt(lesson, [], { templateIds: [], prompts: [] }, seededRng(7), nextSeed);
      expect(failures, lesson.id).toEqual([]);
      expect(questions.length, lesson.id).toBeGreaterThanOrEqual(5);
      expect(questions.length, lesson.id).toBeLessThanOrEqual(6);
      const objectives = new Set(questions.map((q) => q.objectiveId));
      for (const o of lesson.objectives) expect(objectives.has(o.id), `${lesson.id}/${o.id}`).toBe(true);
      expect(questions.map((q) => q.position)).toEqual(questions.map((_, i) => i));
    }
  });

  it('repeating a lesson does not produce the same questions', () => {
    for (const lesson of LESSONS) {
      let last = buildAttempt(lesson, [], { templateIds: [], prompts: [] }, seededRng(11), nextSeed).questions;
      for (let i = 0; i < 15; i++) {
        const next = buildAttempt(lesson, [], { templateIds: last.map((q) => q.templateId), prompts: last.map(keyOf) }, seededRng(100 + i), nextSeed).questions;
        const repeated = next.filter((q) => last.some((p) => keyOf(p) === keyOf(q)));
        expect(repeated.map(keyOf), lesson.id).toEqual([]);
        last = next;
      }
    }
  });

  it('changes question order and templates between attempts', () => {
    const lesson = lessonById('support-resistance')!;
    const sequences = new Set<string>();
    let last = { templateIds: [] as string[], prompts: [] as string[] };
    for (let i = 0; i < 10; i++) {
      const qs = buildAttempt(lesson, [], last, seededRng(500 + i), nextSeed).questions;
      sequences.add(qs.map((q) => q.templateId).join(','));
      last = { templateIds: qs.map((q) => q.templateId), prompts: qs.map(keyOf) };
    }
    expect(sequences.size).toBeGreaterThanOrEqual(8);
  });

  it('mixes question formats within a quiz', () => {
    for (const lesson of LESSONS) {
      const qs = buildAttempt(lesson, [], { templateIds: [], prompts: [] }, seededRng(3), nextSeed).questions;
      expect(new Set(qs.map((q) => q.format)).size, lesson.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('never puts the correct option on the same letter every time', () => {
    const letters = new Set<string>();
    const lesson = lessonById('candlestick-patterns')!;
    for (let i = 0; i < 20; i++) {
      for (const q of buildAttempt(lesson, [], { templateIds: [], prompts: [] }, seededRng(900 + i), nextSeed).questions) {
        if (q.format === 'multiple-choice') letters.add(q.options!.find((o) => o.correct)!.letter);
      }
    }
    expect(letters.size).toBeGreaterThanOrEqual(3);
  });

  it('sends no answers, explanations or seeds to the learner', () => {
    for (const lesson of LESSONS) {
      for (const q of buildAttempt(lesson, [], { templateIds: [], prompts: [] }, seededRng(21), nextSeed).questions) {
        const pub = JSON.stringify(publicQuestion(q, lesson));
        for (const banned of ['"correct"', '"explanation"', '"seed"', '"answer"', '"tolerance"', '"mistakes"', '"correctOrder"', '"templateId"']) {
          expect(pub.includes(banned), `${lesson.id} ${q.templateId} leaks ${banned}`).toBe(false);
        }
      }
    }
  });

  it('never presents an ordering question already in the correct order', () => {
    const lesson = lessonById('smc-framework')!;
    for (let i = 0; i < 30; i++) {
      for (const q of buildAttempt(lesson, [], { templateIds: [], prompts: [] }, seededRng(i), nextSeed).questions) {
        if (q.items) expect(q.items.map((x) => x.id)).not.toEqual(q.correctOrder);
      }
    }
  });
});

describe('difficulty adaptation', () => {
  it('starts a new learner at difficulty 1', () => {
    expect(nextDifficulty([], 'position-size')).toBe(1);
  });

  it('moves up after mostly correct answers and down after mostly wrong ones', () => {
    const right = [1, 2, 3, 4].map((m) => answer({ difficulty: 1, correct: true }, m));
    expect(nextDifficulty(right, 'position-size')).toBe(2);
    const wrong = [1, 2, 3].map((m) => answer({ difficulty: 2, correct: false }, m));
    expect(nextDifficulty(wrong, 'position-size')).toBe(1);
    const mixed = [answer({ difficulty: 2, correct: true }, 1), answer({ difficulty: 2, correct: true }, 2), answer({ difficulty: 2, correct: false }, 3)];
    expect(nextDifficulty(mixed, 'position-size')).toBe(2);
    expect(nextDifficulty([3, 4, 5, 6].map((m) => answer({ difficulty: 3, correct: true }, m)), 'position-size')).toBe(3);
  });

  it('reads only the objective in question', () => {
    const other = [1, 2, 3, 4].map((m) => answer({ objectiveId: 'max-loss', difficulty: 2, correct: true }, m));
    expect(nextDifficulty(other, 'position-size')).toBe(1);
  });

  it('serves the adapted difficulty in the next attempt', () => {
    const lesson = lessonById('risk-basics')!;
    const history = lesson.objectives.flatMap((o) => [1, 2, 3, 4].map((m) => answer({ objectiveId: o.id, difficulty: 2, correct: true }, m)));
    const qs = buildAttempt(lesson, history, { templateIds: [], prompts: [] }, seededRng(5), nextSeed).questions;
    // Every template in this lesson supports difficulty 3 except max-loss (1-2), which gets its nearest, 2.
    for (const q of qs) expect(q.difficulty, q.templateId).toBeGreaterThanOrEqual(2);
  });

  it('gives the extra slots to the weakest objectives', () => {
    const lesson = lessonById('risk-basics')!; // three objectives, so two extra slots
    const history = [
      ...[1, 2, 3].map((m) => answer({ objectiveId: 'position-size', correct: true }, m)),
      ...[1, 2, 3].map((m) => answer({ objectiveId: 'risk-reward', correct: false }, m)),
      ...[1, 2, 3].map((m) => answer({ objectiveId: 'max-loss', correct: true }, m)),
    ];
    const plan = planObjectives(lesson, history, seededRng(1));
    expect(plan.filter((p) => p === 'risk-reward').length).toBe(2);
  });
});

describe('grading', () => {
  const lesson = lessonById('risk-basics')!;
  const qs = buildAttempt(lesson, [], { templateIds: [], prompts: [] }, seededRng(42), nextSeed).questions;

  it('grades a choice and explains the specific mistake', () => {
    const q = qs.find((x) => x.options && x.format !== 'true-false') ?? buildAttempt(lessonById('candlestick-patterns')!, [], { templateIds: [], prompts: [] }, seededRng(1), nextSeed).questions.find((x) => x.options)!;
    const right = q.options!.find((o) => o.correct)!;
    const wrong = q.options!.find((o) => !o.correct)!;
    expect(grade(q, { choice: right.letter })).toMatchObject({ correct: true, mistake: undefined });
    const fb = grade(q, { choice: wrong.letter });
    expect(fb.correct).toBe(false);
    expect(fb.mistake).toBe(wrong.explanation);
    expect(fb.correctAnswer).toContain(right.text);
    expect(fb.explanation).toBe(q.explanation);
  });

  it('grades a number within tolerance and recognises a known mistake', () => {
    const q = qs.find((x) => x.numeric && x.numeric.mistakes.length > 0)!;
    const n = q.numeric!;
    expect(grade(q, { value: n.answer }).correct).toBe(true);
    expect(grade(q, { value: n.answer + n.tolerance / 2 }).correct).toBe(true);
    const fb = grade(q, { value: n.mistakes[0].value });
    expect(fb.correct).toBe(false);
    expect(fb.mistake).toBe(n.mistakes[0].explanation);
    expect(grade(q, { value: n.answer + 12345 }).mistake).toMatch(/not within/);
  });

  it('grades an ordering and names the first step out of place', () => {
    const q = findQuestion('smc-framework', (x) => !!x.items);
    expect(grade(q, { order: q.correctOrder }).correct).toBe(true);
    const swapped = [...q.correctOrder!];
    [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
    const fb = grade(q, { order: swapped });
    expect(fb.correct).toBe(false);
    expect(fb.mistake).toMatch(/Step 1/);
  });

  it('rejects answers that do not fit the question', () => {
    const choice = buildAttempt(lessonById('candlestick-patterns')!, [], { templateIds: [], prompts: [] }, seededRng(2), nextSeed).questions.find((x) => x.options)!;
    expect(answerProblem(choice, { choice: 'Z' })).not.toBeNull();
    expect(answerProblem(choice, {})).not.toBeNull();
    const num = qs.find((x) => x.numeric)!;
    expect(answerProblem(num, { value: Number.NaN })).not.toBeNull();
    expect(answerProblem(num, { choice: 'A' })).not.toBeNull();
    const ord = findQuestion('smc-framework', (x) => !!x.items);
    expect(answerProblem(ord, { order: ['i1', 'i1', 'i2', 'i3'] })).not.toBeNull();
    expect(answerProblem(ord, { order: ['i1', 'i2'] })).not.toBeNull();
    expect(answerProblem(ord, { order: ord.correctOrder })).toBeNull();
  });
});

describe('analytics and recommendations', () => {
  it('marks strong and weak concepts from recent answers', () => {
    const answers = [
      ...[1, 2, 3, 4, 5].map((m) => answer({ concept: 'position-sizing', correct: true }, m)),
      ...[1, 2, 3].map((m) => answer({ lessonId: 'options-basics', objectiveId: 'moneyness', concept: 'moneyness', correct: false }, m)),
    ];
    const stats = conceptStats(answers);
    expect(stats.find((c) => c.concept === 'position-sizing')).toMatchObject({ answered: 5, accuracy: 1 });
    expect(stats.find((c) => c.concept === 'moneyness')).toMatchObject({ answered: 3, accuracy: 0 });
  });

  it('uses only the most recent answers, so improvement shows', () => {
    const old = Array.from({ length: 10 }, (_, i) => answer({ correct: false }, 100 + i));
    const recent = Array.from({ length: 10 }, (_, i) => answer({ correct: true }, i));
    expect(conceptStats([...old, ...recent])[0].accuracy).toBe(1);
  });

  it('points a new learner at lessons with no prerequisites', () => {
    const recs = recommend([], lessonStats([], [], new Set()));
    expect(recs.length).toBe(3);
    for (const r of recs) {
      expect(r.kind).toBe('start');
      expect(lessonById(r.lessonId)!.prerequisites).toEqual([]);
    }
  });

  it('recommends reviewing the lesson of a weak concept first', () => {
    const answers = [1, 2, 3].map((m) => answer({ lessonId: 'options-basics', objectiveId: 'moneyness', concept: 'moneyness', correct: false }, m));
    const recs = recommend(conceptStats(answers), lessonStats(answers, [], new Set()));
    expect(recs[0]).toMatchObject({ lessonId: 'options-basics', kind: 'review' });
  });

  it('recommends a lesson once its prerequisites are passed', () => {
    const finished = [{ lessonId: 'candlestick-anatomy', total: 5, correct: 5, finishedAt: new Date() }];
    const recs = recommend([], lessonStats([], finished, new Set(['candlestick-anatomy'])));
    const next = recs.filter((r) => r.kind === 'next').map((r) => r.lessonId);
    expect(next.some((id) => ['candlestick-patterns', 'support-resistance', 'trend-basics'].includes(id))).toBe(true);
    expect(recs.some((r) => r.lessonId === 'candlestick-anatomy')).toBe(false);
  });

  it('a lesson passes at 70% or better on a finished attempt', () => {
    const s = lessonStats([], [{ lessonId: 'risk-basics', total: 5, correct: 3, finishedAt: new Date() }], new Set());
    expect(s.find((l) => l.lessonId === 'risk-basics')).toMatchObject({ passed: false, bestScorePct: 60 });
    const t = lessonStats([], [{ lessonId: 'risk-basics', total: 5, correct: 4, finishedAt: new Date() }], new Set());
    expect(t.find((l) => l.lessonId === 'risk-basics')).toMatchObject({ passed: true, bestScorePct: 80 });
  });
});
