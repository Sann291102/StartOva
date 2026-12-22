import { lessonById } from '../curriculum';
import { generateChecked } from '../curriculum/quality';
import type { Difficulty, GeneratedQuestion, QuestionTemplate } from '../curriculum/types';

/**
 * Learning v2 question quality, for owners and admins (Task 4D, 2026-12-22).
 *
 * Two independent readings per question template:
 *   1. How learners did: answers, accuracy, accuracy by difficulty, from the
 *      stored graded answers (aggregated; no learner is identified).
 *   2. How the generator did: a fresh sample of questions run through the same
 *      quality gate learners' questions pass, with the rejection rate and the
 *      gate's reasons.
 * Plus one sample question with its answer, so a person can read what the
 * template produces. Admin-only: answers are shown here and nowhere else
 * before a learner answers.
 *
 * Pure: the service supplies the grouped answers.
 */

export const QUALITY_THRESHOLDS = {
  /** Below this many answers in the window, accuracy is not judged. */
  minAnswers: 20,
  /** At or above: answered correctly so often it may not test the objective. */
  tooEasy: 0.95,
  /** At or below: wrong so often the question or its lesson may be unclear. */
  tooHard: 0.25,
  /** Gate rejections above this share of the sample are flagged. */
  gateRejection: 0.1,
} as const;

export const GATE_SAMPLE_PER_DIFFICULTY = 12;

export interface AnswerGroup {
  templateId: string;
  difficulty: number;
  correct: boolean;
  count: number;
}

export interface GateCheck {
  /** Questions requested from the generator. */
  requested: number;
  /** Generation tries the gate rejected (each request may retry up to 3 times). */
  rejectedTries: number;
  /** Requests that still had no passing question after the retries. */
  failed: number;
  /** Distinct reasons, first few. */
  problems: string[];
}

export interface SampleQuestion {
  difficulty: Difficulty;
  format: string;
  prompt: string;
  scenario?: string;
  options?: Array<{ text: string; correct: boolean; explanation: string }>;
  numeric?: { answer: number; tolerance: number; unit?: string };
  ordering?: string[];
  explanation: string;
}

export type QualityFlag = 'unused' | 'low-data' | 'too-easy' | 'too-hard' | 'gate-rejections' | 'ok';

export interface TemplateQuality {
  templateId: string;
  lessonId: string;
  lessonTitle: string;
  objectiveId: string;
  objective: string;
  concept: string;
  format: string;
  difficulties: Difficulty[];
  answers: number;
  correct: number;
  accuracy: number | null;
  byDifficulty: Array<{ difficulty: number; answers: number; correct: number; accuracy: number | null }>;
  gate: GateCheck;
  flags: QualityFlag[];
  sample: SampleQuestion | null;
}

/** Sample the generator through the quality gate. `nextSeed` is injected so tests are reproducible. */
export function gateCheck(t: QuestionTemplate, nextSeed: () => number, perDifficulty = GATE_SAMPLE_PER_DIFFICULTY): { gate: GateCheck; sample: GeneratedQuestion | null; sampleDifficulty: Difficulty } {
  let rejectedTries = 0;
  let failed = 0;
  const problems = new Set<string>();
  let sample: GeneratedQuestion | null = null;
  const sampleDifficulty = t.difficulties[Math.floor((t.difficulties.length - 1) / 2)];
  for (const d of t.difficulties) {
    for (let i = 0; i < perDifficulty; i++) {
      const got = generateChecked(t, d, nextSeed, (f) => {
        rejectedTries += 1;
        for (const p of f.problems) if (problems.size < 5) problems.add(p.slice(0, 160));
      });
      if (!got) failed += 1;
      else if (!sample && d === sampleDifficulty) sample = got.question;
    }
  }
  return { gate: { requested: perDifficulty * t.difficulties.length, rejectedTries, failed, problems: [...problems] }, sample, sampleDifficulty };
}

export function sampleView(q: GeneratedQuestion): SampleQuestion {
  return {
    difficulty: q.difficulty,
    format: q.format,
    prompt: q.prompt,
    scenario: q.scenario,
    options: q.options?.map((o) => ({ text: o.text, correct: o.key === q.correctKey, explanation: o.explanation })),
    numeric: q.numeric ? { answer: q.numeric.answer, tolerance: q.numeric.tolerance, unit: q.numeric.unit } : undefined,
    ordering: q.ordering?.map((o) => o.text),
    explanation: q.explanation,
  };
}

const ratio = (correct: number, answers: number) => (answers > 0 ? correct / answers : null);

export function flagsFor(answers: number, accuracy: number | null, gate: GateCheck): QualityFlag[] {
  const flags: QualityFlag[] = [];
  if (answers === 0) flags.push('unused');
  else if (answers < QUALITY_THRESHOLDS.minAnswers) flags.push('low-data');
  else if (accuracy !== null && accuracy >= QUALITY_THRESHOLDS.tooEasy) flags.push('too-easy');
  else if (accuracy !== null && accuracy <= QUALITY_THRESHOLDS.tooHard) flags.push('too-hard');
  const tries = gate.requested + gate.rejectedTries;
  if (gate.failed > 0 || (tries > 0 && gate.rejectedTries / tries > QUALITY_THRESHOLDS.gateRejection)) flags.push('gate-rejections');
  return flags.length ? flags : ['ok'];
}

/** One row per template, in curriculum order; answers for unknown template ids are reported separately. */
export function templateQuality(
  templates: ReadonlyArray<QuestionTemplate>,
  groups: ReadonlyArray<AnswerGroup>,
  gates: ReadonlyMap<string, { gate: GateCheck; sample: GeneratedQuestion | null }>,
): { rows: TemplateQuality[]; orphanAnswers: number } {
  const known = new Set(templates.map((t) => t.id));
  const orphanAnswers = groups.filter((g) => !known.has(g.templateId)).reduce((s, g) => s + g.count, 0);
  const rows = templates.map((t) => {
    const mine = groups.filter((g) => g.templateId === t.id);
    const answers = mine.reduce((s, g) => s + g.count, 0);
    const correct = mine.filter((g) => g.correct).reduce((s, g) => s + g.count, 0);
    const accuracy = ratio(correct, answers);
    const levels = [...new Set([...t.difficulties, ...mine.map((g) => g.difficulty)])].sort((a, b) => a - b);
    const byDifficulty = levels.map((d) => {
      const at = mine.filter((g) => g.difficulty === d);
      const n = at.reduce((s, g) => s + g.count, 0);
      const c = at.filter((g) => g.correct).reduce((s, g) => s + g.count, 0);
      return { difficulty: d, answers: n, correct: c, accuracy: ratio(c, n) };
    });
    const g = gates.get(t.id) ?? { gate: { requested: 0, rejectedTries: 0, failed: 0, problems: [] }, sample: null };
    const lesson = lessonById(t.lessonId);
    const objective = lesson?.objectives.find((o) => o.id === t.objectiveId);
    return {
      templateId: t.id,
      lessonId: t.lessonId,
      lessonTitle: lesson?.title ?? t.lessonId,
      objectiveId: t.objectiveId,
      objective: objective?.text ?? t.objectiveId,
      concept: objective?.concept ?? '',
      format: t.format,
      difficulties: [...t.difficulties],
      answers,
      correct,
      accuracy,
      byDifficulty,
      gate: g.gate,
      flags: flagsFor(answers, accuracy, g.gate),
      sample: g.sample ? sampleView(g.sample) : null,
    };
  });
  return { rows, orphanAnswers };
}
