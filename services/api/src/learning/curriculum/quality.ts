import { evaluateCompliance } from '../../ai/compliance/compliance.rules';
import { lessonById } from './index';
import { seededRng } from './rng';
import type { ChartSpec, Difficulty, GeneratedQuestion, QuestionTemplate, Rng } from './types';

/**
 * The question quality gate. Every generated question passes through it
 * before a learner sees it. A question that fails is regenerated with a new
 * seed (up to a limit) and the failure is reported, never shown.
 *
 * What it checks:
 * - the answer recomputed independently by the template's `solve` matches the
 *   stored answer key, number or order;
 * - the question belongs to an objective its lesson states;
 * - options are distinct, there are enough of them, and each explains itself;
 * - numeric tolerance is positive and narrow, and no listed mistake would be
 *   graded correct;
 * - charts are synthetic and every candle is well formed;
 * - all text passes the same compliance gate the assistant uses (no advice);
 * - no text contains NaN, undefined or Infinity.
 */

export interface QualityResult {
  ok: boolean;
  problems: string[];
}

const BAD_TOKENS = /\b(NaN|undefined|Infinity|null)\b/;

function texts(q: GeneratedQuestion): string[] {
  const out = [q.prompt, q.explanation];
  if (q.scenario) out.push(q.scenario);
  for (const o of q.options ?? []) out.push(o.text, o.explanation);
  for (const m of q.numeric?.mistakes ?? []) out.push(m.explanation);
  for (const s of q.ordering ?? []) out.push(s.text);
  if (q.chart) {
    out.push(q.chart.caption);
    for (const a of q.chart.annotations) out.push(a.label);
  }
  return out;
}

export function chartProblems(chart: ChartSpec): string[] {
  const p: string[] = [];
  if (chart.synthetic !== true) p.push('chart is not marked synthetic');
  if (chart.candles.length < 1 || chart.candles.length > 120) p.push('chart candle count out of range');
  chart.candles.forEach((c, i) => {
    const vals = [c.o, c.h, c.l, c.c];
    if (!vals.every(Number.isFinite)) p.push(`candle ${i} has a non-finite price`);
    else if (c.h < Math.max(c.o, c.c) - 1e-9 || c.l > Math.min(c.o, c.c) + 1e-9) p.push(`candle ${i} is malformed`);
  });
  for (const pick of chart.picks ?? []) if (pick.index < 0 || pick.index >= chart.candles.length) p.push(`pick ${pick.label} points outside the chart`);
  const labels = (chart.picks ?? []).map((x) => x.label);
  if (new Set(labels).size !== labels.length) p.push('pick labels repeat');
  return p;
}

export function checkQuestion(t: QuestionTemplate, q: GeneratedQuestion, difficulty: Difficulty): QualityResult {
  const problems: string[] = [];
  const lesson = lessonById(t.lessonId);
  if (!lesson || !lesson.objectives.some((o) => o.id === q.objectiveId)) problems.push('objective not stated by the lesson');
  if (q.objectiveId !== t.objectiveId) problems.push('objective differs from the template');
  if (q.templateId !== t.id) problems.push('template id mismatch');
  if (q.format !== t.format) problems.push(`format ${q.format} differs from template format ${t.format}`);
  if (q.difficulty !== difficulty) problems.push('difficulty mismatch');
  if (q.prompt.length < 10 || q.prompt.length > 600) problems.push('prompt length out of range');
  if (!q.explanation.trim()) problems.push('missing explanation');

  let solved: string | number | string[];
  try {
    solved = t.solve(q);
  } catch (e) {
    return { ok: false, problems: [...problems, `solve threw: ${(e as Error).message}`] };
  }

  if (q.format === 'multiple-choice' || q.format === 'true-false' || q.format === 'chart-pick') {
    const opts = q.options ?? [];
    const min = q.format === 'true-false' ? 2 : 3;
    if (opts.length < min) problems.push(`only ${opts.length} options`);
    if (q.format === 'true-false' && opts.length !== 2) problems.push('true-false needs exactly two options');
    if (new Set(opts.map((o) => o.text.trim().toLowerCase())).size !== opts.length) problems.push('duplicate option text');
    if (new Set(opts.map((o) => o.key)).size !== opts.length) problems.push('duplicate option key');
    if (opts.some((o) => !o.text.trim() || o.text.length > 200)) problems.push('option text empty or too long');
    if (opts.some((o) => !o.explanation.trim())) problems.push('an option has no explanation');
    if (!q.correctKey || !opts.some((o) => o.key === q.correctKey)) problems.push('correct key is not an option');
    if (solved !== q.correctKey) problems.push(`independent solve gave ${JSON.stringify(solved)}, stored ${q.correctKey}`);
    if (q.format === 'chart-pick') {
      if (!q.chart?.picks?.length) problems.push('chart-pick without picks');
      else if (!opts.every((o) => q.chart!.picks!.some((p) => p.label === o.text))) problems.push('an option is not a pick label on the chart');
    }
  } else if (q.format === 'numeric') {
    const n = q.numeric;
    if (!n) problems.push('numeric question without an answer');
    else {
      if (!Number.isFinite(n.answer)) problems.push('answer not finite');
      if (!(n.tolerance > 0) || n.tolerance > Math.max(0.5, Math.abs(n.answer) * 0.02)) problems.push(`tolerance ${n.tolerance} out of range`);
      if (typeof solved !== 'number' || Math.abs(solved - n.answer) > 1e-9) problems.push(`independent solve gave ${JSON.stringify(solved)}, stored ${n.answer}`);
      if (n.mistakes.some((m) => Math.abs(m.value - n.answer) <= n.tolerance)) problems.push('a listed mistake would be graded correct');
    }
  } else if (q.format === 'ordering') {
    const items = q.ordering ?? [];
    if (items.length < 3) problems.push('ordering needs at least three items');
    if (new Set(items.map((i) => i.text)).size !== items.length) problems.push('duplicate ordering items');
    const keys = items.map((i) => i.key);
    if (!Array.isArray(solved) || solved.join('|') !== keys.join('|')) problems.push('independent solve disagrees with the stored order');
  }

  if (q.chart) problems.push(...chartProblems(q.chart));

  for (const text of texts(q)) {
    if (BAD_TOKENS.test(text)) problems.push(`text contains a missing value: "${text.slice(0, 80)}"`);
    const verdict = evaluateCompliance(text);
    if (verdict.decision !== 'allow') problems.push(`compliance blocked "${text.slice(0, 80)}" (${verdict.findings.map((f) => f.ruleId).join(', ')})`);
  }

  return { ok: problems.length === 0, problems };
}

/** A seeded generator that throws once a generator has drawn more than `budget` numbers. */
export function budgetedRng(seed: number, budget = 50_000): Rng {
  const inner = seededRng(seed);
  let used = 0;
  const next = () => {
    if (++used > budget) throw new Error('random draw budget exceeded');
    return inner.next();
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (items) => items[Math.floor(next() * items.length)],
    shuffle: (items) => {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
    real: (min, max, dp = 2) => {
      const f = 10 ** dp;
      return Math.round((min + next() * (max - min)) * f) / f;
    },
  };
}

export interface CheckedQuestion {
  question: GeneratedQuestion;
  seed: number;
}

export interface GateFailure {
  templateId: string;
  seed: number;
  problems: string[];
}

/**
 * Generate one question that passes the gate, trying up to `tries` seeds.
 * Returns null (and reports each failure) if none passes.
 */
export function generateChecked(t: QuestionTemplate, difficulty: Difficulty, nextSeed: () => number, onFailure?: (f: GateFailure) => void, tries = 3): CheckedQuestion | null {
  for (let i = 0; i < tries; i++) {
    const seed = nextSeed();
    let question: GeneratedQuestion;
    try {
      question = t.generate(budgetedRng(seed), difficulty);
    } catch (e) {
      onFailure?.({ templateId: t.id, seed, problems: [`generate threw: ${(e as Error).message}`] });
      continue;
    }
    const result = checkQuestion(t, question, difficulty);
    if (result.ok) return { question, seed };
    onFailure?.({ templateId: t.id, seed, problems: result.problems });
  }
  return null;
}

/** Rebuild a stored question exactly from its template and seed (for review and grading checks). */
export function regenerate(t: QuestionTemplate, difficulty: Difficulty, seed: number): GeneratedQuestion {
  return t.generate(budgetedRng(seed), difficulty);
}
