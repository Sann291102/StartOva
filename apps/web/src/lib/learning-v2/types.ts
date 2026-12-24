/**
 * Learning v2 response shapes, mirroring services/api/src/learning/v2 and
 * services/api/src/learning/curriculum/types.ts. Charts here are synthetic
 * illustrations, never market data.
 */

export type Track = 'beginner' | 'intermediate' | 'advanced';
export type QuestionFormat = 'multiple-choice' | 'true-false' | 'numeric' | 'ordering' | 'chart-pick';
export type Difficulty = 1 | 2 | 3;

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

export interface ChartSpec {
  synthetic: true;
  caption: string;
  candles: ChartCandle[];
  annotations: ChartAnnotation[];
  picks?: Array<{ index: number; label: string }>;
}

export interface LessonStatus {
  lessonId: string;
  attempts: number;
  answered: number;
  accuracy: number | null;
  bestScorePct: number | null;
  lastScorePct: number | null;
  read: boolean;
  passed: boolean;
}

export interface Access {
  isAdmin: boolean;
  hasPro: boolean;
}

export interface PathLesson {
  id: string;
  title: string;
  summary: string;
  topic: string;
  minutes: number;
  objectives: number;
  prerequisites: Array<{ id: string; title: string; passed: boolean }>;
  locked: boolean;
  status?: LessonStatus;
}

export interface PathsResponse {
  access: Access;
  progress: { lessonsPassed: number; lessonsTotal: number; pct: number };
  tracks: Array<{ id: Track; title: string; summary: string; locked: boolean; lessons: PathLesson[] }>;
}

export interface LessonSection {
  heading: string;
  paragraphs: string[];
  illustration?: string;
  points?: string[];
  chart: ChartSpec | null;
}

export interface LessonResponse {
  locked: false;
  illustrationNote: string;
  lesson: {
    id: string;
    track: Track;
    topic: string;
    title: string;
    summary: string;
    minutes: number;
    prerequisites: Array<{ id: string; title: string }>;
    objectives: Array<{ id: string; text: string; concept: string }>;
    sections: LessonSection[];
    keyTerms: Array<{ term: string; meaning: string }>;
    commonMistakes: string[];
  };
  status?: LessonStatus;
}

/** The 403 body for a premium lesson. */
export interface LockedLesson {
  locked: true;
  lesson: { id: string; title: string; track: Track };
  title: string;
  message: string;
  upgradeHref: string;
}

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

export interface Feedback {
  position: number;
  correct: boolean;
  correctAnswer: string;
  mistake?: string;
  explanation: string;
  alreadyAnswered?: boolean;
}

export interface AttemptResponse {
  attemptId: string;
  lessonId: string;
  status?: string;
  total: number;
  questions: PublicQuestion[];
  answered: Feedback[];
}

export interface AnswerInput {
  choice?: string;
  value?: number;
  order?: string[];
}

export interface Recommendation {
  lessonId: string;
  title: string;
  reason: string;
  kind: 'review' | 'continue' | 'next' | 'start';
  track: Track;
  locked: boolean;
}

export interface FinishResponse {
  attemptId: string;
  lessonId: string;
  total: number;
  answered: number;
  correct: number;
  scorePct: number;
  objectives: Array<{ id: string; text: string; answered: number; correct: number }>;
  recommendations: Recommendation[];
}

export interface ConceptStat {
  concept: string;
  answered: number;
  correct: number;
  accuracy: number;
}

export interface AnalyticsResponse {
  attempts: number;
  answered: number;
  accuracy: number | null;
  lessonsRead: number;
  lessonsPassed: number;
  lessonsTotal: number;
  progressPct: number;
  strongConcepts: ConceptStat[];
  weakConcepts: ConceptStat[];
  concepts: ConceptStat[];
  lessons: Array<LessonStatus & { title: string; track: Track }>;
  recommendations: Recommendation[];
  /** Days (IST) with an answer or a finished lesson, newest first. Absent on older API builds. */
  activeDays?: string[];
  thresholds: { strong: { minAnswers: number; accuracy: number }; weak: { minAnswers: number; accuracy: number }; passPct: number };
}

/** Real past candles that show a lesson's idea (Task 4D). Never synthetic, never live. */
export interface HistoricalExample {
  synthetic: false;
  kind: string;
  symbol: string;
  name: string;
  exchange: string;
  timeframe: '1d' | '15m';
  source: string;
  from: string;
  to: string;
  title: string;
  caption: string;
  working: string[];
  candles: Array<ChartCandle & { t: number }>;
  annotations: ChartAnnotation[];
  rule: string;
}

export interface ExamplesResponse {
  lessonId: string;
  note: string;
  examples: HistoricalExample[];
  unavailable: { reason: 'not_applicable' | 'no_stored_candles' | 'nothing_detected'; message: string } | null;
}
