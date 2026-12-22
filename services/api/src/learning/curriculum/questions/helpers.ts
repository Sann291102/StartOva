import type { ChartSpec, Difficulty, GeneratedOption, GeneratedQuestion, QuestionFormat, QuestionTemplate, Rng } from '../types';

/**
 * Builders shared by the question generators. A generator decides the
 * scenario and computes the answer; these only shape the result.
 */

interface Base {
  templateId: string;
  objectiveId: string;
  difficulty: Difficulty;
  prompt: string;
  scenario?: string;
  chart?: ChartSpec;
  explanation: string;
  data: Record<string, unknown>;
}

export interface Choice {
  text: string;
  explanation: string;
}

/** Multiple choice: the correct choice plus distractors, each a named mistake. */
export function mcq(base: Base, correct: Choice, wrong: Choice[], format: QuestionFormat = 'multiple-choice'): GeneratedQuestion {
  const seen = new Set<string>([correct.text]);
  const options: GeneratedOption[] = [{ key: 'k0', ...correct }];
  for (const w of wrong) {
    if (seen.has(w.text)) continue;
    seen.add(w.text);
    options.push({ key: `k${options.length}`, ...w });
  }
  return { ...base, format, options, correctKey: 'k0' };
}

/**
 * True/false. `reason` says why the statement is true or false; it is shown
 * whichever option was picked, so it must not start with "Correct".
 */
export function trueFalse(base: Base, isTrue: boolean, reason: string): GeneratedQuestion {
  const verdict = isTrue ? 'The statement is true.' : 'The statement is false.';
  return {
    ...base,
    format: 'true-false',
    options: [
      { key: 'true', text: 'True', explanation: `${verdict} ${reason}` },
      { key: 'false', text: 'False', explanation: `${verdict} ${reason}` },
    ],
    correctKey: isTrue ? 'true' : 'false',
  };
}

export function numeric(
  base: Base,
  answer: number,
  tolerance: number,
  unit: string | undefined,
  mistakes: Array<{ value: number; explanation: string }>,
): GeneratedQuestion {
  // A "mistake" that lands inside the tolerance would be graded correct, so drop it.
  const kept: Array<{ value: number; explanation: string }> = [];
  for (const m of mistakes) {
    if (!Number.isFinite(m.value) || Math.abs(m.value - answer) <= tolerance) continue;
    if (kept.some((k) => Math.abs(k.value - m.value) <= tolerance)) continue;
    kept.push(m);
  }
  return { ...base, format: 'numeric', numeric: { answer, tolerance, unit, mistakes: kept } };
}

export function ordering(base: Base, itemsInOrder: string[]): GeneratedQuestion {
  return { ...base, format: 'ordering', ordering: itemsInOrder.map((text, i) => ({ key: `s${i}`, text })) };
}

/** The key of the option whose text equals `text` (used by `solve`). */
export function keyOf(q: GeneratedQuestion, text: string): string {
  return q.options?.find((o) => o.text === text)?.key ?? '';
}

export function template(t: QuestionTemplate): QuestionTemplate {
  return t;
}

/** True with probability p. */
export function chance(rng: Rng, p: number): boolean {
  return rng.next() < p;
}
