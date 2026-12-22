import { ILLUSTRATION_IDS } from './charts';
import { ADVANCED_LESSONS, INTERMEDIATE_LESSONS } from './lessons-advanced';
import { BEGINNER_LESSONS } from './lessons-beginner';
import { CANDLESTICK_TEMPLATES } from './questions/candlesticks';
import { INDICATOR_TEMPLATES } from './questions/indicators';
import { OPTIONS_TEMPLATES } from './questions/options';
import { RISK_TEMPLATES } from './questions/risk';
import { SMC_TEMPLATES } from './questions/smc';
import { STRUCTURE_TEMPLATES } from './questions/structure';
import { SUPPORT_RESISTANCE_TEMPLATES } from './questions/support-resistance';
import { TREND_TEMPLATES } from './questions/trend';
import type { Lesson, QuestionTemplate, Track } from './types';

/**
 * The Learning v2 curriculum: lessons with stated objectives, and question
 * templates bound to those objectives. Content lives in the repository so it
 * ships with the API image and is reviewed like code.
 */

export const LESSONS: Lesson[] = [...BEGINNER_LESSONS, ...INTERMEDIATE_LESSONS, ...ADVANCED_LESSONS];

export const TEMPLATES: QuestionTemplate[] = [
  ...CANDLESTICK_TEMPLATES,
  ...SUPPORT_RESISTANCE_TEMPLATES,
  ...TREND_TEMPLATES,
  ...RISK_TEMPLATES,
  ...OPTIONS_TEMPLATES,
  ...INDICATOR_TEMPLATES,
  ...STRUCTURE_TEMPLATES,
  ...SMC_TEMPLATES,
];

export const TRACKS: Array<{ id: Track; title: string; summary: string }> = [
  { id: 'beginner', title: 'Beginner', summary: 'Candles, zones, trend, risk per trade and options basics.' },
  { id: 'intermediate', title: 'Intermediate', summary: 'Indicators, market structure, liquidity and option Greeks.' },
  { id: 'advanced', title: 'Advanced', summary: 'Smart Money Concepts, order blocks, fair value gaps and expectancy.' },
];

const LESSON_BY_ID = new Map(LESSONS.map((l) => [l.id, l]));
const TEMPLATE_BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]));

export function lessonById(id: string): Lesson | undefined {
  return LESSON_BY_ID.get(id);
}

export function templateById(id: string): QuestionTemplate | undefined {
  return TEMPLATE_BY_ID.get(id);
}

export function templatesForLesson(lessonId: string): QuestionTemplate[] {
  return TEMPLATES.filter((t) => t.lessonId === lessonId);
}

/** The concept an objective exercises, for strong/weak concept analytics. */
export function conceptOf(lessonId: string, objectiveId: string): string | undefined {
  return LESSON_BY_ID.get(lessonId)?.objectives.find((o) => o.id === objectiveId)?.concept;
}

/**
 * Structural checks on the curriculum itself. Run by the unit tests and once
 * when the learning module starts; a broken curriculum fails loudly.
 */
export function curriculumProblems(): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const l of LESSONS) {
    if (ids.has(l.id)) problems.push(`duplicate lesson id ${l.id}`);
    ids.add(l.id);
  }
  const templateIds = new Set<string>();
  for (const t of TEMPLATES) {
    if (templateIds.has(t.id)) problems.push(`duplicate template id ${t.id}`);
    templateIds.add(t.id);
    const lesson = LESSON_BY_ID.get(t.lessonId);
    if (!lesson) problems.push(`template ${t.id} names unknown lesson ${t.lessonId}`);
    else if (!lesson.objectives.some((o) => o.id === t.objectiveId)) problems.push(`template ${t.id} names objective ${t.objectiveId}, which lesson ${t.lessonId} does not state`);
    if (t.difficulties.length === 0) problems.push(`template ${t.id} has no difficulties`);
  }
  for (const l of LESSONS) {
    for (const p of l.prerequisites) if (!LESSON_BY_ID.has(p)) problems.push(`lesson ${l.id} has unknown prerequisite ${p}`);
    for (const s of l.sections) if (s.illustration && !ILLUSTRATION_IDS.includes(s.illustration)) problems.push(`lesson ${l.id} uses unknown illustration ${s.illustration}`);
    for (const o of l.objectives) {
      if (!TEMPLATES.some((t) => t.lessonId === l.id && t.objectiveId === o.id)) problems.push(`objective ${l.id}/${o.id} has no question template`);
    }
  }
  return problems;
}
