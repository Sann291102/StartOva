import type { ChartDrawing } from './drawings';

/**
 * What Tara did to a chart, newest last, so "undo that" can take back exactly one request.
 * Only for as long as the page is open, and only for the chart it was done on.
 */
export type TaraStep =
  | { kind: 'drawings'; seriesKey: string; before: ChartDrawing[] }
  /** An indicator she switched on. `replaced` is the average she took away for it. */
  | { kind: 'indicator'; seriesKey: string; id: string; label: string; replaced?: { type: string; length?: number; label: string } };

const MOST = 30;
let steps: TaraStep[] = [];

export function rememberStep(step: TaraStep): void {
  steps = [...steps, step].slice(-MOST);
}

/** The newest step on this chart, taken out of the list. */
export function takeStep(seriesKey: string): TaraStep | null {
  const i = steps.findLastIndex((s) => s.seriesKey === seriesKey);
  if (i < 0) return null;
  const [step] = steps.splice(i, 1);
  return step ?? null;
}

/** The average she took away last on this chart. Given once: it can only come back once. */
export function takeReplaced(seriesKey: string): { type: string; length?: number; label: string } | null {
  const step = steps.findLast((s) => s.seriesKey === seriesKey && s.kind === 'indicator');
  if (step?.kind !== 'indicator' || !step.replaced) return null;
  const { replaced } = step;
  delete step.replaced;
  return replaced;
}

export const forgetSteps = () => { steps = []; };
