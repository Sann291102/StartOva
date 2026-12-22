/**
 * Learning v2 curriculum types (Task 4, 2026-12-22).
 *
 * A lesson states its learning objectives; every quiz question is produced by
 * a generator bound to ONE of those objectives, from a seeded scenario whose
 * answer is computed by code. Nothing here is advice: lessons explain how a
 * market is read, never what to trade.
 */

export type Track = 'beginner' | 'intermediate' | 'advanced';

export type Topic =
  | 'candlesticks'
  | 'support-resistance'
  | 'trend'
  | 'market-structure'
  | 'smart-money-concepts'
  | 'liquidity'
  | 'order-blocks'
  | 'fair-value-gaps'
  | 'indicators'
  | 'options'
  | 'risk-management';

export type Difficulty = 1 | 2 | 3;

export interface Objective {
  id: string;
  /** What the learner can do after the lesson, in one sentence. */
  text: string;
  /** The concept it exercises, for strong/weak concept analytics. */
  concept: string;
}

export interface LessonSection {
  heading: string;
  paragraphs: string[];
  /** Id of an illustration in `illustrations.ts`, drawn under the text. */
  illustration?: string;
  /** A short list shown after the paragraphs. */
  points?: string[];
}

export interface Lesson {
  id: string;
  track: Track;
  topic: Topic;
  title: string;
  summary: string;
  minutes: number;
  /** Lessons that should be completed first (ids). */
  prerequisites: string[];
  objectives: Objective[];
  sections: LessonSection[];
  keyTerms: Array<{ term: string; meaning: string }>;
  commonMistakes: string[];
}

// ------------------------------------------------------------------ charts

export interface ChartCandle {
  o: number;
  h: number;
  l: number;
  c: number;
}

export type ChartAnnotation =
  | { kind: 'zone'; top: number; bottom: number; from: number; to: number; label: string; tone: 'support' | 'resistance' | 'neutral' }
  | { kind: 'level'; price: number; label: string; tone: 'support' | 'resistance' | 'neutral' }
  | { kind: 'marker'; index: number; label: string; position: 'above' | 'below' }
  | { kind: 'span'; from: number; to: number; label: string };

/** A synthetic chart. Always drawn with the label "Illustration", never as market data. */
export interface ChartSpec {
  synthetic: true;
  caption: string;
  candles: ChartCandle[];
  annotations: ChartAnnotation[];
  /** For chart-pick questions: letters placed over candles. */
  picks?: Array<{ index: number; label: string }>;
}

// --------------------------------------------------------------- questions

export type QuestionFormat = 'multiple-choice' | 'true-false' | 'numeric' | 'ordering' | 'chart-pick';

export interface GeneratedOption {
  /** Internal id; the quiz session replaces it with an opaque letter. */
  key: string;
  text: string;
  /** Why this option is right, or the specific mistake it represents. */
  explanation: string;
}

export interface GeneratedQuestion {
  templateId: string;
  objectiveId: string;
  format: QuestionFormat;
  difficulty: Difficulty;
  prompt: string;
  /** Extra context, such as the numbers of a scenario. */
  scenario?: string;
  chart?: ChartSpec;
  /** multiple-choice, true-false, chart-pick */
  options?: GeneratedOption[];
  correctKey?: string;
  /** numeric */
  numeric?: { answer: number; tolerance: number; unit?: string; mistakes: Array<{ value: number; explanation: string }> };
  /** ordering: items in the CORRECT order */
  ordering?: Array<{ key: string; text: string }>;
  /** Shown after answering, whatever was chosen. */
  explanation: string;
  /** The scenario's inputs, so the quality gate can recompute the answer. */
  data: Record<string, unknown>;
}

export interface QuestionTemplate {
  id: string;
  lessonId: string;
  objectiveId: string;
  format: QuestionFormat;
  /** Difficulties this template can produce. */
  difficulties: Difficulty[];
  generate(rng: Rng, difficulty: Difficulty): GeneratedQuestion;
  /**
   * Recomputes the correct answer from `question.data`, independently of how
   * the options were written: the option key, the number, or the order keys.
   */
  solve(question: GeneratedQuestion): string | number | string[];
}

export interface Rng {
  next(): number;
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  shuffle<T>(items: readonly T[]): T[];
  /** A number in [min, max] rounded to `dp` decimals. */
  real(min: number, max: number, dp?: number): number;
}
