import type { ChartDrawing } from './drawings';
import type { Inputs } from './vela/indicatorEntry';

/** An indicator that can be put back as it was. */
export interface PutBack { type: string; inputs?: Inputs; label: string }

/**
 * One request that changed a chart, so "undo that" can take back exactly one. Only for as
 * long as the page is open, and only for the chart it was done on.
 */
export interface TaraStep {
  seriesKey: string;
  /** The drawings from before, when the request drew or cleared. */
  before?: ChartDrawing[];
  /** The indicators it switched on. */
  added?: Array<{ id: string; label: string }>;
  /** The indicators it took off. */
  removed?: PutBack[];
  /** Tools of the chart library she placed. */
  tools?: string[];
  /** The average that had to go for it. */
  replaced?: PutBack;
}

const MOST = 30;
let steps: TaraStep[] = [];

export function rememberStep(step: TaraStep): void {
  steps = [...steps, step].slice(-MOST);
}

/** For the next person: a step can hold the drawings of somebody's own trades. */
export const forgetSteps = () => { steps = []; };

/** The newest step on this chart, taken out of the list. */
export function takeStep(seriesKey: string): TaraStep | null {
  const i = steps.findLastIndex((s) => s.seriesKey === seriesKey);
  return i < 0 ? null : (steps.splice(i, 1)[0] ?? null);
}

/** The average she took away last on this chart. Given once: it can only come back once. */
export function takeReplaced(seriesKey: string): PutBack | null {
  const step = steps.findLast((s) => s.seriesKey === seriesKey && s.replaced);
  if (!step?.replaced) return null;
  const { replaced } = step;
  delete step.replaced;
  return replaced;
}
