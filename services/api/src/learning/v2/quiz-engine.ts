import { conceptOf, LESSONS, templatesForLesson } from '../curriculum';
import { generateChecked, type GateFailure } from '../curriculum/quality';
import type { ChartSpec, Difficulty, GeneratedQuestion, Lesson, QuestionFormat, QuestionTemplate, Rng } from '../curriculum/types';

/**
 * Learning v2 quiz engine: pure functions, no I/O. The service feeds it the
 * learner's answer history; it chooses objectives, difficulties and templates,
 * builds the attempt, grades answers and summarises performance.
 */

export const MIN_QUESTIONS = 5;
export const MAX_QUESTIONS = 6;
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** One past answer, as stored in LearningAnswer. */
export interface AnswerRecord {
  attemptId: string;
  lessonId: string;
  objectiveId: string;
  concept: string;
  templateId: string;
  difficulty: number;
  correct: boolean;
  createdAt: Date;
}

/** A question as stored with the attempt (server side only). */
export interface StoredQuestion {
  position: number;
  templateId: string;
  objectiveId: string;
  concept: string;
  format: QuestionFormat;
  difficulty: Difficulty;
  seed: number;
  prompt: string;
  scenario?: string;
  chart?: ChartSpec;
  explanation: string;
  /** Choice formats, in display order. */
  options?: Array<{ letter: string; text: string; explanation: string; correct: boolean }>;
  numeric?: { answer: number; tolerance: number; unit?: string; mistakes: Array<{ value: number; explanation: string }> };
  /** Ordering: items in display (shuffled) order, and the ids in the correct order. */
  items?: Array<{ id: string; text: string }>;
  correctOrder?: string[];
}

/** What the learner receives: no answers, no explanations, no seed. */
export interface PublicQuestion {
  position: number;
  format: QuestionFormat;
  difficulty: Difficulty;
  objective: { id: string; text: string };
  prompt: string;
  scenario?: string;
  chart?: ChartSpec;
  options?: Array<{ letter: string; text: string }>;
  unit?: string;
  items?: Array<{ id: string; text: string }>;
}

export interface AnswerInput {
  choice?: string;
  value?: number;
  order?: string[];
}

export interface Feedback {
  position: number;
  correct: boolean;
  /** The right answer, written out. */
  correctAnswer: string;
  /** Why the chosen answer is wrong (the specific mistake), when it is wrong and recognisable. */
  mistake?: string;
  explanation: string;
}

/**
 * What makes two questions "the same" to a learner: the prompt, the scenario
 * and the chart's prices. Used to stop a repeat within a quiz and straight
 * after the previous attempt.
 */
export function questionKey(q: {
  prompt: string;
  scenario?: string;
  chart?: ChartSpec;
  options?: Array<{ text: string }>;
  ordering?: Array<{ text: string }>;
  items?: Array<{ text: string }>;
}): string {
  const chart = q.chart ? q.chart.candles.map((c) => `${c.o},${c.h},${c.l},${c.c}`).join(';') : '';
  const choices = (q.options ?? q.ordering ?? q.items ?? []).map((o) => o.text).sort().join('/');
  return `${q.prompt}|${q.scenario ?? ''}|${chart}|${choices}`;
}

// ------------------------------------------------------------------ adaptivity

/**
 * The difficulty to serve next for one objective, from the learner's most
 * recent answers to it: up a level after mostly right, down after mostly wrong.
 */
export function nextDifficulty(history: AnswerRecord[], objectiveId: string): Difficulty {
  const recent = history
    .filter((a) => a.objectiveId === objectiveId)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 4);
  if (recent.length === 0) return 1;
  const last = Math.min(3, Math.max(1, recent[0].difficulty)) as Difficulty;
  if (recent.length < 2) return recent[0].correct ? (Math.min(3, last + 1) as Difficulty) : last;
  const acc = recent.filter((a) => a.correct).length / recent.length;
  if (acc >= 0.75) return Math.min(3, last + 1) as Difficulty;
  if (acc <= 0.5) return Math.max(1, last - 1) as Difficulty;
  return last;
}

function accuracyOf(history: AnswerRecord[], objectiveId: string): number | null {
  const rows = history
    .filter((a) => a.objectiveId === objectiveId)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .slice(-6);
  if (rows.length === 0) return null;
  return rows.filter((a) => a.correct).length / rows.length;
}

/** Slots per objective: one each, extra slots to the weakest (unanswered counts as weakest). */
export function planObjectives(lesson: Lesson, history: AnswerRecord[], rng: Rng): string[] {
  const ids = lesson.objectives.map((o) => o.id);
  const count = Math.min(MAX_QUESTIONS, Math.max(MIN_QUESTIONS, ids.length));
  const slots = [...ids];
  const byWeakness = rng.shuffle(ids).sort((a, b) => (accuracyOf(history, a) ?? -1) - (accuracyOf(history, b) ?? -1));
  let i = 0;
  while (slots.length < count) slots.push(byWeakness[i++ % byWeakness.length]);
  return slots;
}

function nearestDifficulty(t: QuestionTemplate, target: Difficulty): Difficulty {
  if (t.difficulties.includes(target)) return target;
  return [...t.difficulties].sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
}

/**
 * Order the candidate templates for one slot: not used in the learner's last
 * attempt first, then not already in this quiz, then a format not yet used,
 * then least recently seen; random among equals.
 */
export function rankTemplates(candidates: QuestionTemplate[], lastAttemptTemplates: Set<string>, inQuiz: Set<string>, formatsInQuiz: Set<string>, lastSeen: Map<string, number>, rng: Rng): QuestionTemplate[] {
  const score = (t: QuestionTemplate) =>
    (lastAttemptTemplates.has(t.id) ? 1000 : 0) + (inQuiz.has(t.id) ? 100 : 0) + (formatsInQuiz.has(t.format) ? 10 : 0) + (lastSeen.get(t.id) ?? 0) / 1e15;
  return rng.shuffle(candidates).sort((a, b) => score(a) - score(b));
}

export interface BuildResult {
  questions: StoredQuestion[];
  failures: GateFailure[];
}

/**
 * Build one attempt. Every question comes from a template bound to one of the
 * lesson's objectives, is generated from a fresh seed, and passes the quality
 * gate; question order and option order are shuffled; option letters are
 * assigned after shuffling, so they reveal nothing.
 */
export function buildAttempt(lesson: Lesson, history: AnswerRecord[], lastAttempt: { templateIds: string[]; prompts: string[] }, rng: Rng, nextSeed: () => number): BuildResult {
  const failures: GateFailure[] = [];
  const templates = templatesForLesson(lesson.id);
  const lastAttemptTemplates = new Set(lastAttempt.templateIds);
  const lastPrompts = new Set(lastAttempt.prompts);
  const lastSeen = new Map<string, number>();
  for (const a of history) lastSeen.set(a.templateId, Math.max(lastSeen.get(a.templateId) ?? 0, a.createdAt.getTime()));

  const inQuiz = new Set<string>();
  const formats = new Set<string>();
  const prompts = new Set<string>();
  const built: Array<{ q: GeneratedQuestion; seed: number; difficulty: Difficulty }> = [];

  for (const objectiveId of planObjectives(lesson, history, rng)) {
    const target = nextDifficulty(history, objectiveId);
    const ranked = rankTemplates(templates.filter((t) => t.objectiveId === objectiveId), lastAttemptTemplates, inQuiz, formats, lastSeen, rng);
    let placed = false;
    // First pass: nothing the learner saw in the last attempt. Second pass
    // (only if the first finds nothing): allow a repeat from the last attempt,
    // never a repeat within this quiz.
    for (const allowRepeat of [false, true]) {
      for (const t of ranked) {
        const d = nearestDifficulty(t, target);
        for (let tries = 0; tries < 8 && !placed; tries++) {
          const res = generateChecked(t, d, nextSeed, (f) => failures.push(f));
          if (!res) break;
          const key = questionKey(res.question);
          if (prompts.has(key) || (!allowRepeat && lastPrompts.has(key))) continue;
          built.push({ q: res.question, seed: res.seed, difficulty: d });
          prompts.add(key);
          inQuiz.add(t.id);
          formats.add(t.format);
          placed = true;
        }
        if (placed) break;
      }
      if (placed) break;
    }
  }

  const questions = rng.shuffle(built).map(({ q, seed, difficulty }, position) => store(q, seed, difficulty, position, lesson, rng));
  return { questions, failures };
}

function store(q: GeneratedQuestion, seed: number, difficulty: Difficulty, position: number, lesson: Lesson, rng: Rng): StoredQuestion {
  const base: StoredQuestion = {
    position,
    templateId: q.templateId,
    objectiveId: q.objectiveId,
    concept: conceptOf(lesson.id, q.objectiveId) ?? q.objectiveId,
    format: q.format,
    difficulty,
    seed,
    prompt: q.prompt,
    scenario: q.scenario,
    chart: q.chart,
    explanation: q.explanation,
  };
  if (q.options) {
    // True/false keeps True before False; everything else is shuffled.
    const ordered = q.format === 'true-false' ? q.options : q.format === 'chart-pick' ? [...q.options].sort((a, b) => a.text.localeCompare(b.text)) : rng.shuffle(q.options);
    base.options = ordered.map((o, i) => ({ letter: LETTERS[i], text: o.text, explanation: o.explanation, correct: o.key === q.correctKey }));
  }
  if (q.numeric) base.numeric = q.numeric;
  if (q.ordering) {
    const shuffled = shuffleNotIdentity(q.ordering, rng);
    const idOf = new Map(shuffled.map((item, i) => [item.key, `i${i + 1}`]));
    base.items = shuffled.map((item) => ({ id: idOf.get(item.key)!, text: item.text }));
    base.correctOrder = q.ordering.map((item) => idOf.get(item.key)!);
  }
  return base;
}

/** Shuffle, but never hand the learner the items already in the right order. */
function shuffleNotIdentity<T>(items: T[], rng: Rng): T[] {
  for (let i = 0; i < 10; i++) {
    const s = rng.shuffle(items);
    if (s.some((x, j) => x !== items[j])) return s;
  }
  return [...items.slice(1), items[0]];
}

export function publicQuestion(q: StoredQuestion, lesson: Lesson): PublicQuestion {
  return {
    position: q.position,
    format: q.format,
    difficulty: q.difficulty,
    objective: { id: q.objectiveId, text: lesson.objectives.find((o) => o.id === q.objectiveId)?.text ?? '' },
    prompt: q.prompt,
    scenario: q.scenario,
    chart: q.chart,
    options: q.options?.map((o) => ({ letter: o.letter, text: o.text })),
    unit: q.numeric?.unit,
    items: q.items,
  };
}

// --------------------------------------------------------------------- grading

/** Validate the shape of an answer for a question; returns a reason when it does not fit. */
export function answerProblem(q: StoredQuestion, a: AnswerInput): string | null {
  if (q.options) {
    if (typeof a.choice !== 'string' || !q.options.some((o) => o.letter === a.choice)) return 'choose one of the listed options';
    return null;
  }
  if (q.numeric) {
    if (typeof a.value !== 'number' || !Number.isFinite(a.value)) return 'enter a number';
    return null;
  }
  if (q.items) {
    const ids = q.items.map((i) => i.id);
    if (!Array.isArray(a.order) || a.order.length !== ids.length || new Set(a.order).size !== ids.length || !a.order.every((id) => ids.includes(id))) return 'order every item exactly once';
    return null;
  }
  return 'unsupported question';
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

export function grade(q: StoredQuestion, a: AnswerInput): Feedback {
  if (q.options) {
    const chosen = q.options.find((o) => o.letter === a.choice)!;
    const right = q.options.find((o) => o.correct)!;
    return {
      position: q.position,
      correct: chosen.correct,
      correctAnswer: `${right.letter}. ${right.text}`,
      mistake: chosen.correct ? undefined : chosen.explanation,
      explanation: q.explanation,
    };
  }
  if (q.numeric) {
    const n = q.numeric;
    const value = a.value as number;
    const correct = Math.abs(value - n.answer) <= n.tolerance + 1e-9;
    const known = correct ? undefined : n.mistakes.find((m) => Math.abs(value - m.value) <= n.tolerance + 1e-9);
    return {
      position: q.position,
      correct,
      correctAnswer: `${fmt(n.answer)}${n.unit ? ` ${n.unit}` : ''}`,
      mistake: correct ? undefined : (known?.explanation ?? `${fmt(value)} is not within ${fmt(n.tolerance)} of the answer.`),
      explanation: q.explanation,
    };
  }
  const order = a.order as string[];
  const correct = order.join('|') === (q.correctOrder ?? []).join('|');
  const text = new Map((q.items ?? []).map((i) => [i.id, i.text]));
  const firstWrong = order.findIndex((id, i) => id !== q.correctOrder![i]);
  return {
    position: q.position,
    correct,
    correctAnswer: (q.correctOrder ?? []).map((id, i) => `${i + 1}. ${text.get(id)}`).join(' '),
    mistake: correct ? undefined : `Step ${firstWrong + 1} is out of place: it should be “${text.get(q.correctOrder![firstWrong])}”.`,
    explanation: q.explanation,
  };
}

// ------------------------------------------------------------------ analytics

export interface ConceptStat {
  concept: string;
  answered: number;
  correct: number;
  accuracy: number;
}

export interface LessonStat {
  lessonId: string;
  attempts: number;
  answered: number;
  accuracy: number | null;
  bestScorePct: number | null;
  lastScorePct: number | null;
  read: boolean;
  passed: boolean;
}

export interface Recommendation {
  lessonId: string;
  title: string;
  reason: string;
  kind: 'review' | 'continue' | 'next' | 'start';
}

export interface FinishedAttempt {
  lessonId: string;
  total: number;
  correct: number;
  finishedAt: Date;
}

export const PASS_PCT = 70;
export const STRONG = { minAnswers: 4, accuracy: 0.8 };
export const WEAK = { minAnswers: 3, accuracy: 0.6 };
/** Concept accuracy uses the most recent answers, so improvement shows. */
const RECENT_PER_CONCEPT = 10;

export function conceptStats(answers: AnswerRecord[]): ConceptStat[] {
  const by = new Map<string, AnswerRecord[]>();
  for (const a of [...answers].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())) {
    const list = by.get(a.concept) ?? [];
    if (list.length < RECENT_PER_CONCEPT) list.push(a);
    by.set(a.concept, list);
  }
  return [...by.entries()]
    .map(([concept, rows]) => {
      const correct = rows.filter((r) => r.correct).length;
      return { concept, answered: rows.length, correct, accuracy: correct / rows.length };
    })
    .sort((a, b) => a.concept.localeCompare(b.concept));
}

export function lessonStats(answers: AnswerRecord[], finished: FinishedAttempt[], read: Set<string>): LessonStat[] {
  return LESSONS.map((l) => {
    const rows = answers.filter((a) => a.lessonId === l.id);
    const atts = finished.filter((f) => f.lessonId === l.id).sort((a, b) => a.finishedAt.getTime() - b.finishedAt.getTime());
    const pcts = atts.map((f) => (f.total > 0 ? Math.round((f.correct / f.total) * 100) : 0));
    const best = pcts.length ? Math.max(...pcts) : null;
    return {
      lessonId: l.id,
      attempts: atts.length,
      answered: rows.length,
      accuracy: rows.length ? rows.filter((r) => r.correct).length / rows.length : null,
      bestScorePct: best,
      lastScorePct: pcts.length ? pcts[pcts.length - 1] : null,
      read: read.has(l.id),
      passed: best !== null && best >= PASS_PCT,
    };
  });
}

/**
 * Next lessons from real performance: weak concepts first (their lesson),
 * then lessons started but not passed, then lessons whose prerequisites are
 * passed; a new learner is pointed at the lessons with no prerequisites.
 */
export function recommend(concepts: ConceptStat[], lessons: LessonStat[], limit = 3): Recommendation[] {
  const out: Recommendation[] = [];
  const add = (r: Recommendation) => {
    if (out.length < limit && !out.some((x) => x.lessonId === r.lessonId)) out.push(r);
  };
  const stat = new Map(lessons.map((l) => [l.lessonId, l]));
  const weak = concepts.filter((c) => c.answered >= WEAK.minAnswers && c.accuracy < WEAK.accuracy).sort((a, b) => a.accuracy - b.accuracy);
  for (const c of weak) {
    const lesson = LESSONS.find((l) => l.objectives.some((o) => o.concept === c.concept) && (stat.get(l.id)?.answered ?? 0) > 0);
    if (lesson) add({ lessonId: lesson.id, title: lesson.title, kind: 'review', reason: `${Math.round(c.accuracy * 100)}% on ${c.concept.replace(/-/g, ' ')} over your last ${c.answered} answers.` });
  }
  for (const l of LESSONS) {
    const s = stat.get(l.id)!;
    if ((s.read || s.attempts > 0) && !s.passed) add({ lessonId: l.id, title: l.title, kind: 'continue', reason: s.bestScorePct === null ? 'You started this lesson; its quiz is next.' : `Best quiz score so far ${s.bestScorePct}%; ${PASS_PCT}% passes.` });
  }
  const anyActivity = lessons.some((s) => s.read || s.attempts > 0);
  for (const l of LESSONS) {
    const s = stat.get(l.id)!;
    if (s.passed) continue;
    if (l.prerequisites.length === 0 && !anyActivity) add({ lessonId: l.id, title: l.title, kind: 'start', reason: 'A starting lesson with no prerequisites.' });
    else if (l.prerequisites.length > 0 && l.prerequisites.every((p) => stat.get(p)?.passed)) add({ lessonId: l.id, title: l.title, kind: 'next', reason: `You passed its prerequisites (${l.prerequisites.map((p) => LESSONS.find((x) => x.id === p)?.title ?? p).join(', ')}).` });
    else if (l.prerequisites.length === 0 && anyActivity && !s.read && s.attempts === 0) add({ lessonId: l.id, title: l.title, kind: 'next', reason: 'A lesson with no prerequisites that you have not started.' });
  }
  return out;
}
